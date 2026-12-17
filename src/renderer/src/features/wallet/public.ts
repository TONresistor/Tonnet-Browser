import { useShallow } from 'zustand/react/shallow'
import type { PaymentNotificationData } from '@shared/types'
import { useWalletStore } from './store'
import { walletClient } from './client'

export { withWalletActivity } from './activity'
export { useWalletPageOpen } from './useWalletPageOpen'
export { discardCreatedWalletBackup, stageCreatedWalletBackup } from './store'

export const initializeWallet = () => useWalletStore.getState().init()
export const getWalletSessionRevision = () => useWalletStore.getState().sessionRevision
export const useWalletCreated = () => useWalletStore((state) => state.isCreated)
export const useWalletAddress = () => useWalletStore((state) => state.address)
export const useWalletBalance = () => useWalletStore((state) => state.balance)
export const sendWalletTip = (address: string, amount: string) => walletClient.send(address, amount)

export const useWalletManagement = () =>
  useWalletStore(
    useShallow((s) => ({
      isCreated: s.isCreated,
      accounts: s.accounts,
      create: s.create,
      renameAccount: s.renameAccount,
      selectAccount: s.selectAccount,
      passwordProtected: s.passwordProtected,
      systemStorageBlocked: s.systemStorageBlocked,
      discoverAccounts: s.discoverAccounts,
      importWallet: s.importWallet,
      exportMnemonic: s.exportMnemonic,
      deleteWallet: s.deleteWallet,
      sessionRevision: s.sessionRevision,
      isLoading: s.isLoading,
      changePassword: s.changePassword,
      setupPassword: s.setupPassword,
    }))
  )

export const usePaymentNotification = () =>
  useWalletStore(
    useShallow((s) => ({
      pending402Notification: s.pending402Notification,
      notificationStyle: s.notificationStyle,
      approvePending402: s.approvePending402,
      rejectPending402: s.rejectPending402,
    }))
  )

export function answerPaymentRequest(approved: boolean) {
  const wallet = useWalletStore.getState()
  return approved ? wallet.approvePending402() : wallet.rejectPending402()
}

export function subscribePaymentApprovals(show: (data: PaymentNotificationData) => void, hide: () => void) {
  const onRequest = walletClient.onPaymentRequested((data) => {
    if (data?.status !== 'pending') return
    const wallet = useWalletStore.getState()
    wallet.setPending402Notification(data)
    if (wallet.notificationStyle === 'popup') show(data)
  })
  const resolve = (data: PaymentNotificationData) => {
    const wallet = useWalletStore.getState()
    if (!data?.id || data.id !== wallet.pending402Notification?.id) return
    wallet.setPending402Notification(null)
    hide()
  }
  const onMade = walletClient.onPaymentMade(resolve)
  const onFailed = walletClient.onPaymentFailed(resolve)
  return () => {
    onRequest()
    onMade()
    onFailed()
  }
}
