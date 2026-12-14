import {
  WalletEngine,
  WalletBackupVerifier,
  decryptWalletSecret,
  encryptWalletSecret,
  createWalletContract,
  deriveWalletAccount,
  generateWalletMnemonic,
  WalletDecryptionError,
  WalletKeyStorage,
  WalletSystemStorageError,
  type BridgeProvider,
  type VaultPersistence,
  type WalletBridgePort,
  type WalletEngineOptions,
  type WalletVersion,
} from '../../wallet-engine'
import { app } from 'electron'
import { constants as fileFlags, promises as fs } from 'node:fs'
import { basename, join } from 'node:path'
import { randomBytes, randomUUID } from 'node:crypto'
import { SafeStorageWrapper } from '../history/safe-storage-wrapper'
import { z } from 'zod'
import type { ISecureStorage } from '../ports/secure-storage'
import { ElectronSafeStorageAdapter } from '../adapters/electron-secure-storage'
import { writeSecureFileAtomic } from '../utils/secure-fs'
import { deleteWalletStorage, getWalletStorageFingerprint, quarantineWalletStorage } from './wallet-storage-quarantine'
import { FileOperationJournalStore } from './journal-store'
import { WalletHistoryManager } from './history'
import { getSetting } from '../settings'
import { createLogger } from '../../shared/logger'
import type { PaymentRequirements, ExactTonPayload } from '../../shared/types'
import type { WalletIdentitySnapshot } from '../../wallet-engine'
import {
  WalletArchiveReferenceSchema,
  WalletProfilesSchema,
  type WalletArchive,
  type WalletArchiveReference,
  type WalletProfiles,
} from '../../shared/ipc-contract/wallet'
import { VersionedJsonRepository } from '../persistence/versioned-json-repository'
import { isEnoent } from '../utils/errors'

import { WalletWorkspacePassword } from './workspace-password'

export class PreviousWalletPasswordRequired extends Error {}
export class WalletAlreadyRegistered extends Error {}
export class WalletRecoveryMismatch extends Error {}

const LEGACY_ID = 'legacy'
interface PendingWalletCreation {
  id: string
  sessionRevision: number
  envelope: Awaited<ReturnType<typeof encryptWalletSecret>>
  verifier: WalletBackupVerifier
  expiresAt: number
  timer: ReturnType<typeof setTimeout>
}
const CREATION_WINDOW_MS = 5 * 60_000

type WalletProfile = WalletProfiles['profiles'][number]

function walletDirectory(root: string, id: string): string {
  return id === LEGACY_ID ? root : join(root, 'wallets', id)
}

function walletVault(
  root: string,
  id: string,
  journalPath?: () => string | undefined,
  workspacePath?: () => string | undefined
): VaultPersistence {
  return {
    filePath: join(walletDirectory(root, id), 'wallet-key.dat'),
    files: fs,
    writeAtomic: writeSecureFileAtomic,
    delete: deleteWalletStorage,
    fingerprint: getWalletStorageFingerprint,
    quarantine: (path, paths, fingerprint) => {
      const operationFile = journalPath?.()
      const workspaceFile = workspacePath?.()
      return quarantineWalletStorage(
        path,
        operationFile ? [...paths, operationFile] : paths,
        fingerprint,
        workspaceFile ? [workspaceFile] : []
      )
    },
  }
}

const ProfilesSchema = WalletProfilesSchema.refine(({ activeId, profiles }) => {
  const ids = new Set(profiles.map(({ id }) => id))
  const addresses = profiles.map(({ addressRaw }) => addressRaw).filter(Boolean)
  return (
    ids.size === profiles.length &&
    new Set(addresses).size === addresses.length &&
    (activeId === null ? profiles.length === 0 : ids.has(activeId))
  )
})

export class WalletManager extends WalletEngine {
  private readonly root: string
  private readonly accountOptions: WalletEngineOptions & { journal: FileOperationJournalStore }
  private readonly profilesRepository: VersionedJsonRepository<WalletProfiles>
  private readonly workspace: WalletWorkspacePassword
  private readonly histories = new Map<string, WalletHistoryManager>()
  private profiles: WalletProfiles | null = null
  private startup?: Promise<void>
  private managementTail: Promise<unknown> = Promise.resolve()
  private stopping = false
  private pendingCreation: PendingWalletCreation | null = null
  private workspaceSession: Buffer | null = null
  private workspaceLockRevision = 0

