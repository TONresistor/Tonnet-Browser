/**
 * Compact wallet sidebar for the right panel.
 * Shows balance, address, quick actions, and recent transactions.
 */

import { useState, useCallback, useRef } from 'react'
import { X, RefreshCw, ExternalLink, ArrowLeft } from 'lucide-react'
import { AppIcon } from '@/components/ui/AppIcon'
import { useWalletStore } from '../store'
import { useOpenOrSwitchBrowserTab } from '@/features/browser/navigation'
import { WalletOverviewTabs } from './TransactionList'
import { WalletNftDetail } from './WalletNftDetail'
import { SendForm, type SendFormHandle } from './SendForm'
import { SwapForm, SwapSettingsButton } from './SwapForm'
import { WalletBalancePanel } from './ReceivePanel'
import { TransactionDetailView } from './TransactionDetailView'
import { useWalletContentView } from './wallet-view-state'
import { ActionButton } from '@/components/ui/ios/ActionButton'
import { EmptyState } from '@/components/ui/ios/EmptyState'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { toolbarCapsuleClassName } from '@/components/ui/toolbar-styles'
import { TON_WALLET_PAGE } from '@shared/constants'
import { WalletSidebarGate } from './WalletSidebarGate'
import { WalletForgotPasswordScreen } from './WalletForgotPasswordScreen'
import { openWalletRecoverySettings } from '@/features/settings/public'
import { WalletSystemStorageGate } from './WalletSystemStorageGate'
import { WalletSelector } from './WalletSelector'
import { WalletSidebarNavigationHeader } from './WalletSidebarNavigationHeader'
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
  const content = useWalletContentView()
  const sendForm = useRef<SendFormHandle>(null)
  const { wallet, scope, view, selectedTransaction, swapSettingsOpen, showSwapSettings, swapPicker, showSwapPicker } =
    content
  const { selectedNft, closeNft } = content.nft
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
    needsPasswordSetup,
    passwordProtected,
    backupVerified,
    send,
    unlock,
    setupPassword,
  } = wallet
  const openOrSwitchToTab = useOpenOrSwitchBrowserTab()
  const [walletPassword, setWalletPassword] = useState('')
  const [walletPasswordConfirm, setWalletPasswordConfirm] = useState('')
  const [securityError, setSecurityError] = useState<string | null>(null)
  const [securityPending, setSecurityPending] = useState(false)
  const [forgotPasswordOpen, setForgotPasswordOpen] = useState(false)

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
    setForgotPasswordOpen(false)
    openWalletRecoverySettings()
    openOrSwitchToTab('ton://settings')
    onClose()
  }, [onClose, openOrSwitchToTab])

  if (systemStorageBlocked) {
    return (
      <WalletSystemStorageGate variant="sidebar" onDismiss={onClose} onOpenFull={handleOpenWallet} onClose={onClose} />
    )
  }

  if (!isCreated) {
    return (
      <div className="flex flex-col h-full bg-elevation-1 border-l border-border">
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
                onClick={handleOpenWallet}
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
  const swapTitle = swapPicker
    ? t(swapPicker === 'pay' ? 'swap.payAsset' : 'swap.receiveAsset')
    : t(swapSettingsOpen ? 'swap.settings' : 'tabs.swap')

  return (
    <div className="relative flex h-full flex-col bg-elevation-1">
      <div className="flex min-h-0 flex-1 flex-col" inert={Boolean(selectedNft)}>
        {view.kind === 'send' || showingSwap ? (
          <WalletSidebarNavigationHeader
            title={showingSwap ? swapTitle : t('tabs.send')}
            onBack={() => {
              if (view.kind === 'send' && sendForm.current?.backFromConfirmation()) return
              content.goBack()
            }}
            onClose={onClose}
            action={
              showingSwap && !swapPicker ? (
                <SwapSettingsButton
                  compact
                  open={swapSettingsOpen}
                  onClick={() => showSwapSettings(!swapSettingsOpen)}
                />
              ) : undefined
            }
          />
        ) : (
          <div className="relative px-4 py-3 border-b border-border flex items-center justify-between">
            <div className="flex min-w-0 items-center gap-2">
              {!showingOverview ? (
                <Button
                  variant="glass"
                  size="icon"
                  className="size-8"
                  onClick={content.goBack}
                  title={t('send.back')}
                  aria-label={t('send.back')}
                >
                  <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              ) : (
                <AppIcon name="wallet" className="h-4 w-4 shrink-0 text-icon" />
              )}
              <span className="min-w-0 text-sm font-semibold text-heading">
                {showingOverview ? (
                  <WalletSelector />
                ) : selectedTransaction ? (
                  selectedTransaction.dnsAuctionDomain ? (
                    t(selectedTransaction.type === 'receive' ? 'history.auctionRefund' : 'history.auction')
                  ) : (
                    t(`history.types.${selectedTransaction.type}`)
                  )
                ) : (
                  t('page.title')
                )}
              </span>
            </div>
            <div className={`shrink-0 ${toolbarCapsuleClassName}`}>
              {showingOverview && (
                <Button
                  variant="toolbar"
                  size="iconCompact"
                  onClick={content.refresh}
                  title={t('page.refresh')}
                  aria-label={t('page.refresh')}
                >
                  <RefreshCw className="h-4 w-4" aria-hidden="true" />
                </Button>
              )}
              <Button
                variant="toolbar"
                size="iconCompact"
                onClick={onClose}
                title={t('common:buttons.close')}
                aria-label={t('common:buttons.close')}
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            </div>
          </div>
        )}

        {showingOverview && (
          <>
            <WalletBalancePanel {...content.balancePanel} key={scope} compact />
            <div className="min-h-0 flex-1 overflow-auto px-3 pb-3" key={`assets:${scope}`}>
              <WalletReserveKeys compact passwordProtected={passwordProtected} transactions={transactions} />
              <WalletOverviewTabs {...content.overviewTabs} compact />
            </div>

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
            <SendForm ref={sendForm} onSend={send} isSending={isSending} error={error} balance={balance} />
          </div>
        )}

        {showingSwap && (
          <div className={swapPicker ? 'flex min-h-0 flex-1 flex-col' : 'min-h-0 flex-1 overflow-auto p-4'}>
            <SwapForm
              key={scope}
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
              onBack={content.goBack}
              density="compact"
            />
          </div>
        )}
      </div>
      {selectedNft && (
        <WalletNftDetail
          nft={selectedNft}
          onTransferred={() => {
            closeNft()
            content.refresh()
          }}
          onBack={closeNft}
          onClose={onClose}
          compact
        />
      )}
    </div>
  )
}
