/**
 * Wallet page at ton://wallet.
 * Layout: balance + action buttons always visible, transaction history below.
 * Send/Receive triggered via action buttons as inline views.
 */

import { errorMessage } from '@shared/errors'
import { useEffect, useRef, useState, useCallback, memo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { ArrowUp, ArrowDown, RefreshCw, Plus, LoaderCircle, AlertTriangle, ArrowLeft } from 'lucide-react'
import Lottie from 'lottie-react'
import explorerAnimation from '@/assets/explorer.json'
import { Button } from '@/components/ui/button'
import { AppIcon } from '@/components/ui/AppIcon'
import { takeCreatedWalletBackup, useWalletStore } from '@/features/wallet/store'
import { formatTonAmount } from '@/lib/ton-utils'
import { cn } from '@/lib/utils'
import { SendForm } from '@/features/wallet/components/SendForm'
import { SwapForm, SwapIcon, SwapSettingsButton } from './SwapForm'
import { WalletReceiveTransition } from '@/features/wallet/components/ReceivePanel'
import { WalletNftDetail, WalletOverviewTabs, useWalletNftDetail } from '@/features/wallet/components/TransactionList'
import { TransactionDetailView } from '@/features/wallet/components/TransactionDetailView'
import { useWalletContentView } from '@/features/wallet/components/wallet-view-state'
import { ActionButton } from '@/components/ui/ios/ActionButton'
import { ActionTile } from '@/components/ui/ios/ActionTile'
import { BalanceCard } from '@/components/ui/ios/BalanceHero'
import { UI_COPY_FEEDBACK_MS } from '@shared/constants'
import { useTranslation } from 'react-i18next'
import { WalletPasswordFields } from './WalletPasswordFields'
import { WalletSecurityScreen } from './WalletSecurityScreen'
import type { WalletAccountCandidate } from '@shared/ipc-contract/wallet'
import { WalletBackupChallenge } from './WalletBackupChallenge'
import { copySensitiveText } from '../sensitive-clipboard'
import { WalletRecoveryScreen } from './WalletRecoveryScreen'
import { walletClient } from '@/features/wallet/client'
import { WalletBackupPhraseScreen } from './WalletBackupPhraseScreen'
import { WalletForgotPasswordScreen } from './WalletForgotPasswordScreen'
import { SecureLockIcon } from '@/components/ui/SecureLockIcon'
import { WalletSystemStorageGate } from './WalletSystemStorageGate'
import { WalletSelector } from './WalletSelector'
import { WalletReserveKeys } from './WalletReserveKeys'
import { useNavigateActiveBrowserTab } from '@/features/browser/navigation'

type BackupFlowStep = 'idle' | 'phrase' | 'challenge'
export function WalletPage() {
  const activeId = useWalletStore((state) => state.accounts.activeId)
  return <WalletPageContent key={activeId ?? 'legacy'} />
}

function WalletPageContent() {
  const { t } = useTranslation('wallet')
  const accounts = useWalletStore((state) => state.accounts)
  const [previousPassword, setPreviousPassword] = useState('')
  const {
    isCreated,
    address,
    balance,
    transactions,
    isLoading,
    isSending,
    error,
    decryptFailed,
    systemStorageBlocked,
    weakEncryption,
    isLocked,
    sessionRevision,
    needsPasswordSetup,
    passwordProtected,
    backupVerified,
    init,
    create,
    importWallet,
    discoverAccounts,
    send,
    loadHistory,
    refreshBalance,
    unlock,
    setupPassword,
    markBackupVerified,
    createBackupChallenge,
    exportMnemonic,
    lock,
  } = useWalletStore(
    useShallow((s) => ({
      isCreated: s.isCreated,
      address: s.address,
      balance: s.balance,
      transactions: s.transactions,
      isLoading: s.isLoading,
      isSending: s.isSending,
      error: s.error,
      decryptFailed: s.decryptFailed,
      systemStorageBlocked: s.systemStorageBlocked,
      weakEncryption: s.weakEncryption,
      isLocked: s.isLocked,
      sessionRevision: s.sessionRevision,
      needsPasswordSetup: s.needsPasswordSetup,
      passwordProtected: s.passwordProtected,
      backupVerified: s.backupVerified,
      init: s.init,
      create: s.create,
      importWallet: s.importWallet,
      discoverAccounts: s.discoverAccounts,
      send: s.send,
      loadHistory: s.loadHistory,
      refreshBalance: s.refreshBalance,
      unlock: s.unlock,
      setupPassword: s.setupPassword,
      markBackupVerified: s.markBackupVerified,
      createBackupChallenge: s.createBackupChallenge,
      exportMnemonic: s.exportMnemonic,
      lock: s.lock,
    }))
  )
  const navigateActiveTab = useNavigateActiveBrowserTab()
  const [newMnemonic, setNewMnemonic] = useState<string[] | null>(null)
  const [copied, setCopied] = useState(false)
  const [recoveryInput, setRecoveryInput] = useState('')
  const [recoveryError, setRecoveryError] = useState<string | null>(null)
  const [mnemonicRevealed, setMnemonicRevealed] = useState(false)
  const [walletPassword, setWalletPassword] = useState('')
  const [walletPasswordConfirm, setWalletPasswordConfirm] = useState('')
  const [securityError, setSecurityError] = useState<string | null>(null)
  const [backupAnswers, setBackupAnswers] = useState<Record<number, string>>({})
  const [backupChallenge, setBackupChallenge] = useState<{ challengeId: string; indexes: number[] } | null>(null)
  const [backupStep, setBackupStep] = useState<BackupFlowStep>('idle')
  const [backupSession, setBackupSession] = useState<number | null>(null)
  const [creationId, setCreationId] = useState<string | null>(null)
  const [backupPending, setBackupPending] = useState(false)
  const [accountCandidates, setAccountCandidates] = useState<WalletAccountCandidate[]>([])
  const [selectedAccount, setSelectedAccount] = useState<WalletAccountCandidate | null>(null)
  const [forgotPasswordOpen, setForgotPasswordOpen] = useState(false)
  const [manualRecovery, setManualRecovery] = useState(false)
  const mnemonicTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pendingBackupPasswordRef = useRef<string | undefined>(undefined)
  const { selectedNft, openNft, closeNft } = useWalletNftDetail(`${address}:${sessionRevision}`)
  const {
    view,
    selectedTransaction,
    showOverview,
    showSend,
    showSwap,
    showSwapSettings,
    toggleReceive,
    showTransaction,
  } = useWalletContentView(transactions, isCreated && !isLocked && !needsPasswordSetup && backupVerified)
  useEffect(() => {
    if (newMnemonic) {
      mnemonicTimerRef.current = setTimeout(() => {
        newMnemonic.fill('')
        setNewMnemonic(null)
        setMnemonicRevealed(false)
        setBackupStep('idle')
        setCreationId(null)
        pendingBackupPasswordRef.current = undefined
        setSecurityError('Recovery phrase display expired. Restart backup verification.')
      }, 5 * 60_000)
    }
    return () => {
      if (mnemonicTimerRef.current) clearTimeout(mnemonicTimerRef.current)
      newMnemonic?.fill('')
    }
  }, [newMnemonic])
  useEffect(() => {
    void walletClient.setSensitiveDisplay(Boolean(newMnemonic))
    return () => {
      void walletClient.setSensitiveDisplay(false)
    }
  }, [newMnemonic])
  useEffect(() => {
    return () => {
      pendingBackupPasswordRef.current = undefined
    }
  }, [])
  useEffect(() => {
    if (backupStep !== 'challenge') return
    const timer = setTimeout(() => {
      pendingBackupPasswordRef.current = undefined
      setBackupChallenge(null)
      setBackupAnswers({})
      setBackupStep('idle')
      setCreationId(null)
      setSecurityError('Verification expired. Restart backup verification.')
    }, 5 * 60_000)
    return () => clearTimeout(timer)
  }, [backupStep])
  useEffect(() => {
    if (!creationId) return
    return () => {
      void walletClient.cancelCreation(creationId).catch(() => undefined)
    }
  }, [creationId])

  const parseWords = (text: string): string[] =>
    text
      .trim()
      .split(/[\s,]+/)
      .filter((w) => w.length > 0)
  const handleRecoveryImport = useCallback(async () => {
    const parsed = parseWords(recoveryInput)
    if (parsed.length !== 24) {
      setRecoveryError(t('import.error'))
      return
    }
    setRecoveryError(null)
    try {
      if (accountCandidates.length === 0) {
        setAccountCandidates(await discoverAccounts(parsed))
        return
      }
      if (!selectedAccount) {
        setRecoveryError('Select the wallet account you want to import.')
        return
      }
      if (walletPassword.length < 10 || walletPassword !== walletPasswordConfirm) {
        setRecoveryError(
          t('accounts.newPasswordRequired', {
            defaultValue: 'Choose and confirm a new Wallet password of at least 10 characters.',
          })
        )
        return
      }
      await importWallet(parsed, walletPassword, selectedAccount.version, accounts.activeId ?? undefined)
      setManualRecovery(false)
      setRecoveryInput('')
      setWalletPassword('')
      setWalletPasswordConfirm('')
    } catch (err) {
      const message = errorMessage(err)
      setRecoveryError(message)
    }
  }, [
    recoveryInput,
    accounts.activeId,
    importWallet,
    discoverAccounts,
    t,
    accountCandidates.length,
    selectedAccount,
    walletPassword,
    walletPasswordConfirm,
  ])
  useEffect(() => {
    init()
    loadHistory()
  }, [init, loadHistory])
  const [assetRefresh, setAssetRefresh] = useState(0)
  const handleRefresh = () => {
    setAssetRefresh((value) => value + 1)
    refreshBalance()
    loadHistory()
  }
  const openBackupPhrase = useCallback(
    (password: string | undefined, words: string[], expectedSession: number, draftId?: string) => {
      const state = useWalletStore.getState()
      if ((!draftId && state.isLocked) || state.sessionRevision !== expectedSession) {
        words.fill('')
        if (draftId) void walletClient.cancelCreation(draftId).catch(() => undefined)
        throw new Error(t('accounts.changed'))
      }
      pendingBackupPasswordRef.current = password
      setBackupSession(expectedSession)
      setCreationId(draftId ?? null)
      setNewMnemonic(words)
      setBackupStep('phrase')
      setBackupChallenge(null)
      setBackupAnswers({})
      setMnemonicRevealed(false)
      setSecurityError(null)
      setWalletPassword('')
      setWalletPasswordConfirm('')
    },
    [t]
  )
  useEffect(() => {
    const timer = setTimeout(() => {
      const backup = takeCreatedWalletBackup()
      if (backup) openBackupPhrase(backup.password, backup.mnemonic, backup.sessionRevision, backup.creationId)
    }, 0)
    return () => clearTimeout(timer)
  }, [openBackupPhrase])
  const resetBackup = useCallback(() => {
    pendingBackupPasswordRef.current = undefined
    setNewMnemonic(null)
    setMnemonicRevealed(false)
    setBackupChallenge(null)
    setBackupAnswers({})
    setBackupStep('idle')
    setBackupSession(null)
    setCreationId(null)
  }, [])
  useEffect(() => {
    if (backupSession === null || (backupSession === sessionRevision && (!isLocked || creationId))) return
    resetBackup()
  }, [backupSession, creationId, isLocked, resetBackup, sessionRevision])
  const handleCreate = useCallback(async () => {
    if (walletPassword.length < 10 || walletPassword !== walletPasswordConfirm) {
      setSecurityError('Choose and confirm a wallet password of at least 10 characters.')
      return
    }
    const password = walletPassword
    setSecurityError(null)
    try {
      const backup = await create({ password })
      openBackupPhrase(password, backup.mnemonic, backup.sessionRevision, backup.creationId)
    } catch (err) {
      setSecurityError(errorMessage(err))
    }
  }, [create, openBackupPhrase, walletPassword, walletPasswordConfirm])
  const handleUnlock = useCallback(async () => {
    setSecurityError(null)
    const password = walletPassword
    try {
      if (accounts.needsPreviousPassword && previousPassword) await unlock(password, previousPassword)
      else await unlock(password)
      setPreviousPassword('')
      if (!useWalletStore.getState().backupVerified) {
        const expectedSession = useWalletStore.getState().sessionRevision
        openBackupPhrase(password, await exportMnemonic(password), expectedSession)
      } else {
        setWalletPassword('')
      }
    } catch (err) {
      setSecurityError(errorMessage(err))
    }
  }, [accounts.needsPreviousPassword, exportMnemonic, openBackupPhrase, previousPassword, unlock, walletPassword])
  const handlePasswordSetup = useCallback(async () => {
    if (walletPassword.length < 10 || walletPassword !== walletPasswordConfirm) {
      setSecurityError('Choose and confirm a wallet password of at least 10 characters.')
      return
    }
    const password = walletPassword
    try {
      await setupPassword(password)
      if (!useWalletStore.getState().backupVerified) {
        const expectedSession = useWalletStore.getState().sessionRevision
        openBackupPhrase(password, await exportMnemonic(password), expectedSession)
      } else {
        setWalletPassword('')
        setWalletPasswordConfirm('')
      }
    } catch (err) {
      setSecurityError(errorMessage(err))
    }
  }, [exportMnemonic, openBackupPhrase, setupPassword, walletPassword, walletPasswordConfirm])
  const handleCopyMnemonic = useCallback(() => {
    if (!newMnemonic) return
    void copySensitiveText(newMnemonic.join(' '))
    setCopied(true)
    setTimeout(() => setCopied(false), UI_COPY_FEEDBACK_MS)
  }, [newMnemonic])
  const handleBeginBackupChallenge = useCallback(async () => {
    const password = pendingBackupPasswordRef.current
    if (!newMnemonic) return
    setBackupPending(true)
    setSecurityError(null)
    try {
      setBackupChallenge(
        await (creationId ? createBackupChallenge(password, creationId) : createBackupChallenge(password))
      )
      setBackupAnswers({})
      setMnemonicRevealed(false)
      setBackupStep('challenge')
    } catch (err) {
      setSecurityError(errorMessage(err))
    } finally {
      setBackupPending(false)
    }
  }, [createBackupChallenge, creationId, newMnemonic])

  const handleVerifyBackup = useCallback(async () => {
    const password = pendingBackupPasswordRef.current
    if (!backupChallenge) return
    setBackupPending(true)
    setSecurityError(null)
    try {
      const answers = backupChallenge.indexes.map((index) => backupAnswers[index] ?? '')
      if (creationId) await markBackupVerified(backupChallenge.challengeId, password, answers, creationId)
      else await markBackupVerified(backupChallenge.challengeId, password, answers)
      resetBackup()
    } catch (err) {
      setBackupAnswers({})
      setSecurityError(errorMessage(err))
      try {
        setBackupChallenge(
          await (creationId ? createBackupChallenge(password, creationId) : createBackupChallenge(password))
        )
      } catch {
        resetBackup()
        setSecurityError('Verification expired. Restart backup verification.')
      }
    } finally {
      setBackupPending(false)
    }
  }, [backupAnswers, backupChallenge, createBackupChallenge, creationId, markBackupVerified, resetBackup])

  if (isLoading && !isCreated) {
    return (
      <div
        className="flex items-center justify-center h-full bg-background-secondary"
        style={{ fontFamily: 'Inter, sans-serif' }}
      >
        <LoaderCircle className="h-8 w-8 text-muted-foreground animate-spin" aria-hidden="true" />
      </div>
    )
  }

  if (systemStorageBlocked) {
    return <WalletSystemStorageGate onDismiss={() => void navigateActiveTab('ton://start')} />
  }

  if (forgotPasswordOpen) {
    return (
      <WalletForgotPasswordScreen
        onRecover={() => setManualRecovery(true)}
        onBack={() => setForgotPasswordOpen(false)}
      />
    )
  }

  if (decryptFailed || manualRecovery) {
    return (
      <WalletRecoveryScreen
        recoveryInput={recoveryInput}
        recoveryError={recoveryError}
        isLoading={isLoading}
        passwordRequired
        password={walletPassword}
        confirmation={walletPasswordConfirm}
        candidates={accountCandidates}
        selected={selectedAccount}
        onRecoveryInput={(value) => {
          setRecoveryInput(value)
          setRecoveryError(null)
          setAccountCandidates([])
          setSelectedAccount(null)
        }}
        onPassword={setWalletPassword}
        onConfirmation={setWalletPasswordConfirm}
        resetSharedPassword={accounts.passwordShared}
        onSelect={setSelectedAccount}
        onImport={handleRecoveryImport}
        onBack={manualRecovery ? () => setManualRecovery(false) : undefined}
      />
    )
  }

  const backupSessionCurrent = backupSession === sessionRevision && (!isLocked || Boolean(creationId))
  if (backupSessionCurrent && backupStep === 'phrase' && newMnemonic) {
    return (
      <WalletBackupPhraseScreen
        words={newMnemonic}
        revealed={mnemonicRevealed}
        copied={copied}
        pending={backupPending}
        error={securityError}
        onReveal={() => setMnemonicRevealed((revealed) => !revealed)}
        onCopy={handleCopyMnemonic}
        onContinue={handleBeginBackupChallenge}
        onCancel={creationId ? resetBackup : undefined}
      />
    )
  }

  if (backupSessionCurrent && backupStep === 'challenge' && backupChallenge) {
    return (
      <WalletBackupChallenge
        indexes={backupChallenge.indexes}
        answers={backupAnswers}
        error={securityError}
        pending={backupPending}
        onChange={(index, value) => setBackupAnswers((current) => ({ ...current, [index]: value }))}
        onSubmit={handleVerifyBackup}
        onBack={() => {
          setBackupChallenge(null)
          setBackupAnswers({})
          setSecurityError(null)
          setBackupStep('phrase')
        }}
      />
    )
  }

  if (isCreated && (needsPasswordSetup || isLocked)) {
    return (
      <WalletSecurityScreen
        mode={needsPasswordSetup ? 'setup' : 'unlock'}
        walletTitle={accounts.activeId && <WalletSelector interactive={false} />}
        password={walletPassword}
        confirmation={needsPasswordSetup ? walletPasswordConfirm : undefined}
        error={securityError}
        onPasswordChange={(value) => {
          setWalletPassword(value)
          setSecurityError(null)
        }}
        onConfirmationChange={needsPasswordSetup ? setWalletPasswordConfirm : undefined}
        onSubmit={needsPasswordSetup ? handlePasswordSetup : handleUnlock}
        previousPassword={
          !needsPasswordSetup && accounts.needsPreviousPassword
            ? { value: previousPassword, onChange: setPreviousPassword }
            : undefined
        }
        onForgotPassword={!needsPasswordSetup ? () => setForgotPasswordOpen(true) : undefined}
      />
    )
  }

  if (isCreated && !backupVerified && !newMnemonic) {
    return (
      <WalletSecurityScreen
        mode="backup"
        password={walletPassword}
        error={securityError}
        showPassword={passwordProtected}
        onPasswordChange={(value) => {
          setWalletPassword(value)
          setSecurityError(null)
        }}
        onSubmit={async () => {
          const password = passwordProtected ? walletPassword : undefined
          if (passwordProtected && walletPassword.length < 10) {
            setSecurityError(t('accounts.currentPassword'))
            return
          }
          const expectedSession = useWalletStore.getState().sessionRevision
          try {
            openBackupPhrase(password, await exportMnemonic(password), expectedSession)
          } catch (err) {
            setSecurityError(errorMessage(err))
          }
        }}
      />
    )
  }

  if (view.kind === 'send' || view.kind === 'swap' || (view.kind === 'transaction' && selectedTransaction)) {
    const swapSettingsOpen = view.kind === 'swap' && Boolean(view.settingsOpen)
    return (
      <div className="h-full bg-background-secondary overflow-auto" style={{ fontFamily: 'Inter, sans-serif' }}>
        <div className="p-5 max-w-md mx-auto">
          <div className="mb-4 flex items-center justify-between">
            <Button
              type="button"
              variant="glass"
              size="sm"
              className="gap-1.5"
              onClick={swapSettingsOpen ? () => showSwapSettings(false) : showOverview}
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              {t('send.back')}
            </Button>
            {view.kind === 'swap' && (
              <SwapSettingsButton open={swapSettingsOpen} onClick={() => showSwapSettings(!swapSettingsOpen)} />
            )}
          </div>
          {view.kind === 'send' && <SendForm onSend={send} isSending={isSending} error={error} balance={balance} />}
          {view.kind === 'swap' && (
            <SwapForm
              key={`${address}:${sessionRevision}`}
              balance={balance}
              settingsOpen={swapSettingsOpen}
              onCloseSettings={() => showSwapSettings(false)}
            />
          )}
          {view.kind === 'transaction' && selectedTransaction && (
            <TransactionDetailView transaction={selectedTransaction} selfAddress={address} onBack={showOverview} />
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="relative h-full">
      <div
        inert={Boolean(selectedNft)}
        className="h-full bg-background-secondary overflow-auto"
        style={{ fontFamily: 'Inter, sans-serif' }}
      >
        <div className={cn('mx-auto max-w-4xl px-5 pb-5', isCreated ? 'pt-3' : 'pt-5')}>
          {/* Header */}
          <div className={cn('flex items-center justify-center gap-2', isCreated ? 'mb-3' : 'mb-5')}>
            <AppIcon name="wallet" className="h-5 w-5 shrink-0 text-icon" />
            <h1 className="min-w-0 text-xl font-semibold text-heading">
              <WalletSelector />
            </h1>
            {isCreated && (
              <div className="ml-1 flex shrink-0 items-center gap-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-6 w-6"
                  onClick={handleRefresh}
                  title={t('page.refresh')}
                  aria-label={t('page.refresh')}
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
                {passwordProtected && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6"
                    onClick={() => void lock()}
                    title="Lock wallet"
                    aria-label="Lock wallet"
                  >
                    <SecureLockIcon className="h-3.5 w-3.5" />
                  </Button>
                )}
              </div>
            )}
          </div>

          {!isCreated ? (
            /* Empty state */
            <div className="flex flex-col items-center justify-center gap-4 py-10 text-center">
              <Lottie animationData={explorerAnimation} className="mb-1 h-24 w-24" loop autoplay />
              <div>
                <h2 className="text-base font-semibold text-heading">{t('page.noWalletTitle')}</h2>
                <p className="mt-1 max-w-xs text-sm text-muted-foreground">{t('page.noWalletDesc')}</p>
              </div>
              {error && <p className="text-sm text-destructive">{error}</p>}
              <div className="w-full max-w-xs">
                <WalletPasswordFields
                  password={walletPassword}
                  confirmation={walletPasswordConfirm}
                  onPasswordChange={setWalletPassword}
                  onConfirmationChange={setWalletPasswordConfirm}
                  disabled={isLoading}
                />
              </div>
              {securityError && <p className="text-xs text-destructive">{securityError}</p>}
              <ActionButton
                variant="filled"
                onClick={handleCreate}
                disabled={isLoading}
                className="w-full max-w-xs"
                icon={
                  isLoading ? (
                    <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Plus className="h-4 w-4" aria-hidden="true" />
                  )
                }
              >
                {t('page.createWallet')}
              </ActionButton>
            </div>
          ) : (
            <div className="max-w-lg mx-auto">
              {/* Weak encryption banner */}
              {weakEncryption && (
                <div className="flex items-center gap-2 px-3 py-2 mb-4 bg-muted rounded-lg border border-border">
                  <AlertTriangle className="h-3.5 w-3.5 text-warning shrink-0" aria-hidden="true" />
                  <p className="text-xs text-muted-foreground">{t('recovery.weakEncryption')}</p>
                </div>
              )}

              <AccountPanel
                balance={balance}
                address={address}
                receiving={view.kind === 'receive'}
                onSend={showSend}
                onSwap={showSwap}
                onReceive={toggleReceive}
                t={t}
              />

              <WalletReserveKeys key={address} passwordProtected={passwordProtected} transactions={transactions} />
              <WalletOverviewTabs
                key={`${address}:${sessionRevision}`}
                transactions={transactions}
                onSelect={showTransaction}
                onSelectNft={openNft}
                assetRefresh={assetRefresh}
              />
            </div>
          )}
        </div>
      </div>
      {selectedNft && <WalletNftDetail nft={selectedNft} onBack={closeNft} />}
    </div>
  )
}

export default memo(WalletPage)

// ── Account panel ────────────────────────────────────────────────────────────

interface AccountPanelProps {
  balance: string
  address: string
  receiving: boolean
  onSend: () => void
  onSwap: () => void
  onReceive: () => void
  t: ReturnType<typeof useTranslation>['t']
}

function AccountPanel({ balance, address, receiving, onSend, onSwap, onReceive, t }: AccountPanelProps) {
  const actionClassName = 'w-auto min-w-20 gap-1 rounded-xl px-3 py-2'
  const receiveAction = useRef<HTMLButtonElement>(null)

  return (
    <div className="mb-2 space-y-3">
      <WalletReceiveTransition
        address={address}
        receiving={receiving}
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
          />
        }
      />

      <div className="mx-auto grid w-fit grid-cols-3 gap-2">
        <ActionTile
          className={actionClassName}
          icon={<ArrowUp className="size-5" strokeWidth={2.5} />}
          label={t('tabs.send')}
          onClick={onSend}
        />
        <ActionTile
          ref={receiveAction}
          className={actionClassName}
          icon={<ArrowDown className="size-5" strokeWidth={2.5} />}
          label={t('tabs.receive')}
          aria-expanded={receiving}
          onClick={onReceive}
        />
        <ActionTile
          className={actionClassName}
          icon={<SwapIcon className="size-5" />}
          label={t('tabs.swap')}
          onClick={onSwap}
        />
      </div>
    </div>
  )
}