  constructor(
    storage: ISecureStorage = new ElectronSafeStorageAdapter(),
    bridge: BridgeProvider<WalletBridgePort> = { getBridge: () => null, onBridgeChanged: () => () => {} },
    history = new WalletHistoryManager(),
    fallbackHistory?: (address: string, limit: number) => Promise<import('../../shared/types').WalletTransaction[]>,
    enrichHistory?: (
      address: string,
      history: import('../../shared/types').WalletTransaction[],
      includeUnmatched: boolean
    ) => Promise<import('../../shared/types').WalletTransaction[]>
  ) {
    const legacyLeases = new SafeStorageWrapper('wallet-seqno-leases', {
      version: 1,
      migrate: (raw) => raw,
      parse: (raw) =>
        z
          .object({
            leases: z.record(
              z.string(),
              z.object({ seqno: z.number().int().nonnegative(), validUntil: z.number().int().positive() })
            ),
          })
          .parse(raw),
    })
    const root = app.getPath('userData')
    const journal = new FileOperationJournalStore()
    const options = {
      legacyPending: async () => (await legacyLeases.read())?.leases ?? {},
      logger: createLogger('wallet'),
      secureStorage: storage,
      bridge,
      history,
      fallbackHistory,
      enrichHistory,
      autoLockMinutes: getSetting('wallet').autoLockMinutes,
      vault: walletVault(
        root,
        LEGACY_ID,
        () => {
          const address = this.getIdentitySnapshot()?.addressRaw ?? this.activeProfile()?.addressRaw
          return address ? journal.path(`mainnet:${address}`) : undefined
        },
        () => this.workspace.recoveryFile()
      ),
      journal,
    }
    super(options)
    this.root = root
    this.workspace = new WalletWorkspacePassword(root, storage)
    this.accountOptions = options
    this.histories.set(LEGACY_ID, history)
    this.profilesRepository = new VersionedJsonRepository({
      filePath: join(root, 'wallet-profiles.json'),
      version: 1,
      schema: ProfilesSchema,
      defaults: () => ({ activeId: null, profiles: [] }),
      migrate: (raw) => raw,
      mode: 0o600,
    })
  }

  override init(): Promise<void> {
    this.startup ??= this.restoreProfiles()
    return this.startup
  }

  private async restoreProfiles(): Promise<void> {
    try {
      await this.workspace.load()
    } catch (error) {
      if (this.accountOptions.secureStorage.isAvailable()) throw error
      this.blockSystemStorage()
      return
    }
    const stored = await this.profilesRepository.loadOptional()
    if (!stored) {
      await super.init()
      return
    }
    const profiles: WalletProfile[] = []
    for (const [index, profile] of stored.profiles.entries()) {
      try {
        await fs.access(walletVault(this.root, profile.id).filePath)
        profiles.push({ ...profile, number: profile.number ?? index + 1 })
      } catch (error) {
        if (!isEnoent(error)) throw error
      }
    }
    const active = profiles.find(({ id }) => id === stored.activeId) ?? profiles[0]
    const next = {
      activeId: active?.id ?? null,
      profiles,
      nextNumber: stored.nextNumber ?? Math.max(0, ...profiles.map(({ number }) => number ?? 0)) + 1,
    }
    if (active) {
      await this.activate(next, async () => {
        if (profiles.length !== stored.profiles.length || !stored.nextNumber) await this.profilesRepository.save(next)
      })
    } else {
      this.profiles = next
      if (stored.profiles.length) await this.profilesRepository.save(next)
      await super.init()
    }
  }

  override snapshot() {
    const accounts = this.getAccounts()
    return {
      ...super.snapshot(),
      accounts: {
        ...accounts,
        passwordShared: this.workspace.exists(),
        needsPreviousPassword:
          this.workspace.exists() && Boolean(accounts.activeId && !this.workspace.isLinked(accounts.activeId)),
      },
    }
  }

  private activeProfile(): WalletProfile | undefined {
    return this.profiles?.profiles.find(({ id }) => id === this.profiles?.activeId)
  }

  private getAccounts(): WalletProfiles {
    const { isCreated, address, addressRaw, decryptFailed } = this.getState()
    const active = this.activeProfile()
    if (active && isCreated) {
      return {
        nextNumber: this.profiles?.nextNumber,
        activeId: active.id,
        profiles: this.profiles!.profiles.map((profile) =>
          profile.id === active.id ? { ...profile, address, addressRaw } : profile
        ),
      }
    }
    if (active) return this.profiles!
    if (isCreated || decryptFailed) {
      return {
        activeId: LEGACY_ID,
        nextNumber: 2,
        profiles: [{ id: LEGACY_ID, name: null, address, addressRaw, number: 1 }],
      }
    }
    return { activeId: null, profiles: [] }
  }

  private historyFor(id: string): WalletHistoryManager {
    let history = this.histories.get(id)
    if (!history) {
      history = new WalletHistoryManager(
        'wallet-history',
        this.accountOptions.secureStorage,
        walletDirectory(this.root, id)
      )
      this.histories.set(id, history)
    }
    return history
  }

