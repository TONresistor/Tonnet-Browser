import type { WalletJetton, WalletNft, WalletSendJetton } from '@shared/ipc-contract/wallet'
/**
 * Wallet store.
 * Non-persisted runtime wallet state — synced from main via IPC.
 */

import { errorMessage } from '@shared/errors'
import { create } from 'zustand'
import type { WalletTransaction, WalletSnapshot, PaymentNotificationData, NotificationStyle } from '@shared/types'
import { WALLET_TX_DISPLAY_CAP } from '@shared/constants'
import { walletClient } from '@/features/wallet/client'
import i18n from '@/i18n'
import type { WalletAccountCandidate, WalletProfiles } from '@shared/ipc-contract/wallet'

export interface AssetSnapshot {
  items: Array<WalletJetton | WalletNft>
  nextOffset: number | null
  pageCount: number
  updatedAt: number
  won?: WalletNft[]
  wonAt?: number
}

function newAssetCache(revision = 0) {
  return { revision, pages: new Map<'jettons' | 'nfts', AssetSnapshot>() }
}

interface WalletStore {
  assetCache: ReturnType<typeof newAssetCache>
  accounts: WalletProfiles
  selectAccount: (id: string) => Promise<void>
  renameAccount: (id: string, name: string) => Promise<void>
  snapshotRevision: number
  sessionRevision: number
  isCreated: boolean
  address: string
  addressRaw: string
  publicKey: string
  balance: string
  transactions: WalletTransaction[]
  isLoading: boolean
  initialized: boolean
  isSending: boolean
  error: string | null
  decryptFailed: boolean
  systemStorageBlocked: boolean
  weakEncryption: boolean
  isLocked: boolean
  needsPasswordSetup: boolean
  passwordProtected: boolean
  backupVerified: boolean
  notificationStyle: NotificationStyle
  pending402Notification: PaymentNotificationData | null
  setPending402Notification: (data: PaymentNotificationData | null) => void
  approvePending402: () => Promise<void>
  rejectPending402: () => Promise<void>
  init: () => Promise<void>
  create: (options: { password?: string; additional?: true }) => Promise<CreatedWalletBackup>
  discoverAccounts: (mnemonic: string[]) => Promise<WalletAccountCandidate[]>
  importWallet: (
    mnemonic: string[],
    password: string,
    walletVersion: WalletAccountCandidate['version'],
    additional?: true | string
  ) => Promise<void>
  exportMnemonic: (password?: string, id?: string) => Promise<string[]>
  unlock: (password: string, previousPassword?: string) => Promise<void>
  lock: () => Promise<void>
  setupPassword: (password: string) => Promise<void>
  createBackupChallenge: (password?: string, creationId?: string) => Promise<{ challengeId: string; indexes: number[] }>
  markBackupVerified: (
    challengeId: string,
    password: string | undefined,
    answers: string[],
    creationId?: string
  ) => Promise<void>
  changePassword: (currentPassword: string, nextPassword: string) => Promise<void>
  refreshBalance: () => Promise<void>
  send: (
    to: string,
    amount: string,
    comment?: string,
    encryptedComment?: boolean,
    jetton?: WalletSendJetton
  ) => Promise<void>
  loadHistory: (limit?: number) => Promise<void>
  clearHistory: () => Promise<void>
  deleteWallet: (password: string, id?: string) => Promise<void>
  setError: (error: string | null) => void
}

interface CreatedWalletBackup {
  creationId: string
  sessionRevision: number
  mnemonic: string[]
}

// Keep the creation result only until the Wallet page takes it. It never enters
// Zustand state, navigation parameters or browser storage.
let pendingBackup: (CreatedWalletBackup & { password: string; timer: ReturnType<typeof setTimeout> }) | null = null

export function discardCreatedWalletBackup(): void {
  if (!pendingBackup) return
  const { creationId, mnemonic, timer } = pendingBackup
  pendingBackup = null
  clearTimeout(timer)
  mnemonic.fill('')
  void walletClient.cancelCreation(creationId).catch(() => undefined)
}

