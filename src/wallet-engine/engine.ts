import { EventEmitter } from 'events'
import { Address, Cell } from '@ton/core'
import { randomUUID } from 'node:crypto'
import { sign } from '@ton/crypto'
import type {
  TonConnectAccount,
  TonConnectOutMessage,
  TonProofReplyPayload,
  SignDataPayloadInput,
  SignDataResult,
} from './signing-types'
import { WalletKeyStorage, WalletDecryptionError, WalletSystemStorageError } from './key-storage'
import type { SecureStorage, VaultPersistence, JournalStore } from './ports'
import { OperationJournal, intentFingerprint, type WalletOperation } from './journal'
import { WalletTransfers, type TransferIntent, type TransferAuthorization } from './transactions'
import { createTonTransferMessage } from './transfer-message'
import { auctionHistoryFields, resolveAuctionRefunds } from './nft-dns'
import { encodeCommentBody, readNftTransfer } from './comment'
import { parseMainnetAddress } from './address-utils'
import {
  createEncryptedCommentBody,
  parseRecipientPublicKey,
  decryptEncryptedComment,
  validateEncryptedCommentBody,
  type DecryptCommentRequest,
} from './encrypted-comment'
import { WalletEngineError } from './errors'
import { WalletHistoryManager } from './history'
import { WalletBackupVerifier } from './backup-verifier'
import type { BridgeProvider } from './ports'
import { WALLET_HISTORY_DEFAULT_LIMIT } from './constants'
import type { WalletState, WalletTransaction, DnsResolveResult } from './schemas'
import { createLogger, type WalletLogger } from './logger'
import { WalletQueryService } from './query-service'
import { WalletSigningService } from './signing-service'

import { WalletAccountService } from './account-service'
import { resolveStructuredTransfers, type StructuredTransferItem } from './structured-transfers'
import { warmupWalletBridge } from './bridge-warmup'
import type { WalletBridgePort } from './bridge-port'

import {
  deriveWalletKeyPair,
  validateTonMnemonic,
  createWalletContract,
  type SupportedWalletContract,
  type WalletVersion,
} from './wallet-versions'
import { buildWalletState } from './wallet-state'
import { WalletIdentityTracker, type WalletIdentitySnapshot } from './wallet-identity'
import { WalletRuntimeState } from './wallet-runtime-state'
import { wipeKeypair, wipePublicKey } from './key-memory'
import {
  buildReserveKeyBody,
  deriveReserveKeyBinding,
  findReserveKeyPublication,
  reserveKeyHashes,
  RESERVE_KEY_AMOUNT,
} from './reserve-keys'

const RESERVE_KEY_CONTEXT = 'reserve-keys'

export interface WalletEngineOptions {
  logger?: WalletLogger
  secureStorage: SecureStorage
  vault: VaultPersistence
  journal: JournalStore
  bridge: BridgeProvider<WalletBridgePort>
  history: WalletHistoryManager
  legacyPending?: () => Promise<Record<string, { seqno: number; validUntil: number }>>
  autoLockMinutes?: number
  enrichHistory?: (
    address: string,
    history: WalletTransaction[],
    includeUnmatched: boolean
  ) => Promise<WalletTransaction[]>
  fallbackHistory?: (address: string, limit: number) => Promise<WalletTransaction[]>
}
export type WalletSnapshot = Readonly<
  WalletState & {
    revision: number
    sessionRevision: number
    operations: readonly WalletOperation[]
    transactions: readonly WalletTransaction[]
  }
>

function tonConnectIntent(messages: TonConnectOutMessage[], operationId: string, validUntil?: number): TransferIntent {
  return {
    operationId,
    validUntil,
    messages: messages.map((message) => ({
      ...message,
      bounce: Address.parseFriendly(message.address).isBounceable,
    })),
  }
}

function freezeSnapshot<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freezeSnapshot(child)
    Object.freeze(value)
  }
  return value
}

export class WalletEngine extends EventEmitter {
  private readonly log: WalletLogger
  private keyStorage: WalletKeyStorage
  private readonly disposeBridgeChanged: () => void
  private disposeHistoryChanged: () => void
  private history: WalletHistoryManager
  private autoLockMinutes: number
  private pageOpen = false
  private publishedSnapshot!: WalletSnapshot
  private snapshotFingerprint = ''
  private readonly snapshotWaiters = new Set<{
    after: number
    resolve: () => void
    reject: (error: Error) => void
  }>()
  private balanceGeneration = 0
  private historyGeneration = 0
  private historyVisible = true
  private walletContract: SupportedWalletContract | null = null
  private walletVersion: WalletVersion = 'v5R1'
  private keypair: { publicKey: Buffer; secretKey: Buffer } | null = null
  private publicKey: Buffer | null = null
  protected initialized = false
  private initializationTask: Promise<void> | null = null
  private decryptFailed: boolean = false
  private systemStorageBlocked: boolean = false
  private weakEncryption: boolean = false
  private needsPasswordSetup: boolean = false
  private backupVerified: boolean = false
  private passwordProtected: boolean = false
  private identity = new WalletIdentityTracker()
  private runtime = new WalletRuntimeState()
  private operationTail: Promise<void> = Promise.resolve()
  private queryService: WalletQueryService
  private signingService: WalletSigningService
  private transfers: WalletTransfers
  private backupVerifier = new WalletBackupVerifier()
  private journal: OperationJournal
  private sessionRevision = 0
  private sessionAbort = new AbortController()
  private recoveryTimer: ReturnType<typeof setInterval> | null = null
  private closed = false
  private shutdownTask: Promise<void> | null = null
  private replacingWallet = false
  private bridgeProvider: BridgeProvider<WalletBridgePort>
  private accountService: WalletAccountService
  constructor(private readonly options: WalletEngineOptions) {
    super()
    this.log = options.logger ?? createLogger('wallet')
    this.bridgeProvider = options.bridge
    this.autoLockMinutes = options.autoLockMinutes ?? 5
    this.history = options.history
    this.keyStorage = this.createKeyStorage(options.vault)
    this.journal = new OperationJournal(options.journal)
    this.transfers = new WalletTransfers(
      {
        identity: () => {
          const identity = this.getIdentitySnapshot()
          if (!identity) throw new Error('Wallet not initialized')
          return identity
        },
        contract: () => {
          if (!this.walletContract) throw new Error('Wallet not initialized')
          return this.walletContract
        },
        session: () => this.sessionRevision,
        signal: () => this.sessionAbort.signal,
        assertReady: () => this.assertSigningReady(),
        provider: () => {
          const bridge = this.getBridge()
          if (!bridge) throw new Error('Bridge not connected')
          return bridge
        },
        withSecret: (operation) => this.signWithKeyUnlocked(operation),
        changed: (operation) => this.publishOperation(operation),
        submissionFailed: (error) => this.log.warn('Wallet submission was not confirmed:', error),
        timing: (phase, durationMs, source) => this.logTransferTiming(phase, durationMs, source),
      },
      this.journal
    )
    this.queryService = new WalletQueryService(() => this.getBridge(), this.log)
    this.signingService = new WalletSigningService({
      getAddress: () => this.walletContract?.address ?? null,
      nowSeconds: () => Math.floor(Date.now() / 1000),
      signDigest: (digest, signal) =>
        this.signWithKeyUnlocked((secretKey) => {
          signal?.throwIfAborted()
          return Buffer.from(sign(digest, secretKey))
        }),
    })
    this.accountService = new WalletAccountService({
      getPublicKey: () => this.publicKey,
      getContract: () => this.walletContract,
    })
    this.publishedSnapshot = freezeSnapshot({
      ...this.getState(),
      revision: 0,
      sessionRevision: 0,
      operations: [],
      transactions: [],
    })
    this.disposeHistoryChanged = this.history.onChanged(() => this.publishSnapshot())
    this.disposeBridgeChanged = this.bridgeProvider.onBridgeChanged((bridge) => {
      this.queryService.clearRecipientCache()
      this.balanceGeneration++
      this.unsubscribeAccount()
      if (!bridge || !this.initialized || !this.walletContract) return
      this.subscribeAccount()
      void this.refreshBridgeState()
    })
  }
  private createKeyStorage(vault: VaultPersistence): WalletKeyStorage {
    const storage = new WalletKeyStorage(this.options.secureStorage, vault, this.log)
    storage.setAutoLockMinutes(this.autoLockMinutes)
    storage.setOnLock(() => {
      if (this.keyStorage !== storage) return
      this.onWalletLocked()
      this.invalidateSession()
      this.backupVerifier.clear()
      this.journal.lock()
      this.stopRecovery()
      this.keypair = null
      this.publishState()
    })
    return storage
  }