  getPaymentHistory(): WalletHistoryManager {
    return this.historyFor(this.profiles?.activeId ?? LEGACY_ID)
  }

  private async activate(
    next: WalletProfiles,
    commit: () => Promise<void>,
    credential?: string | (() => string | undefined)
  ): Promise<void> {
    const lockRevision = this.workspaceLockRevision
    const id = next.activeId ?? LEGACY_ID
    const vault = walletVault(
      this.root,
      id,
      () => {
        const address = this.getIdentitySnapshot()?.addressRaw ?? this.activeProfile()?.addressRaw
        return address ? this.accountOptions.journal.path(`mainnet:${address}`) : undefined
      },
      () => this.workspace.recoveryFile()
    )
    await this.switchAccountStorage(
      vault,
      this.historyFor(id),
      async () => {
        await commit()
        this.profiles = next
      },
      typeof credential === 'string'
        ? () => (this.workspaceLockRevision === lockRevision ? credential : undefined)
        : credential
    )
    const state = this.getState()
    if (!state.isCreated || state.isLocked) this.clearWorkspaceSession()
    else if (typeof credential === 'string') this.rememberWorkspaceSession(credential)
  }

  private clearWorkspaceSession(): void {
    this.workspaceSession?.fill(0)
    this.workspaceSession = null
  }

  protected override onWalletLocked(): void {
    this.workspaceLockRevision++
    this.clearWorkspaceSession()
    this.clearPendingWalletCreation()
  }

  private rememberWorkspaceSession(credential: string): void {
    this.clearWorkspaceSession()
    const state = this.getState()
    if (!this.stopping && state.isCreated && !state.isLocked) {
      this.workspaceSession = Buffer.from(credential, 'hex')
    }
  }

  private async linkWorkspaceSession(id: string, credential: string): Promise<void> {
    await this.workspace.link(id)
    this.rememberWorkspaceSession(credential)
    this.publishSnapshot(true)
  }

  private manage<T>(run: () => Promise<T>): Promise<T> {
    const task = this.managementTail.then(async () => {
      if (this.stopping) throw new Error('Wallet manager is shutting down')
      if (!this.initialized) await this.init()
      return run()
    })
    this.managementTail = task.catch(() => undefined)
    return task
  }

  selectAccount(id: string, disconnect: () => Promise<void>): Promise<void> {
    return this.manage(async () => {
      await this.selectProfile(this.getAccounts(), id, disconnect)
    })
  }

  private async selectProfile(accounts: WalletProfiles, id: string, disconnect: () => Promise<void>): Promise<void> {
    if (!accounts.profiles.some((profile) => profile.id === id)) throw new Error('Wallet not found')
    if (accounts.activeId === id) return
    await fs.access(walletVault(this.root, id).filePath)
    const next = { ...accounts, activeId: id }
    await this.activate(
      next,
      async () => {
        await disconnect()
        await this.profilesRepository.save(next)
      },
      () => (this.workspace.isLinked(id) ? this.workspaceSession?.toString('hex') : undefined)
    )
  }

  renameAccount(id: string, name: string): Promise<void> {
    return this.manage(async () => {
      const accounts = this.getAccounts()
      if (!accounts.profiles.some((profile) => profile.id === id)) throw new Error('Wallet not found')
      const next = {
        ...accounts,
        profiles: accounts.profiles.map((profile) => (profile.id === id ? { ...profile, name } : profile)),
      }
      await this.profilesRepository.save(next)
      this.profiles = next
      this.publishSnapshot(true)
    })
  }

  protected override async resolveVaultPassword(password?: string): Promise<string | undefined> {
    if (!this.workspace.exists()) return password
    if (!password) throw new WalletDecryptionError('Wallet password required')
    const id = this.profiles?.activeId ?? LEGACY_ID
    const credential = await this.workspace.credential(password)
    return this.workspace.isLinked(id) ? credential : password
  }

  private async linkProfile(id: string, oldPassword: string, credential: string): Promise<void> {
    if (this.workspace.isLinked(id)) return
    const vault = new WalletKeyStorage(this.accountOptions.secureStorage, walletVault(this.root, id))
    try {
      const metadata = await vault.inspect()
      if (!metadata) throw new Error('Wallet storage is missing')
      if (!metadata.passwordProtected) {
        await vault.protectWithPassword(credential)
      } else {
        try {
          await vault.authenticatePassword(credential)
        } catch (error) {
          if (!(error instanceof WalletDecryptionError) || error instanceof WalletSystemStorageError) throw error
          try {
            await vault.changePassword(oldPassword, credential)
          } catch (error) {
            if (!(error instanceof WalletDecryptionError) || error instanceof WalletSystemStorageError) throw error
            throw new PreviousWalletPasswordRequired('Enter the previous password for this wallet once')
          }
        }
      }
      await this.workspace.link(id)
    } finally {
      vault.destroy()
    }
  }

