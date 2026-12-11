import { errorMessage } from '@shared/errors'
import { useState, useCallback, useEffect, useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { TON_WALLET_PAGE, UI_COPY_FEEDBACK_MS } from '@shared/constants'
import { LoaderCircle, Upload, KeyRound, Copy, Check, AlertTriangle, Plus, X, Eye, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  discardCreatedWalletBackup,
  getWalletSessionRevision,
  stageCreatedWalletBackup,
  useWalletManagement,
} from '@/features/wallet/public'
import { cn } from '@/lib/utils'
import { WalletPasswordFields } from '@/features/wallet/components/WalletPasswordFields'
import { WalletAccountCandidates } from '@/features/wallet/components/WalletAccountCandidates'
import { copySensitiveText } from '@/features/wallet/sensitive-clipboard'
import { WalletChangePassword } from '@/features/wallet/components/WalletChangePassword'
import { WalletAddPassword } from '@/features/wallet/components/WalletAddPassword'
import { WalletSystemStorageGate } from '@/features/wallet/components/WalletSystemStorageGate'
import type { WalletAccountCandidate, WalletArchive } from '@shared/ipc-contract/wallet'
import { walletClient } from '@/features/wallet/client'
import { useUIStore } from '@/features/settings/ui-store'
import { useOpenOrSwitchBrowserTab } from '@/features/browser/navigation'
import { Input } from '@/components/ui/input'
import { SettingRow } from '../shared/SettingRow'
import { GroupHeader } from '../shared/GroupHeader'

const MNEMONIC_CLEAR_TIMEOUT = 60_000
type ManagementAction = 'recovery' | 'password' | 'import' | 'delete' | 'create' | 'restore'

export function WalletManagementPanel({ autoLock }: { autoLock?: ReactNode }) {
  const { accounts } = useWalletManagement()
  return <WalletManagementActions key={accounts?.activeId ?? 'legacy'} autoLock={autoLock} />
}

function WalletManagementActions({ autoLock }: { autoLock?: ReactNode }) {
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
    sessionRevision,
    isLoading,
  } = useWalletManagement()
  const [words, setWords] = useState<string[] | null>(null)
  const [revealedSession, setRevealedSession] = useState<number | null>(null)
  const isRevealed = Boolean(words && revealedSession === sessionRevision)
  const revealRequest = useRef(0)
  const [copied, setCopied] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)
  const [exportLoading, setExportLoading] = useState(false)
  const [activeAction, setActiveAction] = useState<ManagementAction | null>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const dialogTitle = useRef<HTMLHeadingElement>(null)
  const dialogOpen = activeAction !== null
  useEffect(() => {
    const element = dialog.current
    if (dialogOpen && !element?.open) element?.showModal()
    if (!dialogOpen && element?.open) element.close()
  }, [dialogOpen])
  useEffect(() => {
    if (activeAction) dialogTitle.current?.focus()
  }, [activeAction])
  useEffect(
    () => () => {
      revealRequest.current++
    },
    []
  )
  const openOrSwitchToTab = useOpenOrSwitchBrowserTab()
  const activeProfile = accounts?.profiles.find(({ id }) => id === accounts.activeId)
  const [targetId, setTargetId] = useState<string | null>(null)
  const targetProfile = accounts?.profiles.find(({ id }) => id === targetId)
  const targetLabel = targetProfile?.name ?? t('accounts.defaultName', { number: targetProfile?.number ?? 1 })
  const targetAddress = targetProfile?.address
  const recovering = activeAction === 'import' && targetId !== null
  const usesExistingPassword = !recovering && Boolean(isCreated || activeProfile)
  const walletPasswordLabel = recovering
    ? t('accounts.newPassword', { defaultValue: 'New Wallet password' })
    : usesExistingPassword
      ? t('accounts.currentPassword')
      : undefined
  const [editingId, setEditingId] = useState<string | null>(null)
  const [renameError, setRenameError] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [profileError, setProfileError] = useState<string | null>(null)
  const [renaming, setRenaming] = useState(false)
  const [switching, setSwitching] = useState(false)
  const [switchError, setSwitchError] = useState<string | null>(null)
  const [importInput, setImportInput] = useState('')
  const [importError, setImportError] = useState<string | null>(null)
  const [archives, setArchives] = useState<WalletArchive[] | null>(null)
  const [restoringArchive, setRestoringArchive] = useState<WalletArchive | null>(null)
  const [archivePassword, setArchivePassword] = useState('')
  const [restorePassword, setRestorePassword] = useState('')
  const [archiveBusy, setArchiveBusy] = useState(false)
  const [archiveError, setArchiveError] = useState<string | null>(null)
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
    if (!words || revealedSession !== sessionRevision) return
    void walletClient.setSensitiveDisplay(true)
    const timer = setTimeout(() => setWords(null), MNEMONIC_CLEAR_TIMEOUT)
    return () => {
      clearTimeout(timer)
      words.fill('')
      void walletClient.setSensitiveDisplay(false)
    }
  }, [words, revealedSession, sessionRevision])

  const handleDelete = useCallback(async () => {
    if (!targetId) return
    setDeleteLoading(true)
    setDeleteError(null)
    try {
      await deleteWallet(deletePassword, targetId)
      setDeletePassword('')
      setTargetId(null)
      setActiveAction(null)
    } catch (error) {
      setDeleteError(errorMessage(error))
      setDeletePassword('')
    } finally {
      setDeleteLoading(false)
    }
  }, [deletePassword, deleteWallet, targetId])

  const handleReveal = useCallback(async () => {
    if (!targetId) return
    if (isRevealed) {
      setWords(null)
      setWalletPassword('')
      return
    }
    const request = ++revealRequest.current
    setExportLoading(true)
    setExportError(null)
    try {
      const mnemonic = await exportMnemonic(walletPassword || undefined, targetId)
      if (request !== revealRequest.current || sessionRevision !== getWalletSessionRevision()) {
        mnemonic.fill('')
        return
      }
      setRevealedSession(sessionRevision)
      setWords(mnemonic)
      setWalletPassword('')
    } catch (err) {
      if (request === revealRequest.current) setExportError(errorMessage(err))
    } finally {
      if (request === revealRequest.current) setExportLoading(false)
    }
  }, [isRevealed, exportMnemonic, walletPassword, targetId, sessionRevision])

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
    revealRequest.current++
    setExportLoading(false)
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
  }, [])

  const resetDelete = useCallback(() => {
    setDeletePassword('')
    setDeleteError(null)
  }, [])

  const changeAction = useCallback(
    (action: ManagementAction | null) => {
      resetRecovery()
      resetImport()
      resetDelete()
      setProfileError(null)
      setActiveAction(action)
      setTargetId(null)
      if (action === null) {
        setRestoringArchive(null)
        setArchivePassword('')
        setRestorePassword('')
        setArchiveError(null)
      }
    },
    [resetDelete, resetImport, resetRecovery]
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
    setImportError(null)
    try {
      if (recovering && targetId) await importWallet(parsed, importPassword, selectedAccount.version, targetId)
      else await importWallet(parsed, importPassword, selectedAccount.version, true)
      changeAction(null)
    } catch (err) {
      const message = errorMessage(err)
      setImportError(message)
    }
  }, [
    importInput,
    targetId,
    recovering,
    importWallet,
    discoverAccounts,
    t,
    importPassword,
    importPasswordConfirm,
    usesExistingPassword,
    accountCandidates.length,
    selectedAccount,
    changeAction,
  ])

  const createReady = importPassword.length >= 10 && (usesExistingPassword || importPassword === importPasswordConfirm)

  const handleCreate = async () => {
    setProfileError(null)
    try {
      const backup = await create({ password: importPassword, additional: true })
      stageCreatedWalletBackup(backup, importPassword)
      changeAction(null)
      await openOrSwitchToTab(TON_WALLET_PAGE)
    } catch (error) {
      discardCreatedWalletBackup()
      setProfileError(errorMessage(error))
    }
  }

  const cancelRename = () => {
    setEditingId(null)
    setRenameDraft('')
    setRenameError(null)
  }

  const handleRename = async (id: string) => {
    const nextName = renameDraft.trim()
    if (renaming || !nextName) return
    setRenaming(true)
    setRenameError(null)
    try {
      await renameAccount(id, nextName)
      cancelRename()
    } catch (error) {
      setRenameError(errorMessage(error))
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

  useEffect(() => {
    if (systemStorageBlocked) return
    let current = true
    void walletClient.listArchives().then(
      (items) => {
        if (current) setArchives(items)
      },
      (error) => {
        if (current) setArchiveError(errorMessage(error))
      }
    )
    return () => {
      current = false
    }
  }, [systemStorageBlocked])

  useEffect(() => {
    if (!walletManagementIntent) return
    setWalletManagementIntent(null)
    changeAction('import')
    if (walletManagementIntent === 'recover' && accounts?.activeId) {
      setTargetId(accounts.activeId)
    }
  }, [accounts?.activeId, changeAction, setWalletManagementIntent, walletManagementIntent])

  const removeArchiveRow = (archive: WalletArchive) => {
    setArchives(
      (items) =>
        items?.filter((item) => item.archiveId !== archive.archiveId || item.walletId !== archive.walletId) ?? null
    )
  }

  const handleDeleteArchive = async (archive: WalletArchive) => {
    setArchiveBusy(true)
    setArchiveError(null)
    try {
      await walletClient.deleteArchive(archive)
      removeArchiveRow(archive)
    } catch (error) {
      setArchiveError(errorMessage(error))
    } finally {
      setArchiveBusy(false)
    }
  }

  const handleRestoreArchive = async () => {
    if (!restoringArchive) return
    setArchiveBusy(true)
    setArchiveError(null)
    try {
      await walletClient.restoreArchive(restoringArchive, archivePassword || undefined, restorePassword)
      removeArchiveRow(restoringArchive)
      changeAction(null)
    } catch (error) {
      setArchiveError(errorMessage(error))
    } finally {
      setArchiveBusy(false)
      setArchivePassword('')
      setRestorePassword('')
    }
  }

  const dialogTitles: Record<ManagementAction, string> = {
    recovery: t('export.title'),
    delete: t('accounts.deleteNamed', { name: targetLabel }),
    create: t('accounts.create'),
    import: t(recovering ? 'accounts.recover' : 'import.title'),
    password: t('settings.management.passwordTitle', { defaultValue: 'Wallet password' }),
    restore: t('accounts.restore'),
  }
  const dialogBusy = isLoading || deleteLoading || exportLoading || renaming || archiveBusy

  const openWalletAction = (walletId: string, action: 'recovery' | 'delete') => {
    changeAction(action)
    cancelRename()
    setTargetId(walletId)
  }

  return (
    <div className="mt-4 space-y-4">
      {systemStorageBlocked && <WalletSystemStorageGate variant="settings" />}
      {(!systemStorageBlocked || Boolean(accounts?.profiles.length)) && (
        <div>
          <GroupHeader
            title={t('accounts.title')}
            actions={
              !systemStorageBlocked && (
                <div className="ml-auto flex flex-wrap justify-end gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={switching || isLoading}
                    aria-haspopup="dialog"
                    onClick={() => changeAction('create')}
                  >
                    <Plus className="mr-1.5 size-4" aria-hidden="true" />
                    {t('accounts.create')}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={switching || isLoading}
                    aria-haspopup="dialog"
                    onClick={() => changeAction('import')}
                  >
                    <Upload className="mr-1.5 size-4" aria-hidden="true" />
                    {t('import.title')}
                  </Button>
                </div>
              )
            }
          />

          {((accounts?.profiles.length ?? 0) > 0 || Boolean(archives?.length) || archiveError || switchError) && (
            <div className="settings-group px-4">
              {accounts?.profiles.map(({ id, name, number, address }, index) => {
                const active = id === accounts.activeId
                const label = name ?? t('accounts.defaultName', { number: number ?? index + 1 })
                return (
                  <SettingRow
                    key={id}
                    label={label}
                    labelContent={
                      editingId === id ? (
                        <form
                          className="min-w-0 space-y-1"
                          onSubmit={(event) => {
                            event.preventDefault()
                            void handleRename(id)
                          }}
                        >
                          <div className="flex min-w-0 items-center gap-1">
                            <Input
                              autoFocus
                              value={renameDraft}
                              maxLength={48}
                              aria-label={t('accounts.name')}
                              onChange={(event) => {
                                setRenameDraft(event.target.value)
                                setRenameError(null)
                              }}
                              onKeyDown={(event) => {
                                if (event.key === 'Escape' && !renaming) {
                                  event.preventDefault()
                                  cancelRename()
                                }
                              }}
                              disabled={renaming}
                              className="h-8 min-w-0"
                            />
                            <Button
                              type="submit"
                              variant="ghost"
                              size="icon"
                              className="size-8 shrink-0"
                              aria-label={t('common:buttons.save')}
                              disabled={renaming || !renameDraft.trim()}
                            >
                              <Check className="size-4" aria-hidden="true" />
                            </Button>
                          </div>
                          {renameError && (
                            <p role="alert" className="text-xs text-destructive">
                              {renameError}
                            </p>
                          )}
                        </form>
                      ) : (
                        <button
                          type="button"
                          title={t('accounts.rename')}
                          className="block max-w-full truncate rounded-sm text-left text-[15px] font-medium text-card-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                          disabled={renaming || isLoading || switching}
                          onClick={() => {
                            setEditingId(id)
                            setRenameDraft(label)
                            setRenameError(null)
                          }}
                        >
                          {label}
                        </button>
                      )
                    }
                    description={address ? `${address.slice(0, 5)}…${address.slice(-4)}` : undefined}
                  >
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      {active && accounts.profiles.length > 1 && (
                        <span className="text-xs font-medium text-muted-foreground">{t('accounts.activeStatus')}</span>
                      )}
                      {!active && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={switching || isLoading || renaming}
                          aria-label={t('accounts.useNamedWallet', { name: label })}
                          onClick={() => void handleSelect(id)}
                        >
                          {t('accounts.useWallet')}
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-haspopup="dialog"
                        aria-controls="wallet-settings-dialog"
                        aria-label={t('accounts.phraseForWallet', {
                          defaultValue: 'Recovery phrase for {{name}}',
                          name: label,
                        })}
                        title={t('export.title')}
                        disabled={switching || isLoading || renaming || systemStorageBlocked}
                        onClick={() => openWalletAction(id, 'recovery')}
                      >
                        <Eye className="size-4 shrink-0" aria-hidden="true" />
                        <span className="ml-1 hidden md:inline">
                          {t('accounts.phrase', { defaultValue: 'Phrase' })}
                        </span>
                      </Button>
                      <Button
                        type="button"
                        variant="destructive"
                        size="sm"
                        aria-haspopup="dialog"
                        aria-controls="wallet-settings-dialog"
                        aria-label={t('accounts.deleteNamed', { name: label })}
                        title={t('delete.button')}
                        disabled={switching || isLoading || renaming || systemStorageBlocked}
                        onClick={() => openWalletAction(id, 'delete')}
                      >
                        <Trash2 className="size-4 shrink-0" aria-hidden="true" />
                        <span className="ml-1 hidden md:inline">{t('delete.button')}</span>
                      </Button>
                    </div>
                  </SettingRow>
                )
              })}
              {archives?.map((archive) => (
                <SettingRow
                  key={`${archive.walletId}/${archive.archiveId}`}
                  label={
                    archive.address
                      ? `${archive.address.slice(0, 5)}…${archive.address.slice(-4)}`
                      : t('accounts.walletToRestore')
                  }
                  description={t('accounts.walletToRestoreDate', {
                    date: new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(archive.date),
                  })}
                >
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={archiveBusy}
                      aria-haspopup="dialog"
                      onClick={() => {
                        changeAction('restore')
                        setRestoringArchive(archive)
                        setArchiveError(null)
                        setArchivePassword('')
                        setRestorePassword('')
                      }}
                    >
                      {t('accounts.restore')}
                    </Button>
                    <Button
                      type="button"
                      variant="destructive"
                      size="sm"
                      disabled={archiveBusy}
                      aria-label={t('accounts.deleteNamed', { name: archive.address || t('accounts.walletToRestore') })}
                      title={t('delete.button')}
                      onClick={() => void handleDeleteArchive(archive)}
                    >
                      <Trash2 className="size-4 shrink-0" aria-hidden="true" />
                      <span className="ml-1 hidden md:inline">{t('delete.button')}</span>
                    </Button>
                  </div>
                </SettingRow>
              ))}
              {activeAction !== 'restore' && archiveError && (
                <p role="alert" className="py-2 text-xs text-destructive">
                  {archiveError}
                </p>
              )}
              {switchError && (
                <p role="alert" className="py-2 text-xs text-destructive">
                  {switchError}
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {(!systemStorageBlocked || autoLock) && (
        <div>
          <GroupHeader title={t('accounts.securityTitle', { defaultValue: 'Wallet security' })} />
          <div className="settings-group px-4">
            {isCreated && !systemStorageBlocked && (
              <SettingRow
                label={dialogTitles.password}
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
                  aria-haspopup="dialog"
                  onClick={() => changeAction('password')}
                >
                  <KeyRound className="mr-1.5 size-4" aria-hidden="true" />
                  {passwordProtected
                    ? t('settings.management.change', { defaultValue: 'Change' })
                    : t('settings.management.add', { defaultValue: 'Add' })}
                </Button>
              </SettingRow>
            )}
            {autoLock}
          </div>
        </div>
      )}

      <dialog
        ref={dialog}
        id="wallet-settings-dialog"
        aria-labelledby="wallet-settings-dialog-title"
        onCancel={(event) => {
          event.preventDefault()
          if (!dialogBusy) changeAction(null)
        }}
        className="m-auto max-h-[85vh] w-[90vw] max-w-lg flex-col overflow-hidden rounded-2xl border border-border bg-card p-0 text-foreground shadow-xl backdrop:bg-scrim/55 open:flex"
      >
        {activeAction && (
          <>
            <header className="flex shrink-0 items-start gap-2 border-b border-border-subtle px-5 py-4">
              <div className="min-w-0 flex-1">
                <h2
                  ref={dialogTitle}
                  id="wallet-settings-dialog-title"
                  tabIndex={-1}
                  className="text-base font-semibold text-heading outline-hidden"
                >
                  {dialogTitles[activeAction]}
                </h2>
                {targetProfile && (
                  <p className="mt-1 break-all text-xs text-muted-foreground">
                    {activeAction !== 'delete' && targetLabel}
                    {activeAction !== 'delete' && targetAddress ? ' · ' : ''}
                    {targetAddress}
                  </p>
                )}
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-8 shrink-0"
                aria-label={t('common:buttons.close')}
                disabled={dialogBusy}
                onClick={() => changeAction(null)}
              >
                <X className="size-4" aria-hidden="true" />
              </Button>
            </header>
            <div className="min-h-0 overflow-y-auto px-5 py-4">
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
                <div id="wallet-import-panel">
                  {' '}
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
                          ? t('accounts.find', { defaultValue: 'Find wallet accounts' })
                          : t(recovering ? 'accounts.recover' : 'import.title')}
                    </Button>
                    {importError && (
                      <p role="alert" className="text-xs text-destructive">
                        {importError}
                      </p>
                    )}
                  </div>
                </div>
              )}
              {activeAction === 'recovery' && targetProfile && (
                <div id="wallet-recovery-panel" className="space-y-3">
                  {!isRevealed ? (
                    <form
                      className="space-y-3"
                      onSubmit={(event) => {
                        event.preventDefault()
                        void handleReveal()
                      }}
                    >
                      {(passwordProtected || accounts?.passwordShared || targetId !== accounts?.activeId) && (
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
                        disabled={
                          exportLoading ||
                          ((passwordProtected || accounts?.passwordShared || targetId !== accounts?.activeId) &&
                            walletPassword.length < 10)
                        }
                      >
                        {exportLoading && (
                          <LoaderCircle className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        )}
                        {t('export.showButton')}
                      </Button>
                      {exportError && (
                        <p role="alert" className="text-xs text-destructive">
                          {exportError}
                        </p>
                      )}
                    </form>
                  ) : (
                    isRevealed &&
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
              {activeAction === 'delete' && targetProfile && (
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
                  </div>
                  {deleteError && (
                    <p role="alert" className="text-xs text-destructive">
                      {deleteError}
                    </p>
                  )}
                </form>
              )}
              {activeAction === 'password' && (passwordProtected ? <WalletChangePassword /> : <WalletAddPassword />)}
              {activeAction === 'restore' && restoringArchive && (
                <form
                  className="space-y-3 py-4"
                  onSubmit={(event) => {
                    event.preventDefault()
                    if (!archiveBusy && restorePassword.length >= 10) void handleRestoreArchive()
                  }}
                >
                  <p className="text-sm text-foreground">{restoringArchive.address}</p>
                  <WalletPasswordFields
                    password={archivePassword}
                    onPasswordChange={setArchivePassword}
                    passwordLabel={t('accounts.archivePassword', { defaultValue: 'Password used when archiving' })}
                    existing
                    disabled={archiveBusy}
                  />
                  <WalletPasswordFields
                    password={restorePassword}
                    onPasswordChange={setRestorePassword}
                    passwordLabel={
                      isCreated
                        ? t('accounts.currentPassword')
                        : t('accounts.newPassword', { defaultValue: 'New Wallet password' })
                    }
                    existing={isCreated}
                    disabled={archiveBusy}
                  />
                  <Button type="submit" disabled={archiveBusy || restorePassword.length < 10}>
                    {t('accounts.restore', { defaultValue: 'Restore' })}
                  </Button>
                </form>
              )}
              {activeAction === 'restore' && archiveError && (
                <p role="alert" className="pt-2 text-xs text-destructive">
                  {archiveError}
                </p>
              )}
            </div>
          </>
        )}
      </dialog>
    </div>
  )
}