  protected switchAccountStorage(
    vault: VaultPersistence,
    history: WalletHistoryManager,
    commit: () => Promise<void>,
    getCredential?: () => string | undefined
  ): Promise<void> {
    return this.runExclusive(() =>
      this.withAccountTransition(async () => {
        await commit()
        this.resetWalletAfterRemoval(false)
        this.disposeHistoryChanged()
        this.history = history
        this.historyVisible = true
        this.historyGeneration++
        this.disposeHistoryChanged = history.onChanged(() => this.publishSnapshot())
        this.keyStorage = this.createKeyStorage(vault)
        this.keyStorage.setPageOpen(this.pageOpen)
        this.initialized = false
        await this.initializeStorage()
        if (this.walletContract) {
          const credential = getCredential?.()
          if (credential) await this.unlockUnlocked(credential).catch(() => this.lock())
          await history.getAll().catch(() => undefined)
          this.subscribeAccount()
          void this.getBalance().catch(() => undefined)
        }
      })
    )
  }

  private async withAccountTransition<T>(transition: () => Promise<T>): Promise<T> {
    this.replacingWallet = true
    this.invalidateSession()
    this.stopRecovery()
    try {
      await this.journal.flush().catch(() => undefined)
      return await transition()
    } catch (error) {
      this.replacingWallet = false
      if (!this.closed && this.keypair && this.journal.isOpen()) this.startRecovery(this.sessionRevision)
      throw error
    } finally {
      this.replacingWallet = false
      this.publishState()
    }
  }
  init(): Promise<void> {
    if (this.closed) return Promise.reject(new WalletEngineError('SHUTDOWN', 'Wallet engine is shut down'))
    if (this.initializationTask) return this.initializationTask
    if (this.initialized) return Promise.resolve()
    const startedAt = Date.now()
    const task = this.runExclusive(() => this.initializeStorage())
      .then(async () => {
        if (this.closed) throw new WalletEngineError('SHUTDOWN', 'Wallet engine is shut down')
        // Network warmup must not hold the vault mutation queue or delay shutdown.
        if (this.walletContract && this.getBridge()) {
          this.subscribeAccount()
          await this.refreshBridgeState()
        }
        if (this.closed) throw new WalletEngineError('SHUTDOWN', 'Wallet engine is shut down')
        if (this.walletContract) {
          this.log.status('wallet.ready', `wallet ready · ${Date.now() - startedAt}ms`, {
            durationMs: Date.now() - startedAt,
          })
        }
        this.publishState()
      })
      .finally(() => {
        if (this.initializationTask === task) this.initializationTask = null
      })
    this.initializationTask = task
    return task
  }
  private async initializeStorage(): Promise<void> {
    const session = this.sessionRevision
    let walletExists: boolean
    try {
      walletExists = await this.keyStorage.exists()
    } catch (error) {
      this.assertSessionRevision(session)
      this.log.error('Wallet storage is unavailable:', error)
      this.blockSystemStorage()
      return
    }
    this.assertSessionRevision(session)
    if (walletExists) {
      try {
        const metadata = await this.keyStorage.inspect()
        this.assertSessionRevision(session)
        this.passwordProtected = metadata?.passwordProtected ?? false
        if (metadata?.publicKey) {
          this.publicKey = Buffer.from(metadata.publicKey)
          this.walletVersion = metadata.walletVersion
          this.walletContract = createWalletContract(this.walletVersion, metadata.publicKey)
          this.backupVerified = metadata.backupVerified
        } else {
          const keypair = await this.keyStorage.load()
          this.assertSessionRevision(session)
          this.keypair = keypair
          this.publicKey = Buffer.from(this.keypair.publicKey)
          this.walletVersion = metadata?.walletVersion ?? 'v5R1'
          this.walletContract = createWalletContract(this.walletVersion, this.keypair.publicKey)
          this.backupVerified = metadata?.backupVerified ?? false
        }
        this.identity.advance()
        this.weakEncryption = !this.passwordProtected && this.keyStorage.isBasicTextBackend()
        this.needsPasswordSetup = !this.passwordProtected
        if (this.needsPasswordSetup) {
          this.keyStorage.lock()
          this.keypair = null
        }
      } catch (error) {
        this.assertSessionRevision(session)
        if (error instanceof WalletSystemStorageError) {
          this.log.error('System secure storage is unavailable:', error)
          this.systemStorageBlocked = true
          this.publishState()
        } else if (error instanceof WalletDecryptionError) {
          this.log.error('Wallet decryption failed (keyring backend may have changed):', error)
          this.decryptFailed = true
          this.publishState()
        } else {
          this.log.error('Failed to load wallet:', error)
        }
      }
    } else {
      this.log.info('No wallet found, waiting for creation')
    }
    this.initialized = true
  }