  private async sharedCredential(accounts: WalletProfiles, password: string): Promise<string> {
    if (this.workspace.exists()) return this.workspace.credential(password)
    const id = accounts.activeId
    if (!id) throw new Error('No wallet exists')
    await super.authenticatePassword(password)
    const credential = await this.workspace.create(password)
    await this.linkProfile(id, password, credential)
    for (const profile of accounts.profiles) {
      if (profile.id === id) continue
      await this.linkProfile(profile.id, password, credential).catch((error) => {
        if (!(error instanceof PreviousWalletPasswordRequired)) throw error
      })
    }
    this.publishSnapshot(true)
    return credential
  }

  private async clearWorkspaceAfterLastWallet(): Promise<void> {
    if (!this.workspace.exists()) return
    try {
      await fs.access(walletVault(this.root, LEGACY_ID).filePath)
    } catch (error) {
      if (!isEnoent(error)) throw error
      await this.workspace.clear()
      return
    }
    throw new Error('Recover the existing wallet before resetting its password')
  }

  override unlock(password: string, signal?: AbortSignal) {
    if (!this.workspace.exists() && (this.profiles?.profiles.length ?? 0) < 2) {
      return super.unlock(password, signal)
    }
    return this.unlockShared(password, undefined, signal)
  }

  unlockShared(password: string, previousPassword?: string, signal?: AbortSignal) {
    const session = this.getSessionRevision()
    return this.manage(async () => {
      if (session !== this.getSessionRevision()) throw new Error('Wallet session changed')
      signal?.throwIfAborted()
      const accounts = this.getAccounts()
      if (!this.workspace.exists() && accounts.profiles.length > 1) {
        await this.sharedCredential(accounts, password)
      }
      const id = accounts.activeId
      if (!this.workspace.exists() || !id) return super.unlock(password, signal)
      const credential = await this.workspace.credential(password)
      if (!this.workspace.isLinked(id)) {
        let oldCredential = previousPassword || password
        if (this.workspace.usesPreviousWorkspace(id)) {
          try {
            oldCredential = await this.workspace.credential(previousPassword ?? password, id)
          } catch {
            throw new PreviousWalletPasswordRequired('Enter the previous Wallet password for this wallet')
          }
        }
        await this.linkProfile(id, oldCredential, credential)
        this.publishSnapshot(true)
      }
      signal?.throwIfAborted()
      if (session !== this.getSessionRevision()) throw new Error('Wallet session changed')
      const result = await this.unlockWithCredential(() => Promise.resolve(credential), signal)
      this.rememberWorkspaceSession(credential)
      return result
    })
  }

  override changePassword(currentPassword: string, nextPassword: string) {
    if (!this.startup && !this.workspace.exists()) return super.changePassword(currentPassword, nextPassword)
    return this.manage(async () => {
      if (!this.workspace.exists()) {
        const accounts = this.getAccounts()
        if (accounts.profiles.length < 2) return super.changePassword(currentPassword, nextPassword)
        await this.sharedCredential(accounts, currentPassword)
      }
      await this.workspace.change(currentPassword, nextPassword)
      return this.lock()
    })
  }

  override setupPassword(password: string) {
    if (!this.workspace.exists()) return super.setupPassword(password)
    return this.manage(async () => {
      const id = this.getAccounts().activeId
      if (!id) throw new Error('No wallet exists')
      const credential = await this.workspace.credential(password)
      const state = await super.setupPassword(credential)
      await this.linkWorkspaceSession(id, credential)
      return state
    })
  }

  private async addProfile<T extends { address: string; addressRaw: string; mnemonic?: string[] }>(
    accounts: WalletProfiles,
    password: string,
    disconnect: () => Promise<void>,
    prepare: (engine: WalletEngine, vault: VaultPersistence) => Promise<T>
  ): Promise<T> {
    const id = randomUUID()
    const vault = walletVault(this.root, id)
    const staging = new WalletEngine({
      ...this.accountOptions,
      vault,
      history: this.historyFor(id),
      bridge: { getBridge: () => null, onBridgeChanged: () => () => {} },
    })
    let saved = false
    let result: T | undefined
    try {
      try {
        result = await prepare(staging, vault)
      } finally {
        await staging.shutdown()
      }
      const { address, addressRaw } = result
      if (accounts.profiles.some((profile) => profile.addressRaw === addressRaw))
        throw new Error('Wallet already exists')
      const number = accounts.nextNumber ?? Math.max(0, ...accounts.profiles.map((profile) => profile.number ?? 0)) + 1
      const next = {
        activeId: id,
        nextNumber: number + 1,
        profiles: [...accounts.profiles, { id, name: null, address, addressRaw, number }],
      }
      await this.activate(
        next,
        async () => {
          await disconnect()
          await this.workspace.link(id)
          await this.profilesRepository.save(next)
          saved = true
        },
        password
      )
      return { ...result, ...this.getState() }
    } finally {
      if (!saved) {
        result?.mnemonic?.fill('')
        this.histories.delete(id)
        await fs.rm(walletDirectory(this.root, id), { recursive: true, force: true }).catch(() => undefined)
      }
    }
  }

