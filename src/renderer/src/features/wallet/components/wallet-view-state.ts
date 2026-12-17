import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useWalletStore } from '../store'
import type { WalletNft } from '@shared/ipc-contract/wallet'
import type { NftSelection } from './WalletAssetList'
import type { WalletTransaction } from '@shared/types'

export type SwapAssetSide = 'pay' | 'receive'

export type WalletContentView =
  | { kind: 'overview' }
  | { kind: 'send' }
  | { kind: 'swap'; picker?: SwapAssetSide; settingsOpen?: boolean }
  | { kind: 'receive' }
  | { kind: 'transaction'; transactionId: string }

function useWalletNftDetail(scope: string) {
  const [selection, setSelection] = useState<{ nft: WalletNft; scope: string } | null>(null)
  const sourceCard = useRef<HTMLButtonElement>(null)
  const selectedNft = selection?.scope === scope ? selection.nft : null

  useLayoutEffect(() => {
    if (selectedNft || !sourceCard.current) return
    sourceCard.current.focus({ preventScroll: true })
    sourceCard.current = null
  }, [selectedNft])

  const openNft: NftSelection = (nft, card) => {
    sourceCard.current = card
    setSelection({ nft, scope })
  }
  return { selectedNft, openNft, closeNft: () => setSelection(null) }
}

export function useWalletContentView() {
  const wallet = useWalletStore(
    useShallow((s) => ({
      isCreated: s.isCreated,
      address: s.address,
      balance: s.balance,
      transactions: s.transactions,
      isLoading: s.isLoading,
      isSending: s.isSending,
      error: s.error,
      systemStorageBlocked: s.systemStorageBlocked,
      isLocked: s.isLocked,
      sessionRevision: s.sessionRevision,
      needsPasswordSetup: s.needsPasswordSetup,
      passwordProtected: s.passwordProtected,
      backupVerified: s.backupVerified,
      init: s.init,
      send: s.send,
      loadHistory: s.loadHistory,
      refreshBalance: s.refreshBalance,
      unlock: s.unlock,
      setupPassword: s.setupPassword,
    }))
  )
  const { init, loadHistory, refreshBalance, transactions } = wallet
  const available = wallet.isCreated && !wallet.isLocked && !wallet.needsPasswordSetup && wallet.backupVerified
  const scope = `${wallet.address}:${wallet.sessionRevision}`
  const nft = useWalletNftDetail(scope)
  const [assetRefresh, setAssetRefresh] = useState(0)

  useEffect(() => {
    void init()
    void loadHistory()
  }, [init, loadHistory])

  const refresh = useCallback(() => {
    setAssetRefresh((value) => value + 1)
    void refreshBalance()
    void loadHistory()
  }, [refreshBalance, loadHistory])

  const [view, setView] = useState<WalletContentView>({ kind: 'overview' })
  const transactionId = view.kind === 'transaction' ? view.transactionId : null
  const selectedTransaction = transactionId
    ? (transactions.find((transaction) => transaction.id === transactionId) ?? null)
    : null

  const showOverview = useCallback(() => setView({ kind: 'overview' }), [])
  const showSend = useCallback(() => setView({ kind: 'send' }), [])
  const showSwap = useCallback(() => setView({ kind: 'swap' }), [])
  const showSwapPicker = useCallback((picker?: SwapAssetSide) => {
    setView((current) => (current.kind === 'swap' ? { ...current, picker } : current))
  }, [])
  const showSwapSettings = useCallback((settingsOpen: boolean) => {
    setView((current) => (current.kind === 'swap' ? { ...current, settingsOpen } : current))
  }, [])
  const toggleReceive = useCallback(() => {
    setView((current) => ({ kind: current.kind === 'receive' ? 'overview' : 'receive' }))
  }, [])
  const showTransaction = useCallback(
    (transaction: WalletTransaction) => setView({ kind: 'transaction', transactionId: transaction.id }),
    []
  )

  useEffect(() => {
    const transactionMissing = Boolean(transactionId && !selectedTransaction)
    if ((!available || transactionMissing) && view.kind !== 'overview') showOverview()
  }, [available, selectedTransaction, showOverview, transactionId, view.kind])

  const swapPicker = view.kind === 'swap' ? view.picker : undefined
  const swapSettingsOpen = view.kind === 'swap' && Boolean(view.settingsOpen)
  const goBack = () => {
    if (swapPicker) showSwapPicker()
    else if (swapSettingsOpen) showSwapSettings(false)
    else showOverview()
  }

  return {
    wallet,
    scope,
    view,
    refresh,
    goBack,
    selectedTransaction,
    nft,
    balancePanel: {
      address: wallet.address,
      balance: wallet.balance,
      receiving: view.kind === 'receive',
      onSend: showSend,
      onSwap: showSwap,
      onReceive: toggleReceive,
    },
    overviewTabs: {
      transactions,
      onSelect: showTransaction,
      onSelectNft: nft.openNft,
      assetRefresh,
    },
    swapPicker,
    swapSettingsOpen,
    showSwapPicker,
    showSwapSettings,
  }
}