  protected blockSystemStorage(): void {
    this.systemStorageBlocked = true
    this.initialized = true
    this.publishState()
  }
  async create(options: { password?: string }): Promise<WalletState & { mnemonic: string[] }> {
    const { password } = options
    if (!this.initialized) {
      await this.init()
    }
    return this.runExclusive(async () => {
      if (!password) throw new Error('A wallet password is required')
      if (this.keypair || this.publicKey || this.walletContract) {
        throw new Error('Wallet already exists')
      }
      if (this.decryptFailed) {
        throw new Error('Recover or explicitly delete the unreadable wallet before creating a new one')
      }
      if (this.systemStorageBlocked) {
        throw new Error('Unlock system secure storage before creating a wallet')
      }
      const { keypair, mnemonic } = await this.keyStorage.generateFromMnemonic(password)
      this.keypair = keypair
      this.publicKey = Buffer.from(keypair.publicKey)
      this.walletVersion = 'v5R1'
      this.walletContract = createWalletContract(this.walletVersion, this.keypair.publicKey)
      this.runtime.resetAccount()
      this.weakEncryption = false
      this.passwordProtected = true
      this.needsPasswordSetup = false
      this.backupVerified = false
      this.identity.advance()
      const session = this.sessionRevision
      await this.resetVisibleHistory()
      this.assertWalletSession(session)
      await this.openJournal()
      this.assertWalletSession(session)
      this.subscribeAccount()
      const state = this.getState()
      this.publishState()
      this.log.info('Wallet created')
      const result = { ...state, mnemonic: [...mnemonic] }
      mnemonic.fill('')
      ;(mnemonic as string[]).length = 0
      return result
    })
  }
  async importWallet(
    mnemonic: string[],
    password?: string,
    walletVersion: WalletVersion = 'v5R1',
    preserveHistory = false
  ): Promise<WalletState> {
    try {
      if (!this.initialized) {
        await this.init()
      }
      if (this.systemStorageBlocked) {
        throw new Error('Unlock system secure storage before importing a wallet')
      }
      return await this.runExclusive(async () => {
        if (!password) throw new Error('A wallet password is required')
        const preparationSession = this.sessionRevision
        if (!(await validateTonMnemonic(mnemonic))) throw new Error('Invalid mnemonic phrase')
        this.assertSessionRevision(preparationSession)
        const candidateKeys = await deriveWalletKeyPair(mnemonic)
        const candidate = new OperationJournal(this.options.journal)
        try {
          this.assertSessionRevision(preparationSession)
          this.replacingWallet = true
          this.invalidateSession()
          const importSession = this.sessionRevision
          // Cancel old continuations and settle their writes before reading the replacement journal.
          // A failed send can leave a rejected tail; the durable journal is validated below.
          await this.journal.flush().catch(() => undefined)
          this.assertSessionRevision(importSession)
          const address = createWalletContract(walletVersion, candidateKeys.publicKey).address.toRawString()
          await candidate.open(candidateKeys.secretKey, `mainnet:${address}`)
          this.assertSessionRevision(importSession)
          await this.importLegacyPending(candidate, address)
          this.assertSessionRevision(importSession)
          const importedKeypair = await this.keyStorage.importFromMnemonic(mnemonic, password, walletVersion)
          if (this.closed) throw new WalletEngineError('SHUTDOWN', 'Wallet engine is shut down')
          const importedContract = createWalletContract(walletVersion, importedKeypair.publicKey)
          const previousKeypair = this.keypair
          const previousPublicKey = this.publicKey
          this.keypair = importedKeypair
          this.publicKey = Buffer.from(importedKeypair.publicKey)
          this.walletContract = importedContract
          this.walletVersion = walletVersion
          wipeKeypair(previousKeypair, importedKeypair)
          wipePublicKey(previousPublicKey)
          this.runtime.resetAccount()
          this.decryptFailed = false
          this.systemStorageBlocked = false
          this.weakEncryption = false
          this.passwordProtected = true
          this.needsPasswordSetup = false
          this.backupVerified = true
          this.identity.advance()
          this.invalidateSession()
          this.journal.lock()
          this.journal = candidate
          this.transfers.setJournal(candidate)
          const session = this.sessionRevision
          if (!preserveHistory) await this.resetVisibleHistory()
          this.replacingWallet = false
          this.startRecovery(session)
          this.subscribeAccount()

          const state = this.getState()
          this.publishState()
          this.log.info('Wallet imported from mnemonic')
          return state
        } catch (error) {
          if (this.journal !== candidate) candidate.lock()
          throw error
        } finally {
          wipeKeypair(candidateKeys)
          this.replacingWallet = false
          this.publishSnapshot()
        }
      })
    } finally {
      mnemonic.fill('')
      ;(mnemonic as string[]).length = 0
    }
  }

  protected resolveVaultPassword(password?: string): Promise<string | undefined> {
    return Promise.resolve(password)
  }

  async authenticatePassword(password: string): Promise<void> {
    return this.runExclusive(async () => {
      await this.keyStorage.authenticatePassword((await this.resolveVaultPassword(password))!)
    })
  }

  async getForgetSnapshot(): Promise<{ fingerprint: string } | null> {
    const fingerprint = await this.keyStorage.getStorageFingerprint()
    return fingerprint ? { fingerprint } : null
  }

  async forgetWallet(expectedFingerprint: string): Promise<WalletState> {
    return this.runExclusive(() =>
      this.withAccountTransition(async () => {
        const { recoveryId } = await this.keyStorage.quarantine(expectedFingerprint)
        const state = this.resetWalletAfterRemoval()
        await this.resetVisibleHistory()
        this.log.info(`Wallet removed from this device; encrypted recovery preserved as ${recoveryId}`)
        return state
      })
    )
  }

  async deleteWallet(password: string, expectedIdentity: WalletIdentitySnapshot): Promise<WalletState> {
    return this.deleteWalletWithCredential(expectedIdentity, () => this.resolveVaultPassword(password))
  }

  protected deleteWalletWithCredential(
    expectedIdentity: WalletIdentitySnapshot,
    credential: () => Promise<string | undefined>
  ): Promise<WalletState> {
    return this.runExclusive(async () => {
      this.assertWalletIdentity(expectedIdentity)
      await this.keyStorage.authenticatePassword((await credential())!)
      return this.withAccountTransition(async () => {
        await this.keyStorage.deleteFile()
        const state = this.resetWalletAfterRemoval()
        await this.resetVisibleHistory()
        this.log.info('Wallet deleted')
        return state
      })
    })
  }
  async exportMnemonic(password?: string): Promise<{ mnemonic: string[] }> {
    if (this.closed) throw new Error('Wallet engine is shut down')
    const session = this.sessionRevision
    const vault = this.keyStorage
    const result = await vault.getMnemonic(await this.resolveVaultPassword(password))
    if (session !== this.sessionRevision || this.replacingWallet) {
      result?.mnemonic.fill('')
      throw new Error('Wallet session changed')
    }
    if (!result) {
      throw new Error('This wallet was created with a raw seed and has no mnemonic phrase')
    }
    return result
  }
  async unlock(password: string, signal?: AbortSignal): Promise<WalletState> {
    return this.unlockWithCredential(() => this.resolveVaultPassword(password), signal)
  }

  protected unlockWithCredential(
    resolveCredential: () => Promise<string | undefined>,
    signal?: AbortSignal
  ): Promise<WalletState> {
    const session = this.sessionRevision
    return this.runExclusive(async () => {
      const credential = await resolveCredential()
      signal?.throwIfAborted()
      if (session !== this.sessionRevision) throw new Error('Wallet session changed')
      return this.unlockUnlocked(credential!, signal)
    })
  }

  protected onWalletLocked(): void {}