  override create(options: { password?: string }) {
    return this.manage(async () => {
      if (this.workspace.exists() && !this.getAccounts().activeId) await this.clearWorkspaceAfterLastWallet()
      return super.create(options)
    })
  }

  beginWalletCreation(password: string, additional: boolean) {
    return this.manage(async () => {
      const { activeId } = this.getAccounts()
      const state = this.getState()
      if (activeId && !additional) throw new Error('Wallet already exists')
      if (state.systemStorageBlocked || !this.accountOptions.secureStorage.isAvailable())
        throw new Error('Unlock system secure storage before creating a wallet')
      if (state.decryptFailed && !this.workspace.exists())
        throw new Error('Recover the unreadable wallet before creating another one')

      const sessionRevision = this.getSessionRevision()
      if (this.workspace.exists() && activeId) await this.workspace.credential(password)
      else if (activeId) await super.authenticatePassword(password)

      const mnemonic = await generateWalletMnemonic()
      try {
        const envelope = await encryptWalletSecret({ type: 'mnemonic', mnemonic }, password, randomBytes(32))
        if (sessionRevision !== this.getSessionRevision()) throw new Error('Wallet session changed')

        this.clearPendingWalletCreation()
        const id = randomUUID()
        const timer = setTimeout(() => {
          void this.cancelWalletCreation(id).catch(() => undefined)
        }, CREATION_WINDOW_MS)
        timer.unref?.()
        this.pendingCreation = {
          id,
          sessionRevision,
          envelope,
          verifier: new WalletBackupVerifier(),
          expiresAt: Date.now() + CREATION_WINDOW_MS,
          timer,
        }
        return { creationId: id, sessionRevision, mnemonic: [...mnemonic] }
      } finally {
        mnemonic.fill('')
      }
    })
  }

  private getPendingWalletCreation(id: string): PendingWalletCreation {
    const pending = this.pendingCreation
    if (!pending || pending.id !== id) throw new Error('Wallet creation expired')
    if (pending.expiresAt <= Date.now() || pending.sessionRevision !== this.getSessionRevision()) {
      this.clearPendingWalletCreation()
      throw new Error('Wallet creation expired')
    }
    return pending
  }

  private clearPendingWalletCreation(): void {
    const pending = this.pendingCreation
    if (!pending) return
    clearTimeout(pending.timer)
    pending.verifier.clear()
    this.pendingCreation = null
  }

  cancelWalletCreation(id: string): Promise<void> {
    return this.manage(async () => {
      if (this.pendingCreation?.id === id) this.clearPendingWalletCreation()
    })
  }

  private async readPendingMnemonic(pending: PendingWalletCreation, password?: string): Promise<string[]> {
    if (!password) throw new WalletDecryptionError('Wallet password required')
    try {
      const secret = await decryptWalletSecret(pending.envelope, password)
      if (secret.type === 'mnemonic') return secret.mnemonic
    } catch {
      throw new WalletDecryptionError('Invalid Wallet password')
    }
    throw new Error('Wallet creation is unavailable')
  }

  challengeWalletCreation(id: string, password?: string) {
    return this.manage(async () => {
      const pending = this.getPendingWalletCreation(id)
      const mnemonic = await this.readPendingMnemonic(pending, password)
      try {
        this.getPendingWalletCreation(id)
        return pending.verifier.create(mnemonic, id)
      } finally {
        mnemonic.fill('')
      }
    })
  }

  completeWalletCreation(
    id: string,
    challengeId: string,
    password: string | undefined,
    answers: string[],
    disconnect: () => Promise<void>
  ) {
    return this.manage(async () => {
      const pending = this.getPendingWalletCreation(id)
      if (!password) throw new WalletDecryptionError('Wallet password required')
      if (!pending.verifier.verify(challengeId, id, answers)) throw new Error('Recovery words do not match')
      const mnemonic = await this.readPendingMnemonic(pending, password)
      try {
        this.getPendingWalletCreation(id)
        const accounts = this.getAccounts()
        let result
        if (accounts.activeId) {
          const credential = await this.sharedCredential(accounts, password)
          this.getPendingWalletCreation(id)
          result = await this.addProfile(accounts, credential, disconnect, (engine) =>
            engine.importWallet(mnemonic, credential)
          )
        } else {
          await this.clearWorkspaceAfterLastWallet()
          this.getPendingWalletCreation(id)
          result = await super.importWallet(mnemonic, password)
        }
        this.clearPendingWalletCreation()
        return result
      } finally {
        mnemonic.fill('')
      }
    })
  }

