/**
 * Compact wallet sidebar for the right panel.
 * Shows balance, address, quick actions, and recent transactions.
 */

import { useEffect, useRef, useState, useCallback } from 'react'
import { useShallow } from 'zustand/react/shallow'
import {
  X,
  ArrowUp,
  ArrowDown,
  RefreshCw,
  ExternalLink,
  Copy,
  Check,
  ArrowLeft,
  AlertTriangle,
  Eye,
  EyeOff,
} from 'lucide-react'
import { AppIcon } from '@/components/ui/AppIcon'
import { useWalletStore } from '@/features/wallet/store'
import { formatTonAmount } from '@/lib/ton-utils'
import type { WalletTransaction } from '@shared/types'
import { useOpenOrSwitchBrowserTab } from '@/features/browser/navigation'
import { WalletNftDetail, WalletOverviewTabs, useWalletNftDetail } from '@/features/wallet/components/TransactionList'
import { SendForm } from '@/features/wallet/components/SendForm'
import { SwapForm, SwapIcon, SwapSettingsButton } from './SwapForm'
import { WalletReceiveTransition } from '@/features/wallet/components/ReceivePanel'
import { TransactionDetailView } from '@/features/wallet/components/TransactionDetailView'
import { useWalletContentView } from '@/features/wallet/components/wallet-view-state'
import { ActionButton } from '@/components/ui/ios/ActionButton'
import { ActionTile } from '@/components/ui/ios/ActionTile'
import { BalanceCard } from '@/components/ui/ios/BalanceHero'
import { EmptyState } from '@/components/ui/ios/EmptyState'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { TON_WALLET_PAGE, UI_COPY_FEEDBACK_MS } from '@shared/constants'
import { copySensitiveText } from '@/features/wallet/sensitive-clipboard'
import { WalletSidebarGate } from './WalletSidebarGate'
import { WalletForgotPasswordScreen } from './WalletForgotPasswordScreen'
import { openWalletRecoverySettings } from '@/features/settings/public'
import { WalletSystemStorageGate } from './WalletSystemStorageGate'
import { WalletSelector } from './WalletSelector'
import { WalletReserveKeys } from './WalletReserveKeys'

interface WalletSidebarProps {
  onClose: () => void
}

export function WalletSidebar(props: WalletSidebarProps) {
  const activeId = useWalletStore((state) => state.accounts.activeId)
  return <WalletSidebarContent {...props} key={activeId ?? 'legacy'} />
}