  lock(): WalletState {
    this.onWalletLocked()
    this.invalidateSession()
    this.journal.lock()
    this.backupVerifier.clear()
    this.stopRecovery()
    this.keyStorage.lock()
    this.keypair = null
    this.publishSnapshot()
    return this.getState()
  }
  async setupPassword(password: string): Promise<WalletState> {
    const identity = this.getIdentitySnapshot()
    return this.runExclusive(async () => {
      if (identity) this.assertWalletIdentity(identity)
      await this.keyStorage.protectWithPassword(password)
      const metadata = await this.keyStorage.inspect()
      this.needsPasswordSetup = false
      this.weakEncryption = false
      this.passwordProtected = true
      this.backupVerified = metadata?.backupVerified ?? false
      this.lock()
      return this.unlockUnlocked(password)
    })
  }
  async createBackupChallenge(password?: string): Promise<{ challengeId: string; indexes: number[] }> {
    const identity = this.getIdentitySnapshot()
    const session = this.sessionRevision
    if (!identity) throw new Error('Wallet not initialized')
    const result = await this.exportMnemonic(password)
    try {
      this.assertWalletIdentity(identity)
      if (session !== this.sessionRevision) throw new Error('Wallet session changed')
      return this.backupVerifier.create(result.mnemonic, JSON.stringify([identity, session]))
    } finally {
      result.mnemonic.fill('')
    }
  }
  async verifyBackup(challengeId: string, password: string | undefined, answers: string[]): Promise<WalletState> {
    const identity = this.getIdentitySnapshot()
    if (
      !identity ||
      !this.backupVerifier.verify(challengeId, JSON.stringify([identity, this.sessionRevision]), answers)
    )
      throw new Error('Recovery words do not match')
    return this.markBackupVerified(password, identity, this.sessionRevision)
  }
  private async markBackupVerified(
    password: string | undefined,
    identity: WalletIdentitySnapshot,
    session: number
  ): Promise<WalletState> {
    return this.runExclusive(async () => {
      this.assertWalletIdentity(identity)
      this.assertSessionRevision(session)
      await this.keyStorage.markBackupVerified(await this.resolveVaultPassword(password))
      this.backupVerified = true
      const state = this.getState()
      this.publishState()
      return state
    })
  }
  async changePassword(currentPassword: string, nextPassword: string): Promise<WalletState> {
    const identity = this.getIdentitySnapshot()
    return this.runExclusive(async () => {
      if (identity) this.assertWalletIdentity(identity)
      await this.keyStorage.changePassword(currentPassword, nextPassword)
      this.lock()
      return this.unlockUnlocked(nextPassword)
    })
  }
  getState(): WalletState {
    return buildWalletState({
      publicKey: this.publicKey,
      contract: this.walletContract,
      balance: this.runtime.balance,
      isLocked: this.keyStorage.isLocked(),
      decryptFailed: this.decryptFailed,
      systemStorageBlocked: this.systemStorageBlocked,
      weakEncryption: this.weakEncryption,
      needsPasswordSetup: this.needsPasswordSetup,
      passwordProtected: this.passwordProtected,
      backupVerified: this.backupVerified,
      walletVersion: this.walletVersion,
    })
  }
  private resetWalletAfterRemoval(publish = true): WalletState {
    this.invalidateSession()
    this.journal.lock()
    this.backupVerifier.clear()
    this.stopRecovery()
    wipeKeypair(this.keypair)
    wipePublicKey(this.publicKey)
    this.keypair = null
    this.publicKey = null
    this.keyStorage.destroy()
    this.walletContract = null
    this.runtime.resetAccount()
    this.decryptFailed = false
    this.systemStorageBlocked = false
    this.weakEncryption = false
    this.needsPasswordSetup = false
    this.backupVerified = false
    this.passwordProtected = false
    this.identity.advance()
    const state = this.getState()
    if (publish) this.publishState()
    return state
  }
  async getBalance(expectedIdentity?: WalletIdentitySnapshot): Promise<string> {
    if (this.closed) throw new WalletEngineError('SHUTDOWN', 'Wallet engine is shut down')
    if (expectedIdentity) this.assertWalletIdentity(expectedIdentity)
    const generation = ++this.balanceGeneration
    const identity = this.getIdentitySnapshot()
    const address = this.walletContract?.address.toString() ?? null
    const fetched = await this.queryService.getBalance(address, this.runtime.balance)
    if (this.closed) throw new WalletEngineError('SHUTDOWN', 'Wallet engine is shut down')
    if (JSON.stringify(identity) !== JSON.stringify(this.getIdentitySnapshot()))
      throw new WalletEngineError('IDENTITY_CHANGED', 'Wallet identity changed')
    if (expectedIdentity) this.assertWalletIdentity(expectedIdentity)
    if (generation !== this.balanceGeneration) return this.runtime.balance
    if (this.runtime.setBalance(fetched)) {
      this.publishSnapshot()
      this.emit('balance-updated', fetched)
    }
    return this.runtime.balance
  }
  async fetchOnChainHistory(limit: number = WALLET_HISTORY_DEFAULT_LIMIT): Promise<WalletTransaction[]> {
    const address = this.walletContract?.address.toString()
    const history = await this.queryService.fetchOnChainHistory(address ?? null, limit)
    return address ? this.enrichHistory(address, history, true) : history
  }

  private async enrichHistory(
    address: string,
    history: WalletTransaction[],
    includeUnmatched: boolean
  ): Promise<WalletTransaction[]> {
    const enriched = await resolveAuctionRefunds(this.getBridge(), history, this.history.snapshot())
    return (await this.options.enrichHistory?.(address, enriched, includeUnmatched).catch(() => enriched)) ?? enriched
  }

  getTonConnectAccount(): TonConnectAccount | null {
    if (this.replacingWallet) return null
    return this.accountService.getTonConnectAccount()
  }

  private assertTonConnectSession(address: string | undefined, session: number | undefined): void {
    if (session !== undefined && session !== this.sessionRevision) throw new Error('Wallet session changed')
    this.accountService.assertTonConnectAccount(address)
  }

  private withTonConnectSession<T>(
    address: string | undefined,
    session: number = this.sessionRevision,
    sign: () => Promise<T>,
    signal?: AbortSignal
  ): Promise<T> {
    if (session !== this.sessionRevision) throw new Error('Wallet session changed')
    return this.runExclusive(() => {
      signal?.throwIfAborted()
      this.assertTonConnectSession(address, session)
      return sign()
    })
  }

  async resolveTonConnectItems(
    items: readonly StructuredTransferItem[],
    expectedAddress: string,
    expectedSession = this.sessionRevision,
    signal?: AbortSignal
  ) {
    const assertCurrent = () => {
      signal?.throwIfAborted()
      this.assertSigningReady()
      this.assertTonConnectSession(expectedAddress, expectedSession)
    }
    assertCurrent()
    const bridge = this.getBridge()
    if (!bridge) throw new Error('Bridge not connected')
    return resolveStructuredTransfers(items, expectedAddress, bridge, assertCurrent)
  }

  async signTonConnectMessage(
    messages: TonConnectOutMessage[],
    expectedAddress: string,
    operationId: string,
    validUntil: number | undefined,
    expectedSession: number | undefined,
    authorize: TransferAuthorization,
    signal?: AbortSignal
  ): Promise<string> {
    this.assertTonConnectSession(expectedAddress, expectedSession)
    const operation = await this.transfers.signMessage(
      tonConnectIntent(messages, operationId, validUntil),
      authorize,
      signal
    )
    if (!operation.boc) throw new Error('Signed message unavailable')
    return operation.boc
  }

  async signTonConnectTransaction(
    messages: TonConnectOutMessage[],
    expectedAddress?: string,
    operationId: string = randomUUID(),
    validUntil?: number,
    expectedSession?: number,
    authorize?: TransferAuthorization,
    signal?: AbortSignal
  ): Promise<string> {
    this.assertTonConnectSession(expectedAddress, expectedSession)
    const op = await this.transfers.sendTransfer(
      tonConnectIntent(messages, operationId, validUntil),
      authorize,
      true,
      signal
    )
    if (!op.boc) throw new Error('Signed operation unavailable')
    return op.boc
  }

  async signTonProof(
    domain: string,
    payload: string,
    expectedAddress?: string,
    expectedSession?: number
  ): Promise<TonProofReplyPayload> {
    return this.withTonConnectSession(expectedAddress, expectedSession, () =>
      this.signingService.signTonProof(domain, payload)
    )
  }

  async signData(
    domain: string,
    payload: SignDataPayloadInput,
    expectedAddress?: string,
    expectedSession?: number,
    signal?: AbortSignal
  ): Promise<SignDataResult> {
    return this.withTonConnectSession(
      expectedAddress,
      expectedSession,
      () => this.signingService.signData(domain, payload, signal),
      signal
    )
  }

  private async signWithKeyUnlocked<T>(fn: (secretKey: Buffer) => T): Promise<T> {
    this.assertSigningReady()
    return this.withUnlockedKey(fn)
  }
  private async withUnlockedKey<T>(fn: (secretKey: Buffer) => T): Promise<T> {
    this.assertUnlocked()
    const session = this.sessionRevision
    if (!this.keypair || this.keyStorage.isLocked()) {
      this.keypair = await this.keyStorage.load()
    }
    this.assertUnlocked()
    if (session !== this.sessionRevision) throw new Error('Wallet session changed')
    return fn(this.keypair.secretKey)
  }
  async resolveDomain(domain: string): Promise<DnsResolveResult> {
    return this.queryService.resolveDomain(domain)
  }

  async resolveRecipient(input: string): Promise<{ address: string; domain?: string }> {
    return this.queryService.resolveRecipient(input)
  }

