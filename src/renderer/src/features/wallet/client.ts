import type { SwapRoutePreference } from '@shared/wallet-swap'
import type {
  WalletAssetPageQuery,
  WalletAccountCandidate,
  WalletArchiveReference,
  WalletSendJetton,
} from '@shared/ipc-contract/wallet'
import type { SettingsChangedEvent } from '@shared/ipc-events'
import type { PaymentNotificationData, WalletState, WalletTransaction, WalletSnapshot } from '@shared/types'
import type { WalletSettings } from '@shared/types'

/** Typed main-process boundary owned by the wallet feature. */
export const walletClient = {
  isAvailable: () => typeof window !== 'undefined' && Boolean(window.electron),
  getState: () => window.electron.wallet.getState(),
  getSnapshot: () => window.electron.wallet.getSnapshot(),
  listArchives: () => window.electron.wallet.listArchives(),
  restoreArchive: (archive: WalletArchiveReference, previousPassword: string | undefined, password: string) =>
    window.electron.wallet.restoreArchive(archive, previousPassword, password),
  deleteArchive: (archive: WalletArchiveReference) => window.electron.wallet.deleteArchive(archive),
  selectAccount: (id: string) => window.electron.wallet.selectAccount(id),
  renameAccount: (id: string, name: string) => window.electron.wallet.renameAccount(id, name),
  decryptComment: (request: { sender: string; body: string }) => window.electron.wallet.decryptComment(request),
  retrySystemStorage: () => window.electron.wallet.retrySystemStorage(),
  cancelCreation: (id: string) => window.electron.wallet.cancelCreation(id),
  create: (options: { password?: string; additional?: true }) => window.electron.wallet.create(options),
  discoverAccounts: (mnemonic: string[]) => window.electron.wallet.discoverAccounts(mnemonic),
  importWallet: (
    mnemonic: string[],
    password: string,
    walletVersion: WalletAccountCandidate['version'],
    additional?: true | string
  ) =>
    additional
      ? window.electron.wallet.importWallet(mnemonic, password, walletVersion, additional)
      : window.electron.wallet.importWallet(mnemonic, password, walletVersion),
  exportMnemonic: (password?: string, id?: string) => window.electron.wallet.exportMnemonic(password, id),
  estimateReserveKeyFee: () => window.electron.wallet.estimateReserveKeyFee(),
  publishReserveKeys: (password?: string) => window.electron.wallet.publishReserveKeys(password),
  deleteWallet: (password: string, id?: string) => window.electron.wallet.deleteWallet(password, id),
  unlock: (password: string, previousPassword?: string) =>
    previousPassword
      ? window.electron.wallet.unlock(password, previousPassword)
      : window.electron.wallet.unlock(password),
  lock: () => window.electron.wallet.lock(),
  setupPassword: (password: string) => window.electron.wallet.setupPassword(password),
  createBackupChallenge: (password?: string, creationId?: string) =>
    window.electron.wallet.createBackupChallenge(password, creationId),
  markBackupVerified: (challengeId: string, password: string | undefined, answers: string[], creationId?: string) =>
    window.electron.wallet.markBackupVerified(challengeId, password, answers, creationId),
  changePassword: (currentPassword: string, nextPassword: string) =>
    window.electron.wallet.changePassword(currentPassword, nextPassword),
  setPageOpen: (open: boolean) => window.electron.wallet.setPageOpen(open),
  setSensitiveDisplay: (active: boolean) => window.electron.wallet.setSensitiveDisplay(active),
  getBalance: () => window.electron.wallet.getBalance(),
  send: (
    to: string,
    amount: string,
    comment?: string,
    encryptedComment?: boolean,
    operationId?: string,
    jetton?: WalletSendJetton,
    expectedSession?: number
  ) =>
    expectedSession !== undefined
      ? window.electron.wallet.send(to, amount, comment, encryptedComment, operationId, jetton, expectedSession)
      : jetton
        ? window.electron.wallet.send(to, amount, comment, encryptedComment, operationId, jetton)
        : window.electron.wallet.send(to, amount, comment, encryptedComment, operationId),
  getSwapAssets: () => window.electron.wallet.getSwapAssets(),
  getSwapAssetLogo: (master: string) => window.electron.wallet.getSwapAssetLogo(master),
  getSwapJettonBalance: (master: string) => window.electron.wallet.getSwapJettonBalance(master),
  quoteSwap: (from: string, to: string, amount: string, slippageBps: number, routePreference: SwapRoutePreference) =>
    window.electron.wallet.quoteSwap(from, to, amount, slippageBps, routePreference),
  executeSwap: (id: string) => window.electron.wallet.executeSwap(id),
  retryOperation: (id: string) => window.electron.wallet.retryOperation(id),
  resolveRecipient: (recipient: string) => window.electron.wallet.resolveRecipient(recipient),
  getHistory: (limit?: number) => window.electron.wallet.getHistory(limit),
  getJettons: (query: WalletAssetPageQuery) => window.electron.wallet.getJettons(query),
  changeNftDns: (request: Parameters<typeof window.electron.wallet.changeNftDns>[0]) =>
    window.electron.wallet.changeNftDns(request),
  nftDns: (address: string) => window.electron.wallet.nftDns(address),
  getNfts: (query: WalletAssetPageQuery) => window.electron.wallet.getNfts(query),
  getWonDnsAuctions: (session: number) => window.electron.wallet.getNfts({ wonForSession: session }),
  getAssetThumbnail: (key: string) => window.electron.wallet.getAssetThumbnail(key),
  clearHistory: () => window.electron.wallet.clearHistory(),
  approvePayment: (paymentId: string) => window.electron.wallet.approvePayment(paymentId),
  rejectPayment: (paymentId: string) => window.electron.wallet.rejectPayment(paymentId),
  getSettings: () => window.electron.settings.get('wallet'),
  updateSettings: (values: Partial<WalletSettings>) => window.electron.settings.set('wallet', { ...values }),
  onBalanceUpdated: (listener: (balance: string) => void) => window.electron.on('wallet:balance-updated', listener),
  onNewTransaction: (listener: (transaction: WalletTransaction) => void) =>
    window.electron.on('wallet:new-transaction', listener),
  onStateChanged: (listener: (state: WalletState) => void) => window.electron.on('wallet:state-changed', listener),
  onSnapshotChanged: (listener: (snapshot: WalletSnapshot) => void) =>
    window.electron.on('wallet:snapshot-changed', listener),
  onSettingsChanged: (listener: (change: SettingsChangedEvent) => void) =>
    window.electron.on('settings:changed', listener),
  onPaymentRequested: (listener: (notification: PaymentNotificationData) => void) =>
    window.electron.on('wallet:payment-req', listener),
  onPaymentMade: (listener: (notification: PaymentNotificationData) => void) =>
    window.electron.on('wallet:payment-made', listener),
  onPaymentFailed: (listener: (notification: PaymentNotificationData) => void) =>
    window.electron.on('wallet:payment-failed', listener),
}