export function stageCreatedWalletBackup(backup: CreatedWalletBackup, password: string): void {
  discardCreatedWalletBackup()
  if (backup.sessionRevision !== useWalletStore.getState().sessionRevision) {
    backup.mnemonic.fill('')
    void walletClient.cancelCreation(backup.creationId).catch(() => undefined)
    throw new Error(i18n.t('wallet:accounts.changed'))
  }
  pendingBackup = { ...backup, password, timer: setTimeout(discardCreatedWalletBackup, 30_000) }
}

export function takeCreatedWalletBackup(): (CreatedWalletBackup & { password: string }) | null {
  if (!pendingBackup) return null
  if (pendingBackup.sessionRevision !== useWalletStore.getState().sessionRevision) {
    discardCreatedWalletBackup()
    return null
  }
  const { timer, ...backup } = pendingBackup
  clearTimeout(timer)
  pendingBackup = null
  return backup
}

const PENDING_SEND_KEY = 'wallet-pending-send'
function pendingSend(key: string): { id: string; intent: string } | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null')
    return typeof saved?.id === 'string' && typeof saved.intent === 'string' ? saved : null
  } catch {
    return null
  }
}
function forgetPendingSend(key: string, id: string): void {
  try {
    if (pendingSend(key)?.id === id) sessionStorage.removeItem(key)
  } catch {
    /* The engine also protects unresolved sends when browser storage is unavailable. */
  }
}
function pendingSendKey(accounts?: WalletProfiles): string {
  const id = accounts?.activeId
  return id && id !== 'legacy' ? `${PENDING_SEND_KEY}:${id}` : PENDING_SEND_KEY
}
function confirmedSend(transactions: readonly WalletTransaction[], id: string): boolean {
  return transactions.some(
    (transaction) =>
      (transaction.operationId === id || transaction.id === id) &&
      (transaction.status === 'confirmed' || transaction.jetton?.settlement === 'failed')
  )
}

