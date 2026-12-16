/**
 * Wallet page at ton://wallet.
 * Layout: balance + action buttons always visible, transaction history below.
 * Send/Receive triggered via action buttons as inline views.
 */

import { errorMessage } from '@shared/errors'
import { useEffect, useRef, useState, useCallback, memo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { RefreshCw, Plus, LoaderCircle, AlertTriangle, ArrowLeft } from 'lucide-react'
import Lottie from 'lottie-react'
import explorerAnimation from '@/assets/explorer.json'
import { Button } from '@/components/ui/button'
import { AppIcon } from '@/components/ui/AppIcon'
import { takeCreatedWalletBackup, useWalletStore } from '../store'
import { cn } from '@/lib/utils'
import { SendForm } from './SendForm'
import { SwapForm, SwapSettingsButton } from './SwapForm'
import { WalletBalancePanel } from './ReceivePanel'
import { WalletOverviewTabs } from './TransactionList'
import { WalletNftDetail } from './WalletNftDetail'
import { TransactionDetailView } from './TransactionDetailView'
import { useWalletContentView } from './wallet-view-state'
import { ActionButton } from '@/components/ui/ios/ActionButton'
import { UI_COPY_FEEDBACK_MS } from '@shared/constants'
import { useTranslation } from 'react-i18next'
import { WalletPasswordFields } from './WalletPasswordFields'
import { WalletSecurityScreen } from './WalletSecurityScreen'
import { WalletBackupChallenge } from './WalletBackupChallenge'
import { copySensitiveText } from '../sensitive-clipboard'
import { WalletRecoveryScreen } from './WalletRecoveryScreen'
import { walletClient } from '../client'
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
  const content = useWalletContentView()
  const { wallet, scope, view, selectedTransaction, swapSettingsOpen, showSwapSettings } = content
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
    sessionRevision,
  } = wallet
  const {
    decryptFailed,
    weakEncryption,
    create,
    importWallet,
    discoverAccounts,
    markBackupVerified,
    createBackupChallenge,
    exportMnemonic,
    lock,
  } = useWalletStore(
    useShallow((s) => ({
      decryptFailed: s.decryptFailed,
      weakEncryption: s.weakEncryption,
      create: s.create,
      importWallet: s.importWallet,
      discoverAccounts: s.discoverAccounts,
      markBackupVerified: s.markBackupVerified,
      createBackupChallenge: s.createBackupChallenge,
      exportMnemonic: s.exportMnemonic,
      lock: s.lock,
    }))
  )
  const navigateActiveTab = useNavigateActiveBrowserTab()
  const [newMnemonic, setNewMnemonic] = useState<string[] | null>(null)
  const [copied, setCopied] = useState(false)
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
  const [recoveryView, setRecoveryView] = useState<'closed' | 'forgot' | 'recover'>('closed')
  const mnemonicTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pendingBackupPasswordRef = useRef<string | undefined>(undefined)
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
      setSecurityError(t('accounts.newPasswordRequired'))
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
  }, [create, openBackupPhrase, t, walletPassword, walletPasswordConfirm])
  const finishUnlock = useCallback(
    async (password: string) => {
      const { backupVerified, sessionRevision } = useWalletStore.getState()
      if (!backupVerified) {
        openBackupPhrase(password, await exportMnemonic(password), sessionRevision)
      } else {
        setWalletPassword('')
        setWalletPasswordConfirm('')
      }
    },
    [exportMnemonic, openBackupPhrase]
  )

  const handleUnlock = useCallback(async () => {
    setSecurityError(null)
    const password = walletPassword
    try {
      if (accounts.needsPreviousPassword && previousPassword) await unlock(password, previousPassword)
      else await unlock(password)
      setPreviousPassword('')
      await finishUnlock(password)
    } catch (err) {
      setSecurityError(errorMessage(err))
    }
  }, [accounts.needsPreviousPassword, finishUnlock, previousPassword, unlock, walletPassword])
  const handlePasswordSetup = useCallback(async () => {
    if (walletPassword.length < 10 || walletPassword !== walletPasswordConfirm) {
      setSecurityError(t('accounts.newPasswordRequired'))
      return
    }
    const password = walletPassword
    try {
      await setupPassword(password)
      await finishUnlock(password)
    } catch (err) {
      setSecurityError(errorMessage(err))
    }
  }, [finishUnlock, setupPassword, t, walletPassword, walletPasswordConfirm])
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

  if (isLoading && !isCreated && !decryptFailed && recoveryView !== 'recover') {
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

  if (recoveryView === 'forgot') {
    return (
      <WalletForgotPasswordScreen
        onRecover={() => {
          setWalletPassword('')
          setRecoveryView('recover')
        }}
        onBack={() => setRecoveryView('closed')}
      />
    )
  }

  if (decryptFailed || recoveryView === 'recover') {
    return (
      <WalletRecoveryScreen
        walletId={accounts.activeId ?? undefined}
        isLoading={isLoading}
        resetSharedPassword={accounts.passwordShared}
        discoverAccounts={discoverAccounts}
        importWallet={importWallet}
        onComplete={() => {
          setRecoveryView('closed')
          setWalletPassword('')
          setWalletPasswordConfirm('')
        }}
        onBack={recoveryView === 'recover' ? () => setRecoveryView('closed') : undefined}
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
        onForgotPassword={!needsPasswordSetup ? () => setRecoveryView('forgot') : undefined}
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
    return (
      <div className="h-full bg-background-secondary overflow-auto" style={{ fontFamily: 'Inter, sans-serif' }}>
        <div className="p-5 max-w-md mx-auto">
          <div className="mb-4 flex items-center justify-between">
            <Button type="button" variant="glass" size="sm" className="gap-1.5" onClick={content.goBack}>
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
              key={scope}
              balance={balance}
              settingsOpen={swapSettingsOpen}
              onCloseSettings={() => showSwapSettings(false)}
            />
          )}
          {view.kind === 'transaction' && selectedTransaction && (
            <TransactionDetailView transaction={selectedTransaction} selfAddress={address} onBack={content.goBack} />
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
                  onClick={content.refresh}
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
                    title={t('page.lock', { defaultValue: 'Lock wallet' })}
                    aria-label={t('page.lock', { defaultValue: 'Lock wallet' })}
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

              <WalletBalancePanel {...content.balancePanel} />

              <WalletReserveKeys key={address} passwordProtected={passwordProtected} transactions={transactions} />
              <WalletOverviewTabs {...content.overviewTabs} key={scope} />
            </div>
          )}
        </div>
      </div>
      {selectedNft && (
        <WalletNftDetail
          nft={selectedNft}
          onTransferred={() => {
            closeNft()
            content.refresh()
          }}
          onBack={closeNft}
        />
      )}
    </div>
  )
}

export default memo(WalletPage)