  private runExclusive<T>(operation: () => T | Promise<T>): Promise<T> {
    const result = this.operationTail.then(() => {
      if (this.closed) throw new Error('Wallet engine is shut down')
      return operation()
    })
    this.operationTail = result.then(
      () => {},
      () => {}
    )
    return result
  }

  private async unlockUnlocked(password: string, signal?: AbortSignal): Promise<WalletState> {
    const session = this.sessionRevision
    const keypair = await this.keyStorage.load(password)
    if (session !== this.sessionRevision || signal?.aborted) {
      this.keyStorage.lock()
      signal?.throwIfAborted()
      throw new Error('Wallet session changed')
    }
    if (!this.publicKey || !keypair.publicKey.equals(this.publicKey)) throw new Error('Wallet identity mismatch')
    this.keypair = keypair
    this.invalidateSession()
    const unlockedSession = this.sessionRevision
    try {
      await this.openJournal()
      signal?.throwIfAborted()
      this.assertWalletSession(unlockedSession)
    } catch (error) {
      if (this.sessionRevision === unlockedSession) this.lock()
      throw error
    }
    const state = this.getState()
    this.publishState()
    return state
  }

  private assertSigningReady(): void {
    if (this.replacingWallet) throw new WalletEngineError('SEND_IN_PROGRESS', 'Wallet replacement is in progress', true)
    this.assertUnlocked()
    if (!this.backupVerified) throw new Error('Wallet backup verification required')
  }
  private assertUnlocked(): void {
    if (this.closed) throw new Error('Wallet engine is shut down')
    if (this.keyStorage.isLocked()) throw new Error('Wallet is locked')
    if (this.needsPasswordSetup) throw new Error('Wallet password setup required')
    if (!this.keypair || !this.walletContract) throw new Error('Wallet not initialized')
  }
  private assertSessionRevision(session: number): void {
    if (this.closed) throw new WalletEngineError('SHUTDOWN', 'Wallet engine is shut down')
    if (session !== this.sessionRevision) throw new WalletEngineError('IDENTITY_CHANGED', 'Wallet session changed')
  }
  private assertWalletSession(session: number): void {
    this.assertSessionRevision(session)
    this.assertUnlocked()
  }
  getIdentitySnapshot(): WalletIdentitySnapshot | null {
    return this.identity.snapshot(this.publicKey, this.walletContract?.address.toRawString() ?? null)
  }

  private assertWalletIdentity(expected: WalletIdentitySnapshot): void {
    this.identity.assertCurrent(this.getIdentitySnapshot(), expected)
  }
  withAutoLockPaused<T>(operation: () => Promise<T>): Promise<T> {
    return this.keyStorage.withAutoLockPaused(operation)
  }

  setPageOpen(open: boolean): void {
    this.pageOpen = open
    this.keyStorage.setPageOpen(open)
  }

  setAutoLockMinutes(minutes: number): void {
    this.autoLockMinutes = minutes
    this.keyStorage.setAutoLockMinutes(minutes)
  }

  destroy(): void {
    this.onWalletLocked()
    this.closed = true
    this.queryService.clearRecipientCache()
    this.rejectSnapshotWaiters()
    this.runtime.stopSubscription()
    this.disposeBridgeChanged()
    this.disposeHistoryChanged()
    this.keyStorage.destroy()
    this.invalidateSession()
    this.journal.lock()
    this.backupVerifier.clear()
    this.stopRecovery()
    wipeKeypair(this.keypair)
    wipePublicKey(this.publicKey)
    this.keypair = null
    this.publicKey = null
    this.walletContract = null
    this.initialized = false
    this.publishState()
    this.log.info('Wallet manager destroyed')
  }

  private subscribeAccount(): void {
    const bridge = this.getBridge()
    if (!bridge || !this.walletContract) return
    const address = this.walletContract.address.toString()
    const accountHistory = this.history
    const identity = this.getIdentitySnapshot()
    const isCurrent = () => !this.closed && JSON.stringify(identity) === JSON.stringify(this.getIdentitySnapshot())
    this.runtime.startSubscription(bridge, address, {
      currentBalance: () => this.runtime.balance,
      accountObserved: () => {
        this.balanceGeneration++
      },
      balanceChanged: (balance) => {
        this.runtime.setBalance(balance)
        this.publishSnapshot()
        this.emit('balance-updated', balance)
      },
      convertTransaction: (transaction) => this.queryService.convertRawTransaction(transaction, address),
      transactionReceived: (transaction) => {
        void this.enrichHistory(address, [transaction], false)
          .then((history) => accountHistory.reconcile(history, isCurrent))
          .then((history) => {
            if (isCurrent() && !(transaction.type === 'receive' && transaction.reserveKeyRegistration))
              this.emit(
                'new-transaction',
                history.find(
                  (item) => item.id === transaction.id || Boolean(item.hash && item.hash === transaction.hash)
                ) ?? transaction
              )
          })
          .catch(() => undefined)
        void this.resolvePending().catch(() => undefined)
      },
      refreshBalance: () => this.getBalance(),
      refreshFailed: (error) => this.log.debug('Balance refresh after tx push failed:', error),
    })
  }

  private unsubscribeAccount(): void {
    this.runtime.stopSubscription()
  }

  private async refreshBridgeState(): Promise<void> {
    await Promise.allSettled([
      warmupWalletBridge(() => this.getBalance()).then((ready) => {
        if (!ready) this.log.warn('Liteserver pool warmup: shard did not respond, proceeding with cached balance')
      }),
      this.resolvePending(),
    ])
  }

