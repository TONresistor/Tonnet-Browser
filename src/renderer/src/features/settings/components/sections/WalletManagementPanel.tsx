import { errorMessage } from '@shared/errors'
import { useState, useCallback, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { TON_WALLET_PAGE, UI_COPY_FEEDBACK_MS } from '@shared/constants'
import { LoaderCircle, Eye, EyeOff, Upload, KeyRound, Copy, Check, AlertTriangle, Trash2, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { discardCreatedWalletBackup, stageCreatedWalletBackup, useWalletManagement } from '@/features/wallet/public'
import { cn } from '@/lib/utils'
import { WalletPasswordFields } from '@/features/wallet/components/WalletPasswordFields'
import { WalletAccountCandidates } from '@/features/wallet/components/WalletAccountCandidates'
import { copySensitiveText } from '@/features/wallet/sensitive-clipboard'
import { WalletChangePassword } from '@/features/wallet/components/WalletChangePassword'
import { WalletAddPassword } from '@/features/wallet/components/WalletAddPassword'
import { WalletSystemStorageGate } from '@/features/wallet/components/WalletSystemStorageGate'
import type { WalletAccountCandidate } from '@shared/ipc-contract/wallet'
import { walletClient } from '@/features/wallet/client'
import { useUIStore } from '@/features/settings/ui-store'
import { useOpenOrSwitchBrowserTab } from '@/features/browser/navigation'
import { Input } from '@/components/ui/input'
import { SettingRow } from '../shared/SettingRow'
import { GroupHeader } from '../shared/GroupHeader'

const MNEMONIC_CLEAR_TIMEOUT = 60_000
type ManagementAction = 'recovery' | 'password' | 'import' | 'delete' | 'create' | 'rename'

export function WalletManagementPanel() {
  const { accounts } = useWalletManagement()
  return <WalletManagementActions key={accounts?.activeId ?? 'legacy'} />
}

function WalletManagementActions() {
  const { t } = useTranslation('wallet')
  const {
    isCreated,
    accounts,
    create,
    renameAccount,
    selectAccount,
    passwordProtected,
    systemStorageBlocked,
    discoverAccounts,
    importWallet,
    exportMnemonic,
    deleteWallet,
    isLoading,
  } = useWalletManagement()
  const [words, setWords] = useState<string[] | null>(null)
  const [isRevealed, setIsRevealed] = useState(false)
  const [copied, setCopied] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)
  const [exportLoading, setExportLoading] = useState(false)
  const [activeAction, setActiveAction] = useState<ManagementAction | null>(null)
  const openOrSwitchToTab = useOpenOrSwitchBrowserTab()
  const activeProfile = accounts?.profiles.find(({ id }) => id === accounts.activeId)
  const [recovering, setRecovering] = useState(false)
  const usesExistingPassword = !recovering && Boolean(isCreated || activeProfile)
  const walletPasswordLabel = recovering
    ? t('accounts.newPassword')
    : usesExistingPassword
      ? t('accounts.currentPassword')
      : undefined
  const [name, setName] = useState('')
  const [profileError, setProfileError] = useState<string | null>(null)
  const [renaming, setRenaming] = useState(false)
  const [switching, setSwitching] = useState(false)
  const [switchError, setSwitchError] = useState<string | null>(null)
  const [importInput, setImportInput] = useState('')
  const [importError, setImportError] = useState<string | null>(null)
  const [showConfirm, setShowConfirm] = useState(false)
  const [walletPassword, setWalletPassword] = useState('')
  const [importPassword, setImportPassword] = useState('')
  const [importPasswordConfirm, setImportPasswordConfirm] = useState('')
  const [accountCandidates, setAccountCandidates] = useState<WalletAccountCandidate[]>([])
  const [selectedAccount, setSelectedAccount] = useState<WalletAccountCandidate | null>(null)
  const [deletePassword, setDeletePassword] = useState('')
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [deleteLoading, setDeleteLoading] = useState(false)
  const walletManagementIntent = useUIStore((state) => state.walletManagementIntent)
  const setWalletManagementIntent = useUIStore((state) => state.setWalletManagementIntent)

  useEffect(() => {
    if (!walletManagementIntent) return
    setRecovering(walletManagementIntent === 'recover')
    setActiveAction('import')
    setWalletManagementIntent(null)
  }, [setWalletManagementIntent, walletManagementIntent])

  useEffect(() => {
    void walletClient.setSensitiveDisplay(Boolean(words))
    return () => {
      void walletClient.setSensitiveDisplay(false)
    }
  }, [words])

  const handleDelete = useCallback(async () => {
    setDeleteLoading(true)
    setDeleteError(null)
    try {
      await deleteWallet(deletePassword)
      setDeletePassword('')
      setActiveAction(null)
    } catch (error) {
      setDeleteError(errorMessage(error))
      setDeletePassword('')
    } finally {
      setDeleteLoading(false)
    }
  }, [deletePassword, deleteWallet])

  const handleReveal = useCallback(async () => {
    if (isRevealed) {
      setIsRevealed(false)
      setWords(null)
      setWalletPassword('')
      return
    }
    setExportLoading(true)
    setExportError(null)
    try {
      const mnemonic = await exportMnemonic(passwordProtected ? walletPassword : undefined)
      setWords(mnemonic)
      setIsRevealed(true)
      setWalletPassword('')
      setTimeout(() => {
        setWords(null)
        setIsRevealed(false)
      }, MNEMONIC_CLEAR_TIMEOUT)
    } catch (err) {
      setExportError(errorMessage(err))
    } finally {
      setExportLoading(false)
    }
  }, [isRevealed, exportMnemonic, passwordProtected, walletPassword])

  const handleCopy = useCallback(() => {
    if (!words) return
    void copySensitiveText(words.join(' '))
    setCopied(true)
    setTimeout(() => setCopied(false), UI_COPY_FEEDBACK_MS)
  }, [words])

  const parseWords = (text: string): string[] =>
    text
      .trim()
      .split(/[\s,]+/)
      .filter((w) => w.length > 0)
  const wordCount = parseWords(importInput).length

  const resetRecovery = useCallback(() => {
    setWords(null)
    setIsRevealed(false)
    setWalletPassword('')
    setExportError(null)
    setCopied(false)
  }, [])

  const resetImport = useCallback(() => {
    setImportInput('')
    setImportError(null)
    setImportPassword('')
    setImportPasswordConfirm('')
    setAccountCandidates([])
    setSelectedAccount(null)
    setShowConfirm(false)
  }, [])

  const resetDelete = useCallback(() => {
    setDeletePassword('')
    setDeleteError(null)
  }, [])

  const toggleAction = useCallback(
    (action: ManagementAction) => {
      const nextAction = activeAction === action ? null : action
      resetRecovery()
      resetImport()
      resetDelete()
      setRecovering(false)
      setProfileError(null)
      setName(activeProfile?.name ?? '')
      setActiveAction(nextAction)
    },
    [activeAction, activeProfile?.name, resetDelete, resetImport, resetRecovery]
  )

  const handleImport = useCallback(async () => {
    const parsed = parseWords(importInput)
    if (parsed.length !== 24) {
      setImportError(t('import.error'))
      return
    }
    if (accountCandidates.length === 0) {
      try {
        setAccountCandidates(await discoverAccounts(parsed))
      } catch (err) {
        setImportError(errorMessage(err))
      }
      return
    }
    if (!selectedAccount) {
      setImportError('Select the wallet account you want to import.')
      return
    }
    if (importPassword.length < 10 || (!usesExistingPassword && importPassword !== importPasswordConfirm)) {
      setImportError(
        usesExistingPassword
          ? t('accounts.currentPassword')
          : 'Choose and confirm an app password of at least 10 characters.'
      )
      return
    }
    if (recovering && isCreated && !showConfirm) {
      setShowConfirm(true)
      return
    }
    setImportError(null)
    setShowConfirm(false)
    try {
      if (recovering && activeProfile)
        await importWallet(parsed, importPassword, selectedAccount.version, activeProfile.id)
      else await importWallet(parsed, importPassword, selectedAccount.version, true)
      resetImport()
      setActiveAction(null)
    } catch (err) {
      const message = errorMessage(err)
      setImportError(message)
    }
  }, [
    importInput,
    activeProfile,
    isCreated,
    showConfirm,
    recovering,
    importWallet,
    discoverAccounts,
    t,
    importPassword,
    importPasswordConfirm,
    usesExistingPassword,
    accountCandidates.length,
    selectedAccount,
    resetImport,
  ])

  const createReady = importPassword.length >= 10 && (usesExistingPassword || importPassword === importPasswordConfirm)

  const handleCreate = async () => {
    setProfileError(null)
    try {
      const backup = await create({ password: importPassword, additional: true })
      stageCreatedWalletBackup(backup, importPassword)
      resetImport()
      setActiveAction(null)
      await openOrSwitchToTab(TON_WALLET_PAGE)
    } catch (error) {
      discardCreatedWalletBackup()
      setProfileError(errorMessage(error))
    }
  }

  const handleRename = async () => {
    if (!activeProfile) return
    setRenaming(true)
    setProfileError(null)
    try {
      await renameAccount(activeProfile.id, name.trim())
      setActiveAction(null)
    } catch (error) {
      setProfileError(errorMessage(error))
    } finally {
      setRenaming(false)
    }
  }

  const handleSelect = async (id: string) => {
    setSwitching(true)
    setSwitchError(null)
    try {
      await selectAccount(id)
    } catch (error) {
      setSwitchError(errorMessage(error))
    } finally {
      setSwitching(false)
    }
  }

  if (systemStorageBlocked && !accounts?.profiles.length) {
    return (
      <div className="mt-4">
        <WalletSystemStorageGate variant="settings" />
      </div>
    )
  }

  return (
    <div className="mt-4 space-y-4">
      <div>
        <GroupHeader title={t('accounts.title')} />
        <div className="settings-group px-4">
          {accounts?.profiles.map(({ id, name, number, address }, index) => {
            const active = id === accounts.activeId
            const label = name ?? t('accounts.defaultName', { number: number ?? index + 1 })
            return (
              <SettingRow
                key={id}
                label={label}
                description={address ? `${address.slice(0, 5)}…${address.slice(-4)}` : undefined}
              >
                {active ? (
                  <div className="flex items-center gap-2 sm:gap-3">
                    {accounts.profiles.length > 1 && (
                      <span className="text-xs font-medium text-muted-foreground">{t('accounts.activeStatus')}</span>
                    )}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="rounded-full"
                      disabled={switching || isLoading || systemStorageBlocked}
                      onClick={() => toggleAction('rename')}
                      aria-expanded={activeAction === 'rename'}
                      aria-controls="wallet-rename-panel"
                    >
                      {activeAction === 'rename' ? t('import.cancelButton') : t('accounts.rename')}
                    </Button>
                  </div>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="rounded-full"
                    disabled={switching || isLoading || renaming}
                    aria-label={t('accounts.useNamedWallet', { name: label })}
                    onClick={() => void handleSelect(id)}
                  >
                    {t('accounts.useWallet')}
                  </Button>
                )}
              </SettingRow>
            )
          })}
          {switchError && (
            <p role="alert" className="py-2 text-xs text-destructive">
              {switchError}
            </p>
          )}
          {systemStorageBlocked ? (
            <WalletSystemStorageGate variant="settings" />
          ) : (
            <>
              <div className="flex flex-wrap gap-2 py-3">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="rounded-full"
                  disabled={switching || isLoading}
                  onClick={() => toggleAction('create')}
                  aria-expanded={activeAction === 'create'}
                  aria-controls="wallet-create-panel"
                >
                  <Plus className="mr-1.5 size-4" aria-hidden="true" />
                  {activeAction === 'create' ? t('import.cancelButton') : t('accounts.create')}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="rounded-full"
                  disabled={switching || isLoading}
                  onClick={() => toggleAction('import')}
                  aria-expanded={activeAction === 'import'}
                  aria-controls="wallet-import-panel"
                >
                  <Upload className="mr-1.5 size-4" aria-hidden="true" />
                  {activeAction === 'import' ? t('import.cancelButton') : t('import.title')}
                </Button>
              </div>
              {activeAction === 'rename' && (
                <form
                  id="wallet-rename-panel"
                  className="space-y-3 py-4"
                  onSubmit={(event) => {
                    event.preventDefault()
                    if (!renaming && !switching && name.trim()) void handleRename()
                  }}
                >
                  <Input
                    value={name}
                    maxLength={48}
                    aria-label={t('accounts.name')}
                    onChange={(event) => setName(event.target.value)}
                  />
                  <Button type="submit" disabled={renaming || switching || !name.trim()}>
                    {t('accounts.rename')}
                  </Button>
                  {profileError && (
                    <p role="alert" className="text-xs text-destructive">
                      {profileError}
                    </p>
                  )}
                </form>
              )}
              {activeAction === 'create' && (
                <form
                  id="wallet-create-panel"
                  className="space-y-3 py-4"
                  onSubmit={(event) => {
                    event.preventDefault()
                    if (!isLoading && !switching && createReady) void handleCreate()
                  }}
                >
                  <WalletPasswordFields
                    password={importPassword}
                    confirmation={importPasswordConfirm}
                    onPasswordChange={setImportPassword}
                    onConfirmationChange={usesExistingPassword ? undefined : setImportPasswordConfirm}
                    existing={usesExistingPassword}
                    passwordLabel={walletPasswordLabel}
                    disabled={isLoading}
                  />
                  <Button type="submit" disabled={isLoading || switching || !createReady}>
                    {t('accounts.create')}
                  </Button>
                  {profileError && (
                    <p role="alert" className="text-xs text-destructive">
                      {profileError}
                    </p>
                  )}
                </form>
              )}
              {activeAction === 'import' && (
                <div id="wallet-import-panel" className="py-4">
                  {recovering && <h5 className="mb-3 text-sm font-medium text-foreground">{t('accounts.recover')}</h5>}
                  {showConfirm ? (
                    <div className="space-y-3">
                      <div className="flex items-start gap-2 rounded-lg border border-destructive/20 bg-destructive/10 p-3">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
                        <p className="text-sm text-destructive">{t('import.confirm')}</p>
                      </div>
                      <div className="flex gap-2">
                        <Button
                          type="button"
                          variant="destructive"
                          onClick={handleImport}
                          disabled={isLoading || switching}
                          className="flex-1"
                        >
                          {isLoading && <LoaderCircle className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
                          {t('import.confirmButton')}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => {
                            setShowConfirm(false)
                            setImportPassword('')
                            setImportPasswordConfirm('')
                          }}
                          className="flex-1"
                        >
                          {t('settings.management.back', { defaultValue: 'Back' })}
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <WalletPasswordFields
                        password={importPassword}
                        confirmation={importPasswordConfirm}
                        onPasswordChange={(value) => {
                          setImportPassword(value)
                          setImportError(null)
                        }}
                        onConfirmationChange={usesExistingPassword ? undefined : setImportPasswordConfirm}
                        existing={usesExistingPassword}
                        passwordLabel={walletPasswordLabel}
                        disabled={isLoading}
                      />
                      <textarea
                        className={cn(
                          'h-24 w-full resize-none rounded-lg border bg-background p-3 text-sm text-foreground',
                          'placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring'
                        )}
                        placeholder={t('import.placeholder')}
                        value={importInput}
                        onChange={(event) => {
                          setImportInput(event.target.value)
                          setImportError(null)
                          setAccountCandidates([])
                          setSelectedAccount(null)
                        }}
                        spellCheck={false}
                        autoComplete="off"
                      />
                      <WalletAccountCandidates
                        candidates={accountCandidates}
                        selected={selectedAccount}
                        onSelect={setSelectedAccount}
                      />
                      <p className={cn('text-xs', wordCount === 24 ? 'text-success' : 'text-muted-foreground')}>
                        {wordCount} words
                      </p>
                      <Button
                        type="button"
                        onClick={handleImport}
                        disabled={isLoading || switching || wordCount !== 24}
                        className="w-full"
                      >
                        {isLoading ? (
                          <LoaderCircle className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                        ) : (
                          <Upload className="mr-2 h-4 w-4" aria-hidden="true" />
                        )}
                        {isLoading
                          ? t('import.importing')
                          : accountCandidates.length === 0
                            ? 'Find wallet accounts'
                            : 'Import selected account'}
                      </Button>
                      {importError && (
                        <p role="alert" className="text-xs text-destructive">
                          {importError}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
      {isCreated && !systemStorageBlocked && (
        <div>
          <GroupHeader title={t('settings.management.accessTitle', { defaultValue: 'Access and recovery' })} />
          <div className="settings-group px-4">
            <SettingRow
              label={t('export.title')}
              description={t('settings.management.recoveryDescription', {
                defaultValue: 'View and save your 24 recovery words.',
              })}
            >
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="rounded-full"
                onClick={() => toggleAction('recovery')}
                aria-expanded={activeAction === 'recovery'}
                aria-controls="wallet-recovery-panel"
              >
                {isRevealed ? (
                  <EyeOff className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Eye className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                )}
                {activeAction === 'recovery'
                  ? isRevealed
                    ? t('export.hideButton')
                    : t('import.cancelButton')
                  : t('settings.management.view', { defaultValue: 'View' })}
              </Button>
            </SettingRow>

            {activeAction === 'recovery' && (
              <div id="wallet-recovery-panel" className="border-b border-border-subtle py-4">
                {!isRevealed ? (
                  <form
                    className="space-y-3"
                    onSubmit={(event) => {
                      event.preventDefault()
                      void handleReveal()
                    }}
                  >
                    {passwordProtected && (
                      <WalletPasswordFields
                        password={walletPassword}
                        onPasswordChange={(value) => {
                          setWalletPassword(value)
                          setExportError(null)
                        }}
                        disabled={exportLoading}
                      />
                    )}
                    <Button
                      type="submit"
                      variant="outline"
                      size="sm"
                      className="w-full"
                      disabled={exportLoading || (passwordProtected && walletPassword.length < 10)}
                    >
                      {exportLoading && <LoaderCircle className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                      {t('export.showButton')}
                    </Button>
                    {exportError && (
                      <p role="alert" className="text-xs text-destructive">
                        {exportError}
                      </p>
                    )}
                  </form>
                ) : (
                  words && (
                    <div className="space-y-3">
                      <div className="flex items-start gap-2 rounded-lg border border-warning/20 bg-warning/10 p-3">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
                        <p className="text-xs text-warning">{t('export.warning')}</p>
                      </div>
                      <div className="grid grid-cols-4 gap-2">
                        {words.map((word, index) => (
                          <div key={index} className="flex items-center gap-1.5 rounded bg-muted px-2 py-1.5 text-xs">
                            <span className="w-5 text-right text-muted-foreground">{index + 1}.</span>
                            <span className="font-mono text-foreground">{word}</span>
                          </div>
                        ))}
                      </div>
                      <Button type="button" variant="outline" size="sm" onClick={handleCopy} className="w-full">
                        {copied ? (
                          <Check className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <Copy className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        {copied ? t('export.copied') : t('receive.copyButton')}
                      </Button>
                    </div>
                  )
                )}
              </div>
            )}

            <SettingRow
              label={t('settings.management.passwordTitle', { defaultValue: 'Wallet password' })}
              description={
                passwordProtected
                  ? accounts?.passwordShared
                    ? t('accounts.sharedPasswordDescription')
                    : t('settings.management.passwordEnabled', { defaultValue: 'Password protection is enabled.' })
                  : t('settings.management.passwordOptional', {
                      defaultValue: 'Add an app password for extra protection.',
                    })
              }
            >
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="rounded-full"
                onClick={() => toggleAction('password')}
                aria-expanded={activeAction === 'password'}
                aria-controls="wallet-password-panel"
              >
                <KeyRound className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                {activeAction === 'password'
                  ? t('import.cancelButton')
                  : passwordProtected
                    ? t('settings.management.change', { defaultValue: 'Change' })
                    : t('settings.management.add', { defaultValue: 'Add' })}
              </Button>
            </SettingRow>

            {activeAction === 'password' && (
              <div id="wallet-password-panel" className="py-4">
                {passwordProtected ? <WalletChangePassword /> : <WalletAddPassword />}
              </div>
            )}
          </div>
        </div>
      )}

      {isCreated && passwordProtected && !systemStorageBlocked && (
        <div className="settings-group border-destructive/30 bg-destructive/5 px-4">
          <SettingRow
            label={t('settings.management.removeTitle', { defaultValue: 'Remove wallet from this device' })}
            description={t('delete.description')}
          >
            <Button
              type="button"
              variant="destructive"
              size="sm"
              className="rounded-full"
              onClick={() => toggleAction('delete')}
              aria-expanded={activeAction === 'delete'}
              aria-controls="wallet-delete-panel"
            >
              <Trash2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
              {activeAction === 'delete'
                ? t('import.cancelButton')
                : t('settings.management.remove', { defaultValue: 'Remove' })}
            </Button>
          </SettingRow>

          {activeAction === 'delete' && (
            <form
              id="wallet-delete-panel"
              className="space-y-3 py-4"
              onSubmit={(event) => {
                event.preventDefault()
                void handleDelete()
              }}
            >
              <p className="text-xs text-destructive">{t('delete.warning')}</p>
              <WalletPasswordFields
                password={deletePassword}
                onPasswordChange={(password) => {
                  setDeletePassword(password)
                  setDeleteError(null)
                }}
                disabled={deleteLoading}
              />
              <div className="flex gap-2">
                <Button
                  type="submit"
                  variant="destructive"
                  disabled={deleteLoading || deletePassword.length < 10}
                  className="flex-1"
                >
                  {deleteLoading && <LoaderCircle className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
                  {t('delete.button')}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => toggleAction('delete')}
                  disabled={deleteLoading}
                  className="flex-1"
                >
                  {t('import.cancelButton')}
                </Button>
              </div>
              {deleteError && (
                <p role="alert" className="text-xs text-destructive">
                  {deleteError}
                </p>
              )}
            </form>
          )}
        </div>
      )}
    </div>
  )
}