export const useWalletStore = create<WalletStore>((set, get) => {
  const applySnapshot = (snapshot: WalletSnapshot): void => {
    let accepted = false
    set((current) => {
      if (snapshot.revision <= current.snapshotRevision) return current
      accepted = true
      if (pendingBackup && snapshot.sessionRevision !== pendingBackup.sessionRevision) {
        discardCreatedWalletBackup()
      }
      const accountChanged =
        snapshot.addressRaw !== current.addressRaw ||
        (snapshot.accounts !== undefined && snapshot.accounts.activeId !== current.accounts.activeId)
      return {
        accounts: snapshot.accounts ?? current.accounts,
        ...((accountChanged ||
          snapshot.isLocked ||
          !snapshot.isCreated ||
          snapshot.sessionRevision !== current.sessionRevision) && {
          assetCache: newAssetCache(current.assetCache.revision + 1),
        }),
        ...(accountChanged && { pending402Notification: null, error: null }),
        ...(snapshot.sessionRevision !== current.sessionRevision && { isSending: false }),
        snapshotRevision: snapshot.revision,
        sessionRevision: snapshot.sessionRevision,
        isCreated: snapshot.isCreated,
        address: snapshot.address,
        addressRaw: snapshot.addressRaw,
        publicKey: snapshot.publicKey,
        balance: snapshot.balance,
        transactions: snapshot.transactions.slice(0, WALLET_TX_DISPLAY_CAP),
        decryptFailed: snapshot.decryptFailed ?? false,
        systemStorageBlocked: snapshot.systemStorageBlocked ?? false,
        weakEncryption: snapshot.weakEncryption ?? false,
        isLocked: snapshot.isLocked ?? false,
        needsPasswordSetup: snapshot.needsPasswordSetup ?? false,
        passwordProtected: snapshot.passwordProtected ?? false,
        backupVerified: snapshot.backupVerified ?? false,
      }
    })
    const key = pendingSendKey(snapshot.accounts)
    const saved = accepted ? pendingSend(key) : null
    if (saved && confirmedSend(snapshot.transactions, saved.id)) forgetPendingSend(key, saved.id)
  }
  const refreshSnapshot = async (): Promise<void> => applySnapshot(await walletClient.getSnapshot())
  const unsubscribe = walletClient.onSnapshotChanged(applySnapshot)
  if (import.meta.hot) import.meta.hot.dispose(unsubscribe)

  return {
    assetCache: newAssetCache(),
    accounts: { activeId: null, profiles: [] },
    selectAccount: async (id) => {
      await walletClient.selectAccount(id)
      await refreshSnapshot()
    },
    renameAccount: async (id, name) => {
      await walletClient.renameAccount(id, name)
      await refreshSnapshot()
    },
    snapshotRevision: -1,
    sessionRevision: 0,
    isCreated: false,
    address: '',
    addressRaw: '',
    publicKey: '',
    balance: '0',
    transactions: [],
    isLoading: false,
    initialized: false,
    isSending: false,
    error: null,
    decryptFailed: false,
    systemStorageBlocked: false,
    weakEncryption: false,
    isLocked: false,
    needsPasswordSetup: false,
    passwordProtected: false,
    backupVerified: false,
    notificationStyle: 'popup',
    pending402Notification: null,

    setPending402Notification: (data) => set({ pending402Notification: data }),

    approvePending402: async () => {
      const data = get().pending402Notification
      if (!data) return
      set({ pending402Notification: null })
      try {
        await walletClient.approvePayment(data.id)
      } catch {
        // main rolls back on timeout
      }
    },

    rejectPending402: async () => {
      const data = get().pending402Notification
      if (!data) return
      set({ pending402Notification: null })
      try {
        await walletClient.rejectPayment(data.id)
      } catch {
        // idempotent on main
      }
    },

    setError: (error) => set({ error }),

    init: async () => {
      if (get().initialized || get().isLoading) return
      set({ isLoading: true, error: null })
      try {
        await refreshSnapshot()
        const walletSettings = await walletClient.getSettings()
        if (walletSettings?.notificationStyle) {
          set({ notificationStyle: walletSettings.notificationStyle })
        }
        set({ initialized: true })
      } catch (err) {
        set({ error: errorMessage(err) })
      } finally {
        set({ isLoading: false })
      }
    },

    create: async (options: { password?: string; additional?: true }) => {
      set({ isLoading: true, error: null })
      let backup: CreatedWalletBackup | undefined
      try {
        backup = await walletClient.create(options)
        await refreshSnapshot()
        if (backup.sessionRevision !== get().sessionRevision) throw new Error(i18n.t('wallet:accounts.changed'))
        return backup
      } catch (err) {
        if (backup) {
          backup.mnemonic.fill('')
          void walletClient.cancelCreation(backup.creationId).catch(() => undefined)
        }
        set({ error: errorMessage(err) })
        throw err
      } finally {
        set({ isLoading: false })
      }
    },

    discoverAccounts: (mnemonic: string[]) => walletClient.discoverAccounts(mnemonic),

    importWallet: async (
      mnemonic: string[],
      password: string,
      walletVersion: WalletAccountCandidate['version'],
      additional?: true | string
    ) => {
      set({ isLoading: true, error: null })
      try {
        if (additional) await walletClient.importWallet(mnemonic, password, walletVersion, additional)
        else await walletClient.importWallet(mnemonic, password, walletVersion)
        await refreshSnapshot()
      } catch (err) {
        set({ error: errorMessage(err) })
        throw err
      } finally {
        set({ isLoading: false })
      }
    },

    exportMnemonic: async (password?: string, id?: string) => {
      const result = await (id ? walletClient.exportMnemonic(password, id) : walletClient.exportMnemonic(password))
      return result.mnemonic
    },

    unlock: async (password: string, previousPassword?: string) => {
      if (previousPassword) await walletClient.unlock(password, previousPassword)
      else await walletClient.unlock(password)
      await refreshSnapshot()
      set({ error: null })
    },

    lock: async () => {
      await walletClient.lock()
      await refreshSnapshot()
    },

    setupPassword: async (password: string) => {
      await walletClient.setupPassword(password)
      await refreshSnapshot()
    },

    createBackupChallenge: (password?: string, creationId?: string) =>
      creationId
        ? walletClient.createBackupChallenge(password, creationId)
        : walletClient.createBackupChallenge(password),

    markBackupVerified: async (
      challengeId: string,
      password: string | undefined,
      answers: string[],
      creationId?: string
    ) => {
      if (creationId) await walletClient.markBackupVerified(challengeId, password, answers, creationId)
      else await walletClient.markBackupVerified(challengeId, password, answers)
      await refreshSnapshot()
    },

    changePassword: async (currentPassword: string, nextPassword: string) => {
      await walletClient.changePassword(currentPassword, nextPassword)
      await refreshSnapshot()
      set({ error: null })
    },

    refreshBalance: async () => {
      try {
        await walletClient.getBalance()
        await refreshSnapshot()
      } catch (err) {
        set({ error: errorMessage(err) })
      }
    },

    send: async (
      to: string,
      amount: string,
      comment?: string,
      encryptedComment?: boolean,
      jetton?: WalletSendJetton
    ) => {
      const { sessionRevision, accounts } = get()
      const key = pendingSendKey(accounts)
      const saved = pendingSend(key)
      const completedAtEntry = saved ? confirmedSend(get().transactions, saved.id) : false
      const intent = Array.from(
        new Uint8Array(
          await crypto.subtle.digest(
            'SHA-256',
            new TextEncoder().encode(
              JSON.stringify([
                to,
                amount,
                comment,
                encryptedComment,
                ...(jetton ? [jetton.master, jetton.decimals] : []),
              ])
            )
          )
        ),
        (byte) => byte.toString(16).padStart(2, '0')
      ).join('')
      if (get().sessionRevision !== sessionRevision) throw new Error(i18n.t('wallet:accounts.changed'))
      let operationId: string = crypto.randomUUID()
      try {
        if (saved?.intent === intent && !completedAtEntry) operationId = saved.id
        sessionStorage.setItem(key, JSON.stringify({ intent, id: operationId }))
      } catch {
        /* the engine also guards unresolved operations */
      }
      set({ isSending: true, error: null })
      try {
        const transaction = accounts.activeId
          ? await walletClient.send(to, amount, comment, encryptedComment, operationId, jetton, sessionRevision)
          : jetton
            ? await walletClient.send(to, amount, comment, encryptedComment, operationId, jetton)
            : await walletClient.send(to, amount, comment, encryptedComment, operationId)
        if (transaction.status !== 'pending') forgetPendingSend(key, operationId)
        void refreshSnapshot().catch(() => undefined)
        if (transaction.status === 'failed')
          throw new Error(
            i18n.t(transaction.operationState === 'expired' ? 'wallet:send.transferExpired' : 'wallet:send.error')
          )
      } catch (err) {
        if (get().sessionRevision === sessionRevision) set({ error: errorMessage(err) })
        throw err
      } finally {
        if (get().sessionRevision === sessionRevision) set({ isSending: false })
      }
    },

    loadHistory: async (limit?: number) => {
      try {
        await walletClient.getHistory(limit)
        await refreshSnapshot()
      } catch (err) {
        set({ error: errorMessage(err) })
      }
    },

    deleteWallet: async (password: string, id?: string) => {
      try {
        if (id) await walletClient.deleteWallet(password, id)
        else await walletClient.deleteWallet(password)
        await refreshSnapshot()
        set({ error: null })
      } catch (err) {
        set({ error: errorMessage(err) })
        throw err
      }
    },

    clearHistory: async () => {
      try {
        await walletClient.clearHistory()
        await refreshSnapshot()
      } catch (err) {
        set({ error: errorMessage(err) })
      }
    },
  }
})

// Refresh notificationStyle when wallet settings change
if (walletClient.isAvailable()) {
  const unsubSettings = walletClient.onSettingsChanged((data) => {
    if (data.category === 'wallet' || data.reset) {
      if (
        data.reset ||
        !data.values ||
        ['indexerEnabled', 'indexerEndpoint', 'indexerApiKey'].some((key) => Object.hasOwn(data.values!, key))
      ) {
        useWalletStore.setState((state) => ({ assetCache: newAssetCache(state.assetCache.revision + 1) }))
      }
      walletClient.getSettings().then((ws) => {
        useWalletStore.setState({ notificationStyle: ws?.notificationStyle ?? 'popup' })
      })
    }
  })
  const hot = import.meta.hot
  if (hot) hot.dispose(() => unsubSettings())
}