  private invalidateSession(): void {
    this.sessionRevision++
    const previous = this.sessionAbort
    this.sessionAbort = new AbortController()
    previous.abort()
  }
  getSessionRevision(): number {
    return this.sessionRevision
  }
  snapshot(): WalletSnapshot {
    if (this.closed) throw new WalletEngineError('SHUTDOWN', 'Wallet engine is shut down')
    return this.publishedSnapshot
  }
  async waitForChange(afterRevision: number): Promise<WalletSnapshot> {
    if (this.closed) throw new WalletEngineError('SHUTDOWN', 'Wallet engine is shut down')
    if (!Number.isSafeInteger(afterRevision) || afterRevision < 0)
      throw new WalletEngineError('INVALID_REVISION', 'Invalid wallet snapshot revision')
    if (this.publishedSnapshot.revision <= afterRevision)
      await new Promise<void>((resolve, reject) => this.snapshotWaiters.add({ after: afterRevision, resolve, reject }))
    return this.snapshot()
  }
  private rejectSnapshotWaiters(): void {
    for (const waiter of this.snapshotWaiters)
      waiter.reject(new WalletEngineError('SHUTDOWN', 'Wallet engine is shut down'))
    this.snapshotWaiters.clear()
  }
  private publishState(): void {
    this.publishSnapshot()
    this.emit('state-changed', this.getState())
  }
  protected publishSnapshot(force = false): void {
    if (this.closed || !this.publishedSnapshot) return
    const value = {
      ...this.getState(),
      sessionRevision: this.sessionRevision,
      operations: this.journal.list(),
      transactions: this.walletContract && this.historyVisible ? this.history.snapshot() : [],
    }
    const fingerprint = JSON.stringify(value)
    if (!force && fingerprint === this.snapshotFingerprint) return
    const revision = this.publishedSnapshot.revision + 1
    if (!Number.isSafeInteger(revision))
      throw new WalletEngineError('REVISION_EXHAUSTED', 'Wallet snapshot revision exhausted')
    this.snapshotFingerprint = fingerprint
    this.publishedSnapshot = freezeSnapshot({ ...value, revision })
    for (const waiter of this.snapshotWaiters) {
      if (revision > waiter.after) {
        this.snapshotWaiters.delete(waiter)
        waiter.resolve()
      }
    }
    this.emit('snapshot-changed', this.publishedSnapshot)
  }
  shutdown(): Promise<void> {
    if (this.shutdownTask) return this.shutdownTask
    // Share the drain before abort callbacks can re-enter shutdown. An engaged
    // vault write (including rollback) must settle before the profile is released.
    this.shutdownTask = Promise.resolve().then(async () => {
      try {
        await this.operationTail
        await this.journal.flush()
      } finally {
        this.destroy()
      }
    })
    this.closed = true
    this.rejectSnapshotWaiters()
    this.invalidateSession()
    this.stopRecovery()
    return this.shutdownTask
  }
  private publishOperation(operation: WalletOperation): void {
    this.publishState()
    this.emit('operation-changed', operation)
    if (operation.messages.length) {
      const identity = this.getIdentitySnapshot()
      const isCurrent = () => !this.closed && JSON.stringify(identity) === JSON.stringify(this.getIdentitySnapshot())
      const tx = this.operationTransaction(operation)
      void this.history
        .reconcile([tx], isCurrent)
        .then(
          (history) =>
            isCurrent() &&
            this.emit(
              'new-transaction',
              history.find(
                (item) =>
                  item.operationId === operation.id || item.id === tx.id || Boolean(item.hash && item.hash === tx.hash)
              ) ?? tx
            )
        )
        .catch(() => undefined)
    }
  }
  private stopRecovery(): void {
    if (this.recoveryTimer) clearInterval(this.recoveryTimer)
    this.recoveryTimer = null
  }
  private async openJournal(): Promise<void> {
    this.assertUnlocked()
    const session = this.sessionRevision
    const journal = this.journal
    const address = this.walletContract!.address.toRawString()
    await journal.open(this.keypair!.secretKey, `mainnet:${address}`)
    this.assertWalletSession(session)
    await this.importLegacyPending(journal, address)
    this.startRecovery(session)
  }
  private startRecovery(session: number): void {
    const assertCurrent = () => {
      this.assertWalletSession(session)
      if (!this.journal.isOpen()) throw new WalletEngineError('JOURNAL_LOCKED', 'Operation journal is locked')
    }
    assertCurrent()
    this.publishSnapshot()
    assertCurrent()
    this.emit('journal-opened', this.journal.list())
    assertCurrent()
    const pending = this.journal.pending()
    if (pending) this.publishOperation(pending)
    assertCurrent()
    this.stopRecovery()
    this.recoveryTimer = setInterval(() => {
      void this.resolvePending().catch(() => undefined)
    }, 30_000)
    this.recoveryTimer.unref?.()
    void this.resolvePending().catch(() => undefined)
  }
  private async importLegacyPending(journal: OperationJournal, address: string): Promise<void> {
    const lease = (await this.options.legacyPending?.())?.[address]
    if (!lease) return
    const id = `legacy:${lease.seqno}:${lease.validUntil}`
    if (journal.get(id)) return
    await journal.save({
      id,
      intentHash: '',
      account: `mainnet:${address}`,
      phase: 'legacy-pending',
      seqno: lease.seqno,
      validUntil: lease.validUntil,
      baselineLt: '0',
      baselineHash: '',
      startedAt: 0,
      messages: [],
      estimatedFee: '0',
      closed: false,
    })
  }
  resolvePending(): Promise<void> {
    return this.transfers.resolvePending()
  }
  previewTransfer(intent: TransferIntent) {
    return this.transfers.previewTransfer(intent)
  }
  sendTransfer(intent: TransferIntent, authorize?: TransferAuthorization) {
    return this.transfers.sendTransfer(intent, authorize)
  }
  async estimateReserveKeyFee(): Promise<string> {
    this.assertUnlocked()
    const address = this.walletContract!.address
    const body = buildReserveKeyBody(address, Buffer.alloc(64), Buffer.alloc(64))
    const review = await this.previewTransfer({
      operationId: randomUUID(),
      messages: [
        { address: address.toRawString(), amount: RESERVE_KEY_AMOUNT, payload: body.toBoc().toString('base64') },
      ],
    })
    return review.estimatedFee
  }
  async publishReserveKeys(
    password: string | undefined,
    authorize: (review: {
      address: string
      amount: string
      estimatedFee: string
      mlHash: string
      slhHash: string
    }) => Promise<boolean>
  ): Promise<WalletTransaction> {
    this.assertSigningReady()
    const session = this.sessionRevision
    const address = this.walletContract!.address
    const pending = this.journal
      .list()
      .find((op) => op.context === RESERVE_KEY_CONTEXT && this.operationTransaction(op).status === 'pending')
    if (pending) return this.operationTransaction(pending)
    const vault = this.keyStorage
    const mnemonic = await vault.getMnemonic(await this.resolveVaultPassword(password))
    if (!mnemonic) throw new WalletEngineError('MNEMONIC_UNAVAILABLE', 'This wallet has no TON recovery phrase')
    let derived: Awaited<ReturnType<typeof deriveReserveKeyBinding>>
    try {
      this.assertWalletSession(session)
      derived = await deriveReserveKeyBinding(mnemonic.mnemonic, address)
    } finally {
      mnemonic.mnemonic.fill('')
    }
    this.assertWalletSession(session)
    const bridge = this.getBridge()
    if (!bridge) throw new WalletEngineError('BRIDGE_DISCONNECTED', 'Bridge not connected')
    const existing = await findReserveKeyPublication(bridge, address, derived.body, this.sessionAbort.signal)
    this.assertWalletSession(session)
    if (existing) {
      await this.history.reconcile([existing], () => this.sessionRevision === session)
      this.assertWalletSession(session)
      return existing
    }
    const operation = await this.transfers.publishReserveKeys(derived.body, (review) =>
      authorize({
        address: address.toString({ bounceable: false }),
        amount: RESERVE_KEY_AMOUNT,
        estimatedFee: review.estimatedFee,
        mlHash: derived.mlHash,
        slhHash: derived.slhHash,
      })
    )
    this.assertWalletSession(session)
    return this.operationTransaction(operation)
  }
  signForRelay(intent: TransferIntent, authorize?: TransferAuthorization) {
    return this.transfers.signForRelay(intent, authorize)
  }
  async retryOperation(id: string, authorize: TransferAuthorization): Promise<WalletTransaction> {
    const operation = await this.transfers.retryOperation(id, authorize)
    const transaction = this.operationTransaction(operation)
    await this.history.reconcile([transaction])
    return transaction
  }
  async sendJetton(
    input: {
      to: string
      amount: string
      comment?: string
      encrypted?: boolean
      operationId: string
      asset: Pick<NonNullable<WalletOperation['jetton']>, 'master' | 'decimals' | 'symbol'>
    },
    authorize: (
      review: import('./transactions').TransferReview,
      jetton: NonNullable<WalletOperation['jetton']>,
      domain?: string
    ) => Promise<boolean>
  ): Promise<WalletTransaction> {
    this.assertSigningReady()
    if (!/^\d{1,37}$/.test(input.amount) || BigInt(input.amount) <= 0n || BigInt(input.amount) >= 1n << 120n)
      throw new WalletEngineError('INVALID_AMOUNT', 'Invalid jetton amount')

    const session = this.sessionRevision
    const identity = this.getIdentitySnapshot()!
    const master = parseMainnetAddress(input.asset.master).toString()
    const encrypted = Boolean(input.encrypted && input.comment)
    const requestHash = intentFingerprint([
      'jetton',
      input.to,
      input.amount,
      input.comment ?? null,
      master,
      input.asset.decimals,
      ...(encrypted ? [true] : []),
    ])
    const prior = this.journal.get(input.operationId)
    if (prior) {
      if (prior.requestHash !== requestHash)
        throw new WalletEngineError('OPERATION_CONFLICT', 'Operation content changed')
      return this.jettonSendResult(prior)
    }

    const recipient = await this.resolveRecipient(input.to)
    this.assertWalletSession(session)
    this.assertWalletIdentity(identity)
    const destination = parseMainnetAddress(recipient.address).toString({ bounceable: false })
    const body = input.comment
      ? encrypted
        ? await this.prepareEncryptedComment(destination, input.comment, identity).catch(() => {
            throw new WalletEngineError('ENCRYPTED_COMMENT_UNAVAILABLE', 'Unable to encrypt the jetton comment')
          })
        : encodeCommentBody(input.comment)
      : undefined
    const [message] = await this.resolveTonConnectItems(
      [
        {
          type: 'jetton',
          master,
          destination,
          amount: input.amount,
          ...(body && { forwardPayload: body.toBoc().toString('base64') }),
        },
      ],
      identity.addressRaw,
      session
    )
    const jetton = { ...input.asset, master, amount: input.amount, recipient: destination }
    const operation = await this.transfers.sendTransfer(
      {
        operationId: input.operationId,
        requestHash,
        jetton,
        comment: input.comment,
        commentEncrypted: encrypted,
        messages: [{ ...message, bounce: true }],
      },
      (review) => authorize(review, jetton, recipient.domain),
      false
    )
    this.assertWalletSession(session)
    this.assertWalletIdentity(identity)
    return this.jettonSendResult(this.journal.get(operation.id) ?? operation)
  }