function WalletSidebarContent({ onClose }: WalletSidebarProps) {
  const { t } = useTranslation('wallet')
  const needsPreviousPassword = useWalletStore((state) => state.accounts.needsPreviousPassword)
  const [previousPassword, setPreviousPassword] = useState('')
  const {
    isCreated,
    address,
    balance,
    transactions,
    isLoading,
    isSending,
    error,
    systemStorageBlocked,
    isLocked,
    sessionRevision,
    needsPasswordSetup,
    passwordProtected,
    backupVerified,
    init,
    send,
    loadHistory,
    refreshBalance,
    unlock,
    setupPassword,
  } = useWalletStore(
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
  const openOrSwitchToTab = useOpenOrSwitchBrowserTab()
  const [mnemonicCopied, setMnemonicCopied] = useState(false)
  const [newMnemonic, setNewMnemonic] = useState<string[] | null>(null)
  const [backupAcknowledged, setBackupAcknowledged] = useState(false)
  const [mnemonicRevealed, setMnemonicRevealed] = useState(false)
  const [walletPassword, setWalletPassword] = useState('')
  const [walletPasswordConfirm, setWalletPasswordConfirm] = useState('')
  const [securityError, setSecurityError] = useState<string | null>(null)
  const [securityPending, setSecurityPending] = useState(false)
  const [forgotPasswordOpen, setForgotPasswordOpen] = useState(false)
  const mnemonicTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const { selectedNft, openNft, closeNft } = useWalletNftDetail(`${address}:${sessionRevision}`)
  const {
    view,
    selectedTransaction,
    showOverview,
    showSend,
    showSwap,
    showSwapPicker,
    showSwapSettings,
    toggleReceive,
    showTransaction,
  } = useWalletContentView(transactions, isCreated && !isLocked && !needsPasswordSetup && backupVerified)

  // Auto-clear mnemonic from memory after 60s
  useEffect(() => {
    if (newMnemonic) {
      mnemonicTimerRef.current = setTimeout(() => {
        setNewMnemonic(null)
        setBackupAcknowledged(false)
        setMnemonicRevealed(false)
      }, 60_000)
    }
    return () => {
      if (mnemonicTimerRef.current) clearTimeout(mnemonicTimerRef.current)
    }
  }, [newMnemonic])

  // Wipe mnemonic on component unmount
  useEffect(() => {
    return () => {
      setNewMnemonic(null)
      setBackupAcknowledged(false)
      setMnemonicRevealed(false)
    }
  }, [])

  useEffect(() => {
    init()
    loadHistory()
  }, [init, loadHistory])

  const [assetRefresh, setAssetRefresh] = useState(0)
  const handleRefresh = useCallback(() => {
    setAssetRefresh((value) => value + 1)
    refreshBalance()
    loadHistory()
  }, [refreshBalance, loadHistory])

  const handleCreate = useCallback(async () => {
    openOrSwitchToTab(TON_WALLET_PAGE)
    onClose()
  }, [openOrSwitchToTab, onClose])

  const handleCopyMnemonic = useCallback(() => {
    if (!newMnemonic) return
    void copySensitiveText(newMnemonic.join(' '))
    setMnemonicCopied(true)
    setTimeout(() => setMnemonicCopied(false), UI_COPY_FEEDBACK_MS)
  }, [newMnemonic])

  const handleOpenWallet = useCallback(() => {
    openOrSwitchToTab(TON_WALLET_PAGE)
    onClose()
  }, [openOrSwitchToTab, onClose])

  const handleSecuritySubmit = useCallback(async () => {
    setSecurityPending(true)
    setSecurityError(null)
    try {
      if (needsPasswordSetup) await setupPassword(walletPassword)
      else if (needsPreviousPassword && previousPassword) await unlock(walletPassword, previousPassword)
      else await unlock(walletPassword)
      setPreviousPassword('')
      setWalletPassword('')
      setWalletPasswordConfirm('')
    } catch {
      setSecurityError(t(needsPasswordSetup ? 'sidebarGate.setupFailed' : 'sidebarGate.unlockFailed'))
    } finally {
      setSecurityPending(false)
    }
  }, [needsPasswordSetup, needsPreviousPassword, previousPassword, setupPassword, t, unlock, walletPassword])

  const handleRecoverWallet = useCallback(() => {
    openWalletRecoverySettings()
    openOrSwitchToTab('ton://settings')
    onClose()
  }, [onClose, openOrSwitchToTab])

  // Mnemonic backup screen after wallet creation
  if (newMnemonic) {
    return (
      <div className="flex flex-col h-full bg-[hsl(var(--elevation-1))] border-l border-border">
        <div className="px-4 py-3 border-b border-border flex items-center gap-2">
          <AppIcon name="wallet" className="h-4 w-4 text-icon" />
          <span className="text-sm font-semibold text-heading">{t('backup.title')}</span>
        </div>

        <div className="flex-1 overflow-auto px-4 py-4 space-y-4">
          <div className="flex items-start gap-2 rounded-card border border-warning/20 bg-warning/10 p-3">
            <AlertTriangle className="h-4 w-4 text-warning mt-0.5 shrink-0" aria-hidden="true" />
            <div>
              <p className="text-xs font-medium text-foreground">{t('backup.warning')}</p>
              <p className="text-[11px] text-muted-foreground mt-1">{t('backup.warningDesc')}</p>
            </div>
          </div>

          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-foreground">{t('backup.yourPhrase')}</p>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-6 text-xs"
              onClick={() => setMnemonicRevealed(!mnemonicRevealed)}
            >
              {mnemonicRevealed ? (
                <EyeOff className="h-3 w-3 mr-1" aria-hidden="true" />
              ) : (
                <Eye className="h-3 w-3 mr-1" aria-hidden="true" />
              )}
              {mnemonicRevealed ? t('export.hideButton') : t('export.showButton')}
            </Button>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {newMnemonic.map((word, i) => (
              <div key={i} className="flex items-center gap-1 rounded-control bg-muted px-2 py-1.5 text-xs">
                <span className="text-muted-foreground w-4 text-right font-mono text-[10px]">{i + 1}.</span>
                <span className="font-mono text-foreground text-[11px]">
                  {mnemonicRevealed ? word : '\u2022\u2022\u2022\u2022\u2022'}
                </span>
              </div>
            ))}
          </div>

          <Button type="button" variant="outline" size="sm" onClick={handleCopyMnemonic} className="w-full">
            {mnemonicCopied ? <Check className="h-3.5 w-3.5 mr-1.5" /> : <Copy className="h-3.5 w-3.5 mr-1.5" />}
            {mnemonicCopied ? t('export.copied') : t('backup.copy')}
          </Button>

          <label className="flex items-start gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={backupAcknowledged}
              onChange={(e) => setBackupAcknowledged(e.target.checked)}
              className="mt-0.5 h-3.5 w-3.5 rounded border-border accent-primary shrink-0"
            />
            <span className="text-[11px] text-muted-foreground leading-relaxed">{t('backup.acknowledgement')}</span>
          </label>

          <Button
            type="button"
            size="sm"
            onClick={() => {
              setNewMnemonic(null)
              setBackupAcknowledged(false)
            }}
            disabled={!backupAcknowledged}
            className="w-full"
          >
            {t('backup.confirm')}
          </Button>
        </div>
      </div>
    )
  }

  if (systemStorageBlocked) {
    return (
      <WalletSystemStorageGate variant="sidebar" onDismiss={onClose} onOpenFull={handleOpenWallet} onClose={onClose} />
    )
  }

  if (!isCreated) {
    return (
      <div className="flex flex-col h-full bg-[hsl(var(--elevation-1))] border-l border-border">
        {/* Header */}
        <div className="px-4 py-3 border-b border-border flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AppIcon name="wallet" className="h-4 w-4 text-icon" />
            <span className="text-sm font-semibold text-heading">{t('page.title')}</span>
          </div>
          <Button
            variant="glass"
            size="icon"
            className="size-8"
            onClick={onClose}
            title={t('common:buttons.close')}
            aria-label={t('common:buttons.close')}
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        </div>

        <div className="flex flex-1 items-center justify-center">
          <EmptyState
            icon={<AppIcon name="wallet" className="h-7 w-7 text-icon opacity-70" />}
            title={t('page.noWalletTitle')}
            description={t('page.noWalletDesc')}
            action={
              <ActionButton
                variant="filled"
                onClick={handleCreate}
                disabled={isLoading}
                className="w-full max-w-[200px]"
              >
                {t('page.createWallet')}
              </ActionButton>
            }
          />
        </div>
      </div>
    )
  }

  if (isLocked || needsPasswordSetup || !backupVerified) {
    if (forgotPasswordOpen) {
      return (
        <WalletForgotPasswordScreen
          compact
          onRecover={handleRecoverWallet}
          onBack={() => setForgotPasswordOpen(false)}
          onClose={onClose}
        />
      )
    }
    return (
      <WalletSidebarGate
        mode={needsPasswordSetup ? 'setup' : isLocked ? 'unlock' : 'backup'}
        walletTitle={<WalletSelector interactive={false} />}
        password={walletPassword}
        confirmation={needsPasswordSetup ? walletPasswordConfirm : undefined}
        pending={securityPending}
        error={securityError}
        onPassword={(value) => {
          setWalletPassword(value)
          setSecurityError(null)
        }}
        onConfirmation={needsPasswordSetup ? setWalletPasswordConfirm : undefined}
        onSubmit={handleSecuritySubmit}
        previousPassword={
          isLocked && needsPreviousPassword ? { value: previousPassword, onChange: setPreviousPassword } : undefined
        }
        onForgotPassword={isLocked ? () => setForgotPasswordOpen(true) : undefined}
        onOpenFull={handleOpenWallet}
        onClose={onClose}
      />
    )
  }

  const showingOverview = view.kind === 'overview' || view.kind === 'receive'
  const showingSwap = view.kind === 'swap'
  const swapPicker = showingSwap ? view.picker : undefined
  const swapSettingsOpen = showingSwap && Boolean(view.settingsOpen)
  const swapTitle = swapPicker
    ? t(swapPicker === 'pay' ? 'swap.payAsset' : 'swap.receiveAsset')
    : t(swapSettingsOpen ? 'swap.settings' : 'tabs.swap')
  const goBack = () => {
    if (swapPicker) showSwapPicker()
    else if (swapSettingsOpen) showSwapSettings(false)
    else showOverview()
  }
  const swapNavigationClass = 'size-8 text-muted-foreground hover:text-heading'

  return (
    <div className="relative flex h-full flex-col bg-[hsl(var(--elevation-1))]">
      <div className="flex min-h-0 flex-1 flex-col" inert={Boolean(selectedNft)}>
        {/* Header */}
        <div className="relative px-4 py-3 border-b border-border flex items-center justify-between">
          <div className="flex min-w-0 items-center gap-2">
            {!showingOverview ? (
              <Button
                variant={showingSwap ? 'ghost' : 'glass'}
                size="icon"
                className={showingSwap ? swapNavigationClass : 'size-8'}
                onClick={goBack}
                title={t('send.back')}
                aria-label={t('send.back')}
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            ) : (
              <AppIcon name="wallet" className="h-4 w-4 shrink-0 text-icon" />
            )}
            <span
              className={`min-w-0 text-sm font-semibold text-heading ${showingSwap ? 'pointer-events-none absolute inset-x-20 top-1/2 -translate-y-1/2 truncate text-center' : ''}`}
            >
              {showingOverview ? (
                <WalletSelector />
              ) : view.kind === 'send' ? (
                t('tabs.send')
              ) : showingSwap ? (
                swapTitle
              ) : selectedTransaction ? (
                t(`history.types.${selectedTransaction.type}`)
              ) : (
                t('page.title')
              )}
            </span>
          </div>
          <div
            className={
              showingSwap
                ? 'flex shrink-0 items-center'
                : 'flex shrink-0 items-center gap-0.5 rounded-full px-1 py-0.5 glass-surface'
            }
          >
            {showingOverview && (
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 rounded-full text-icon hover:text-icon"
                onClick={handleRefresh}
                title={t('page.refresh')}
                aria-label={t('page.refresh')}
              >
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
              </Button>
            )}
            {showingSwap && !swapPicker && (
              <SwapSettingsButton open={swapSettingsOpen} onClick={() => showSwapSettings(!swapSettingsOpen)} />
            )}
            <Button
              variant="ghost"
              size="icon"
              className={showingSwap ? swapNavigationClass : 'h-7 w-7 rounded-full text-icon hover:text-icon'}
              onClick={onClose}
              title={t('common:buttons.close')}
              aria-label={t('common:buttons.close')}
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </div>
        </div>

        {showingOverview && (
          <>
            <SidebarOverviewBody
              key={`${address}:${sessionRevision}`}
              balance={balance}
              address={address}
              receiving={view.kind === 'receive'}
              onSend={showSend}
              onSwap={showSwap}
              onReceive={toggleReceive}
              transactions={transactions}
              passwordProtected={passwordProtected}
              onSelect={showTransaction}
              onSelectNft={openNft}
              assetRefresh={assetRefresh}
              t={t}
            />

            {/* Footer */}
            <div className="px-4 py-3 border-t border-border">
              <button
                type="button"
                onClick={handleOpenWallet}
                className="w-full flex items-center justify-center gap-1.5 text-xs text-primary hover:text-primary/80
                transition-colors font-medium"
              >
                <ExternalLink className="h-3 w-3" />
                {t('page.openFull')}
              </button>
            </div>
          </>
        )}

        {view.kind === 'send' && (
          <div className="flex-1 overflow-auto p-4">
            <SendForm onSend={send} isSending={isSending} error={error} balance={balance} />
          </div>
        )}

        {showingSwap && (
          <div className={swapPicker ? 'flex min-h-0 flex-1 flex-col' : 'min-h-0 flex-1 overflow-auto p-4'}>
            <SwapForm
              key={`${address}:${sessionRevision}`}
              balance={balance}
              sidebarPicker={{ side: swapPicker, onChange: showSwapPicker }}
              settingsOpen={swapSettingsOpen}
              onCloseSettings={() => showSwapSettings(false)}
            />
          </div>
        )}

        {view.kind === 'transaction' && selectedTransaction && (
          <div className="min-h-0 flex-1 overflow-auto p-4">
            <TransactionDetailView
              transaction={selectedTransaction}
              selfAddress={address}
              onBack={showOverview}
              density="compact"
            />
          </div>
        )}
      </div>
      {selectedNft && <WalletNftDetail nft={selectedNft} onBack={closeNft} onClose={onClose} compact />}
    </div>
  )
}

interface SidebarOverviewBodyProps {
  balance: string
  address: string
  receiving: boolean
  onSend: () => void
  onSwap: () => void
  onReceive: () => void
  transactions: WalletTransaction[]
  passwordProtected: boolean
  onSelect: (tx: WalletTransaction) => void
  onSelectNft: ReturnType<typeof useWalletNftDetail>['openNft']
  assetRefresh: number
  t: ReturnType<typeof useTranslation>['t']
}

function SidebarOverviewBody({
  balance,
  address,
  receiving,
  onSend,
  onSwap,
  onReceive,
  transactions,
  passwordProtected,
  onSelect,
  onSelectNft,
  assetRefresh,
  t,
}: SidebarOverviewBodyProps) {
  const receiveAction = useRef<HTMLButtonElement>(null)

  return (
    <>
      <div className="px-4 py-4">
        <WalletReceiveTransition
          address={address}
          receiving={receiving}
          compact
          card={
            <BalanceCard
              amount={formatTonAmount(balance)}
              address={address}
              copyLabel={t('receive.copyAria')}
              copiedLabel={t('receive.copied')}
              receiveLabel={t('tabs.receive')}
              onReceive={() => {
                receiveAction.current?.focus({ preventScroll: true })
                onReceive()
              }}
              compact
            />
          }
        />
      </div>

      <div className="flex justify-center gap-3 px-4 pb-2">
        <ActionTile icon={<ArrowUp className="h-6 w-6" strokeWidth={2.5} />} label={t('tabs.send')} onClick={onSend} />
        <ActionTile
          ref={receiveAction}
          icon={<ArrowDown className="h-6 w-6" strokeWidth={2.5} />}
          label={t('tabs.receive')}
          aria-expanded={receiving}
          onClick={onReceive}
        />
        <ActionTile icon={<SwapIcon className="size-6" />} label={t('tabs.swap')} onClick={onSwap} />
      </div>

      <div className="min-h-0 flex-1 overflow-auto px-3 pb-3">
        <WalletReserveKeys key={address} passwordProtected={passwordProtected} transactions={transactions} />
        <WalletOverviewTabs
          key={address}
          transactions={transactions}
          onSelect={onSelect}
          onSelectNft={onSelectNft}
          assetRefresh={assetRefresh}
          compact
        />
      </div>
    </>
  )
}
