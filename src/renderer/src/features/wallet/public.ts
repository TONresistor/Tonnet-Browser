export { withWalletActivity } from './activity'
export { useWalletPageOpen } from './useWalletPageOpen'

import { useWalletStore } from './store'

export { discardCreatedWalletBackup, stageCreatedWalletBackup } from './store'
export const getWalletSessionRevision = () => useWalletStore.getState().sessionRevision
export const useWalletManagement = () => useWalletStore()