  private jettonSendResult(operation: WalletOperation): WalletTransaction {
    if (['ready', 'submitting', 'unknown', 'seqno-consumed'].includes(operation.phase))
      throw new WalletEngineError(
        'TRANSACTION_PENDING',
        'Transfer status is uncertain. Check its history before retrying.',
        true
      )
    return this.operationTransaction(operation)
  }

  async sendNative(
    input: { to: string; amount: string; comment?: string; encrypted?: boolean; operationId: string },
    authorize: (
      review: import('./transactions').TransferReview & { domain?: string; comment?: string; commentEncrypted: boolean }
    ) => Promise<{
      action: 'approve' | 'cancel' | 'set-memo' | 'set-encryption'
      comment?: string
      encrypted?: boolean
    }>
  ): Promise<WalletTransaction> {
    this.assertSigningReady()
    if (!/^\d+$/.test(input.amount) || BigInt(input.amount) <= 0n) throw new Error('Invalid transfer amount')
    const session = this.sessionRevision
    const identity = this.getIdentitySnapshot()!
    const requestHash = intentFingerprint([input.to, input.amount, input.comment ?? null, input.encrypted ?? false])
    const prior = this.journal.get(input.operationId)
    if (prior) {
      if (prior.requestHash !== requestHash) throw new Error('Operation content changed')
      if (['ready', 'submitting', 'unknown', 'seqno-consumed'].includes(prior.phase))
        throw new WalletEngineError(
          'TRANSACTION_PENDING',
          'Transfer status is uncertain. Check its history before retrying.',
          true
        )
      return this.operationTransaction(prior)
    }
    let preparationStarted = performance.now()
    let sendingStarted: number | undefined
    const recipient = await this.resolveRecipient(input.to)
    this.assertWalletIdentity(identity)
    if (session !== this.sessionRevision) throw new Error('Wallet session changed')
    this.logTransferTiming('preparation-recipient', Math.round(performance.now() - preparationStarted))
    let comment = input.comment
    let encrypted = Boolean(input.encrypted && comment)
    for (;;) {
      let changed: Awaited<ReturnType<typeof authorize>> | null = null
      const commentStarted = performance.now()
      const body =
        encrypted && comment ? await this.prepareEncryptedComment(recipient.address, comment, identity) : undefined
      if (session !== this.sessionRevision) throw new Error('Wallet session changed')
      if (body) this.logTransferTiming('preparation-encrypted-comment', Math.round(performance.now() - commentStarted))
      const message = createTonTransferMessage(recipient.address, input.amount, comment, body).message
      try {
        const operation = await this.transfers.sendTransfer(
          {
            operationId: input.operationId,
            requestHash,
            comment,
            commentEncrypted: encrypted,
            messages: [
              {
                address: recipient.address,
                amount: input.amount,
                payload: message.body?.toBoc().toString('base64'),
                bounce: message.info.type === 'internal' && message.info.bounce,
              },
            ],
          },
          async (review) => {
            this.logTransferTiming('preparation', Math.round(performance.now() - preparationStarted))
            const decision = await authorize({
              ...review,
              domain: recipient.domain,
              comment,
              commentEncrypted: encrypted,
            })
            preparationStarted = performance.now()
            if (decision.action === 'approve') sendingStarted = preparationStarted
            if (decision.action === 'set-memo' || decision.action === 'set-encryption') {
              changed = decision
              throw new Error('REVIEW_EDIT')
            }
            return decision.action === 'approve'
          },
          false
        )
        this.assertWalletSession(session)
        this.assertWalletIdentity(identity)
        const current = this.journal.get(operation.id) ?? operation
        if (['ready', 'submitting', 'unknown', 'seqno-consumed'].includes(current.phase))
          throw new WalletEngineError(
            'TRANSACTION_PENDING',
            'Transfer status is uncertain. Check its history before retrying.',
            true
          )
        const tx = this.operationTransaction(current)
        if (sendingStarted !== undefined)
          this.logTransferTiming('send-total', Math.round(performance.now() - sendingStarted))
        return tx
      } catch (error) {
        if (!changed) throw error
        this.assertWalletIdentity(identity)
        if (session !== this.sessionRevision) throw new Error('Wallet session changed')
        const decision = changed as { action: string; comment?: string; encrypted?: boolean }
        if (decision.action === 'set-memo') {
          comment = decision.comment
          if (!comment) encrypted = false
        } else encrypted = Boolean(decision.encrypted && comment)
      }
    }
  }
  // Temporary latency diagnostics, using the application's existing request context.
  private logTransferTiming(phase: string, durationMs: number, source?: 'receipt' | 'fallback'): void {
    try {
      this.log.event('info', 'wallet.transfer.timing', 'Wallet transfer timing', {
        phase,
        durationMs,
        ...(source ? { source } : {}),
      })
    } catch {
      /* diagnostics only */
    }
  }
  private operationTransaction(op: WalletOperation): WalletTransaction {
    return {
      id: op.id,
      type: op.context === 'x402' ? 'x402' : 'send',
      amount: op.messages[0]?.amount ?? '0',
      address: op.jetton?.recipient ?? op.messages[0]?.address ?? '',
      ...(op.jetton && {
        jetton: {
          master: op.jetton.master,
          sender: op.account.slice('mainnet:'.length),
          amount: op.jetton.amount,
          decimals: op.jetton.decimals,
          symbol: op.jetton.symbol,
        },
      }),
      timestamp: op.startedAt,
      status:
        op.phase === 'included'
          ? op.execution === 'succeeded'
            ? 'confirmed'
            : op.execution === 'failed'
              ? 'failed'
              : 'pending'
          : op.phase === 'expired'
            ? 'failed'
            : 'pending',
      hash: op.transactionHash,
      lt: op.transactionLt,
      comment: op.comment,
      commentEncrypted: op.commentEncrypted,
      ...(op.context === 'dns-bid' &&
        auctionHistoryFields('send', op.messages[0]?.address, op.messages[0]?.payload, true)),
      ...(op.context === 'nft-dns' &&
        readNftTransfer('send', op.account.slice('mainnet:'.length), op.messages[0]?.address, op.messages[0]?.payload)),
      operationId: op.id,
      operationState: op.phase,
      execution: op.execution,
      ...(op.context === RESERVE_KEY_CONTEXT &&
        op.messages[0]?.payload && {
          reserveKeyRegistration: true,
          reserveKeyHashes: reserveKeyHashes(Cell.fromBase64(op.messages[0].payload)),
        }),
    }
  }
  async waitForOperation(id: string, timeoutMs = 120_000): Promise<WalletOperation | undefined> {
    const identity = this.getIdentitySnapshot()
    const journal = this.journal
    const isCurrent = () => this.getIdentitySnapshot()?.revision === identity?.revision
    await this.resolvePending()
    if (!isCurrent()) return
    const current = journal.get(id)
    if (!current || current.closed) return current
    return new Promise((resolve) => {
      const finish = () => {
        clearTimeout(timer)
        this.off('operation-changed', onChange)
        this.off('state-changed', onState)
        resolve(isCurrent() ? journal.get(id) : undefined)
      }
      const onChange = (operation: WalletOperation) => {
        if (operation.id === id && operation.closed) finish()
      }
      const onState = () => {
        if (!isCurrent() || !journal.isOpen() || this.closed) finish()
      }
      const timer = setTimeout(finish, timeoutMs)
      timer.unref?.()
      this.on('operation-changed', onChange)
      this.on('state-changed', onState)
      const latest = journal.get(id)
      if (!isCurrent() || latest?.closed || !journal.isOpen()) finish()
    })
  }
  getOperation(id: string) {
    return this.journal.get(id)
  }
  async getHistory(limit = WALLET_HISTORY_DEFAULT_LIMIT): Promise<WalletTransaction[]> {
    const accountHistory = this.history
    const identity = this.getIdentitySnapshot()
    const generation = ++this.historyGeneration
    const isCurrent = () =>
      !this.closed &&
      generation === this.historyGeneration &&
      JSON.stringify(this.getIdentitySnapshot()) === JSON.stringify(identity)
    const reconcile = async (history: WalletTransaction[]) => {
      const settled = new Map(
        accountHistory
          .snapshot()
          .filter((tx) => tx.type === 'send' && tx.jetton?.settlement)
          .map((tx) => [tx.hash, tx.jetton!.settlement!])
      )
      const operations = this.journal
        .list()
        .filter((operation) => operation.messages.length)
        .map((operation) => {
          const tx = this.operationTransaction(operation)
          const settlement = settled.get(tx.hash)
          return settlement && tx.jetton ? { ...tx, status: settlement, jetton: { ...tx.jetton, settlement } } : tx
        })
      const jettons = operations.filter((tx) => tx.jetton && tx.hash && !tx.jetton.settlement && tx.status !== 'failed')
      const indexed = await this.enrichHistory(identity?.addressRaw ?? '', jettons, false)
      const byId = new Map(indexed.map((tx) => [tx.id, tx]))
      return accountHistory.reconcile([...history, ...operations.map((tx) => byId.get(tx.id) ?? tx)], isCurrent)
    }
    try {
      if (!this.historyVisible) {
        await accountHistory.clear()
        if (!isCurrent()) throw new WalletEngineError('SUPERSEDED', 'Wallet history request was superseded')
        this.historyVisible = true
      }
      if (this.journal.isOpen()) await this.resolvePending().catch(() => undefined)
      const history = await this.fetchOnChainHistory(limit)
      if (!isCurrent()) throw new WalletEngineError('SUPERSEDED', 'Wallet history request was superseded')
      return await reconcile(history)
    } catch (error) {
      if (!isCurrent()) throw new WalletEngineError('SUPERSEDED', 'Wallet history request was superseded')
      if (!this.historyVisible) throw error
      if (this.options.fallbackHistory && this.walletContract) {
        try {
          const history = await this.options.fallbackHistory(this.walletContract.address.toString(), limit)
          if (!isCurrent()) throw new WalletEngineError('SUPERSEDED', 'Wallet history request was superseded')
          const enriched = await this.enrichHistory(identity?.addressRaw ?? '', history, true)
          if (enriched.length) return await reconcile(enriched)
        } catch {
          /* preserve the validated local cache */
        }
      }
      const cached = await accountHistory.getAll()
      if (!isCurrent()) throw new WalletEngineError('SUPERSEDED', 'Wallet history request was superseded')
      if (cached.length) return cached
      throw error
    }
  }
  async clearHistory(): Promise<void> {
    this.historyGeneration++
    await this.history.clear()
  }
  private async resetVisibleHistory(): Promise<void> {
    this.historyVisible = false
    this.historyGeneration++
    try {
      await this.history.clear()
      this.historyVisible = true
    } catch {
      this.log.warn('Wallet history is unavailable for the current account')
    }
  }
  async decryptComment(request: DecryptCommentRequest): Promise<string> {
    this.assertUnlocked()
    const session = this.sessionRevision
    const identity = this.getIdentitySnapshot()!
    try {
      validateEncryptedCommentBody(request.body)
      const comment = await this.withUnlockedKey((secret) => decryptEncryptedComment(request, secret))
      this.assertUnlocked()
      this.assertWalletIdentity(identity)
      if (session !== this.sessionRevision) throw new Error('Wallet session changed')
      return comment
    } catch {
      throw new WalletEngineError(
        'ENCRYPTED_COMMENT_UNAVAILABLE',
        'Unable to decrypt this comment in the current wallet session'
      )
    }
  }
  async prepareEncryptedComment(to: string, comment: string, identity: WalletIdentitySnapshot): Promise<Cell> {
    this.assertWalletIdentity(identity)
    const session = this.sessionRevision
    const result = await this.getBridge()!.runMethod(
      Address.parse(to).toString({ bounceable: false }),
      'get_public_key'
    )
    this.assertWalletIdentity(identity)
    if (session !== this.sessionRevision) throw new Error('Wallet session changed')
    return this.signWithKeyUnlocked((secretKey) =>
      createEncryptedCommentBody({
        senderAddress: this.walletContract!.address,
        senderSecretKey: secretKey,
        recipientPublicKey: parseRecipientPublicKey(result),
        comment,
      })
    )
  }
  async preflightTransfer(
    to: string,
    amount: string,
    comment: string | undefined,
    identity: WalletIdentitySnapshot,
    body?: Cell
  ) {
    this.assertWalletIdentity(identity)
    const message = createTonTransferMessage(to, amount, comment, body).message
    const preview = await this.previewTransfer({
      operationId: randomUUID(),
      messages: [
        {
          address: to,
          amount,
          payload: message.body?.toBoc().toString('base64'),
          bounce: message.info.type === 'internal' && message.info.bounce,
        },
      ],
    })
    return { estimatedFee: preview.estimatedFee, walletBalance: preview.walletBalance, destinationStatus: 'active' }
  }
  async send(
    to: string,
    amount: string,
    comment?: string,
    identity?: WalletIdentitySnapshot,
    body?: Cell,
    encrypted = false,
    operationId: string = randomUUID()
  ): Promise<WalletTransaction> {
    if (identity) this.assertWalletIdentity(identity)
    const message = createTonTransferMessage(to, amount, comment, body).message
    const op = await this.sendTransfer(
      {
        operationId,
        comment,
        commentEncrypted: encrypted || undefined,
        messages: [
          {
            address: to,
            amount,
            payload: message.body?.toBoc().toString('base64'),
            bounce: message.info.type === 'internal' && message.info.bounce,
          },
        ],
      },
      async () => true
    )
    return this.operationTransaction(op)
  }

  private getBridge(): WalletBridgePort | null {
    return this.closed ? null : this.bridgeProvider.getBridge()
  }
}