  async importAdditionalWallet(
    mnemonic: string[],
    password: string,
    version: WalletVersion,
    disconnect: () => Promise<void>
  ) {
    try {
      return await this.manage(async () => {
        const accounts = this.getAccounts()
        if (!accounts.activeId) {
          await this.clearWorkspaceAfterLastWallet()
          return super.importWallet(mnemonic, password, version)
        }
        const { addressRaw } = await deriveWalletAccount(mnemonic, version)
        if (accounts.profiles.some((profile) => profile.addressRaw === addressRaw))
          throw new WalletAlreadyRegistered('This wallet is already in your wallet list')
        const credential = await this.sharedCredential(accounts, password)
        return this.addProfile(accounts, credential, disconnect, (engine) =>
          engine.importWallet(mnemonic, credential, version)
        )
      })
    } finally {
      mnemonic.fill('')
      mnemonic.length = 0
    }
  }

  override async importWallet(mnemonic: string[], password?: string, version: WalletVersion = 'v5R1') {
    const activeId = this.profiles?.activeId
    try {
      return await this.manage(async () => {
        const profile = this.activeProfile()
        if (profile?.id !== (activeId ?? undefined)) throw new Error('Wallet identity changed')
        if (this.workspace.exists() && !this.getAccounts().activeId) await this.clearWorkspaceAfterLastWallet()
        if (profile?.addressRaw) {
          const account = await deriveWalletAccount(mnemonic, version)
          if (profile.addressRaw !== account.addressRaw)
            throw new Error('The recovery phrase does not match the selected wallet')
        }
        if (!this.workspace.exists())
          return super.importWallet(mnemonic, password, version, Boolean(profile?.addressRaw))
        if (!password) throw new WalletDecryptionError('Wallet password required')
        const credential = await this.workspace.credential(password)
        const result = await super.importWallet(mnemonic, credential, version, Boolean(profile?.addressRaw))
        await this.linkWorkspaceSession(profile?.id ?? LEGACY_ID, credential)
        return result
      })
    } finally {
      mnemonic.fill('')
      mnemonic.length = 0
    }
  }

  private archiveDirectory(reference: WalletArchiveReference): string {
    const { walletId, archiveId } = WalletArchiveReferenceSchema.parse(reference)
    return join(walletDirectory(this.root, walletId), 'wallet-recovery', archiveId)
  }

  private async listDirectories(directory: string): Promise<string[]> {
    try {
      return (await fs.readdir(directory, { withFileTypes: true }))
        .filter((item) => item.isDirectory())
        .map((item) => item.name)
    } catch (error) {
      if (isEnoent(error)) return []
      throw error
    }
  }

  async listArchives(): Promise<WalletArchive[]> {
    return this.manage(async () => {
      const folders = [LEGACY_ID, ...(await this.listDirectories(join(this.root, 'wallets')))]
      const archives: WalletArchive[] = []
      for (const walletId of folders) {
        if (walletId !== LEGACY_ID && !z.uuid().safeParse(walletId).success) continue
        for (const archiveId of await this.listDirectories(
          join(walletDirectory(this.root, walletId), 'wallet-recovery')
        )) {
          const candidate = WalletArchiveReferenceSchema.safeParse({ walletId, archiveId })
          if (!candidate.success) continue
          const target = await this.inspectArchive(candidate.data)
          if (target) archives.push(target.archive)
        }
      }
      return archives.sort((left, right) => right.date - left.date)
    })
  }

  private async inspectArchive(reference: WalletArchiveReference) {
    const storage = new WalletKeyStorage(
      this.accountOptions.secureStorage,
      walletVault(this.archiveDirectory(reference), LEGACY_ID)
    )
    try {
      const fingerprint = await storage.getStorageFingerprint()
      if (!fingerprint) return null
      const metadata = await storage.inspect().catch(() => null)
      const address = metadata?.publicKey
        ? createWalletContract(metadata.walletVersion, metadata.publicKey).address.toString({ bounceable: false })
        : ''
      const archive = { ...reference, date: Number(reference.archiveId.split('-')[0]), address }
      return { archive, fingerprint }
    } finally {
      storage.destroy()
    }
  }

  archiveTarget(reference: WalletArchiveReference) {
    return this.manage(() => this.inspectArchive(reference))
  }

  deleteArchive(reference: WalletArchiveReference, expectedFingerprint: string): Promise<void> {
    return this.manage(async () => {
      const directory = this.archiveDirectory(reference)
      const vault = walletVault(directory, LEGACY_ID)
      if ((await vault.fingerprint(vault.filePath)) !== expectedFingerprint)
        throw new Error('Wallet backup changed before deletion')
      await fs.rm(directory, { recursive: true })
    })
  }

  restoreArchive(
    reference: WalletArchiveReference,
    previousPassword: string | undefined,
    password: string,
    disconnect: () => Promise<void>
  ) {
    return this.manage(async () => {
      const directory = this.archiveDirectory(reference)
      const source = walletVault(directory, LEGACY_ID)
      const archive = new WalletKeyStorage(this.accountOptions.secureStorage, source)
      const archivedWorkspace = new WalletWorkspacePassword(directory, this.accountOptions.secureStorage)
      try {
        const metadata = await archive.inspect()
        if (!metadata) throw new Error('Wallet archive is missing')
        await archivedWorkspace.load()
        const oldCredential =
          metadata.passwordProtected && previousPassword
            ? archivedWorkspace.isLinked(reference.walletId)
              ? await archivedWorkspace.credential(previousPassword)
              : archivedWorkspace.usesPreviousWorkspace(reference.walletId)
                ? await archivedWorkspace.credential(previousPassword, reference.walletId)
                : previousPassword
            : undefined
        if (metadata.passwordProtected) await archive.authenticatePassword(oldCredential ?? '')
        const keypair = await archive.load(oldCredential)
        const address = createWalletContract(metadata.walletVersion, keypair.publicKey).address.toRawString()
        const accounts = this.getAccounts()
        if (accounts.profiles.some((item) => item.addressRaw === address))
          throw new WalletAlreadyRegistered('This wallet is already in your wallet list')
        if (!accounts.activeId) await this.clearWorkspaceAfterLastWallet()
        const credential = accounts.activeId
          ? await this.sharedCredential(accounts, password)
          : await this.workspace.create(password)
        const restoredWallet = await this.addProfile(accounts, credential, disconnect, async (engine, vault) => {
          await writeSecureFileAtomic(vault.filePath, await fs.readFile(source.filePath))
          const restored = new WalletKeyStorage(this.accountOptions.secureStorage, vault)
          try {
            if (metadata.passwordProtected) await restored.changePassword(oldCredential!, credential)
            else await restored.protectWithPassword(credential)
          } finally {
            restored.destroy()
          }
          const journal = this.accountOptions.journal.path(`mainnet:${address}`)
          try {
            await fs.mkdir(join(this.root, 'wallet-operations'), { recursive: true, mode: 0o700 })
            await fs.copyFile(join(directory, basename(journal)), journal, fileFlags.COPYFILE_EXCL)
          } catch (error) {
            if (!isEnoent(error) && (error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
          }
          await engine.init()
          return engine.getState()
        })
        await fs.rm(directory, { recursive: true, force: true }).catch((error) => {
          this.accountOptions.logger?.warn('Restored wallet backup could not be removed:', error)
        })
        return restoredWallet
      } finally {
        archive.destroy()
      }
    })
  }

  private profileStorage(profile: WalletProfile): WalletKeyStorage {
    return new WalletKeyStorage(this.accountOptions.secureStorage, walletVault(this.root, profile.id))
  }

  private requireProfile(id: string): WalletProfile {
    const profile = this.getAccounts().profiles.find((entry) => entry.id === id)
    if (!profile) throw new Error('Wallet not found')
    return profile
  }

  async walletTarget(id: string) {
    return this.manage(async () => {
      const profile = this.requireProfile(id)
      const storage = this.profileStorage(profile)
      try {
        const fingerprint = await storage.getStorageFingerprint()
        if (!fingerprint) throw new Error('Wallet not found')
        const metadata = await storage.inspect().catch(() => null)
        return { profile, fingerprint, passwordProtected: metadata?.passwordProtected }
      } finally {
        storage.destroy()
      }
    })
  }

  private async targetPassword(id: string, password?: string): Promise<string | undefined> {
    if (!this.workspace.exists() || !password) return password
    if (this.workspace.isLinked(id)) return this.workspace.credential(password)
    if (this.workspace.usesPreviousWorkspace(id)) return this.workspace.credential(password, id)
    return password
  }

  exportProfileMnemonic(id: string, fingerprint: string, password?: string) {
    return this.manage(async () => {
      const profile = this.requireProfile(id)
      const storage = this.profileStorage(profile)
      try {
        if ((await storage.getStorageFingerprint()) !== fingerprint) throw new Error('Wallet changed before export')
        const words = await storage.getMnemonic(await this.targetPassword(id, password))
        if (!words) throw new Error('This wallet has no recovery phrase')
        return words
      } finally {
        storage.destroy()
      }
    })
  }

  removeTarget(id: string, fingerprint: string, password: string) {
    return this.manage(async () => {
      const accounts = this.getAccounts()
      const profile = this.requireProfile(id)
      const storage = this.profileStorage(profile)
      const active = id === accounts.activeId
      try {
        if ((await storage.getStorageFingerprint()) !== fingerprint) throw new Error('Wallet changed before removal')
        if (active) {
          const identity = this.getIdentitySnapshot()
          if (!identity) throw new Error('Wallet identity is unavailable')
          await this.deleteWalletWithCredential(identity, () => this.targetPassword(id, password))
        } else {
          await storage.authenticatePassword((await this.targetPassword(id, password))!)
          await storage.deleteFile()
          await this.historyFor(id).clear()
        }
        const profiles = accounts.profiles.filter((entry) => entry.id !== id)
        const next = { ...accounts, profiles, activeId: active ? (profiles[0]?.id ?? null) : accounts.activeId }
        if (active) await this.activate(next, () => this.profilesRepository.save(next))
        else {
          await this.profilesRepository.save(next)
          this.profiles = next
          this.publishSnapshot(true)
        }
        if (!next.activeId) await this.clearWorkspaceAfterLastWallet()
        return this.getState()
      } finally {
        storage.destroy()
      }
    })
  }

  async recoverProfile(
    id: string,
    mnemonic: string[],
    password: string,
    version: WalletVersion,
    disconnect: () => Promise<void>
  ) {
    try {
      return await this.manage(async () => {
        const accounts = this.getAccounts()
        const profile = this.requireProfile(id)
        const account = await deriveWalletAccount(mnemonic, version)
        if (!profile.addressRaw || profile.addressRaw !== account.addressRaw)
          throw new WalletRecoveryMismatch('The recovery phrase does not match this wallet')
        if (accounts.activeId === id) await disconnect()
        else await this.selectProfile(accounts, id, disconnect)
        this.lock()
        const credential = await this.workspace.reset(password)
        const result = await super.importWallet(mnemonic, credential, version, true)
        await this.linkWorkspaceSession(id, credential)
        return result
      })
    } finally {
      mnemonic.fill('')
      mnemonic.length = 0
    }
  }

  private async removeProfile(remove: () => Promise<unknown>) {
    return this.manage(async () => {
      const accounts = this.getAccounts()
      await remove()
      const profiles = accounts.profiles.filter(({ id }) => id !== accounts.activeId)
      const next = { activeId: profiles[0]?.id ?? null, profiles, nextNumber: accounts.nextNumber }
      await this.activate(next, () => this.profilesRepository.save(next))
      if (!next.activeId) await this.clearWorkspaceAfterLastWallet()
      return this.getState()
    })
  }

  override deleteWallet(password: string, identity: WalletIdentitySnapshot) {
    if (!this.profiles?.activeId) return super.deleteWallet(password, identity)
    return this.removeProfile(() => super.deleteWallet(password, identity))
  }

  override forgetWallet(fingerprint: string) {
    if (!this.profiles?.activeId) return super.forgetWallet(fingerprint)
    const activeId = this.profiles.activeId
    const revision = this.getSessionRevision()
    return this.removeProfile(() => {
      if (this.profiles?.activeId !== activeId || this.getSessionRevision() !== revision)
        throw new Error('Wallet identity changed')
      return super.forgetWallet(fingerprint)
    })
  }

  override async shutdown(): Promise<void> {
    this.stopping = true
    this.clearWorkspaceSession()
    await this.managementTail
    this.clearPendingWalletCreation()
    await super.shutdown()
  }

  async signX402Payment(
    requirements: PaymentRequirements,
    identity: WalletIdentitySnapshot,
    operationId = randomUUID(),
    expectedSession?: number
  ): Promise<ExactTonPayload> {
    if (expectedSession !== undefined && expectedSession !== this.getSessionRevision())
      throw new Error('Wallet session changed')
    const current = this.getIdentitySnapshot()
    if (JSON.stringify(current) !== JSON.stringify(identity)) throw new Error('Wallet identity changed')
    const op = await this.signForRelay(
      {
        operationId,
        context: 'x402',
        timeoutSeconds: requirements.maxTimeoutSeconds,
        messages: [{ address: requirements.payTo, amount: requirements.amount, bounce: false }],
      },
      async () => true
    )
    if (!op.boc || ['included', 'expired', 'seqno-consumed'].includes(op.phase))
      throw new Error('Payment operation is already resolved')
    return {
      signedBoc: op.boc,
      walletPublicKey: identity.publicKey,
      walletAddress: identity.addressRaw,
      seqno: op.seqno,
      validUntil: op.validUntil,
    }
  }
}
