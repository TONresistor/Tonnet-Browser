import { useRef, useState } from 'react'
import { LoaderCircle, Upload, AlertTriangle, ArrowLeft } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '@shared/errors'
import type { WalletAccountCandidate, WalletImportTarget } from '@shared/ipc-contract/wallet'
import { AppIcon } from '@/components/ui/AppIcon'
import { ActionButton } from '@/components/ui/ios/ActionButton'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { useWalletStore } from '../store'
import { WalletAccountCandidates } from './WalletAccountCandidates'
import { WalletPasswordFields } from './WalletPasswordFields'

type ImportActions = Pick<
  ReturnType<typeof useWalletStore.getState>,
  'discoverAccounts' | 'importWallet' | 'isLoading'
> & {
  onComplete: () => void
}

function importArgument(target: WalletImportTarget): true | string | undefined {
  switch (target.kind) {
    case 'primary':
      return undefined
    case 'add':
      return true
    case 'recover':
      return target.walletId
  }
}

type WalletImportFormProps = ImportActions & {
  target: WalletImportTarget
  existingPassword?: boolean
  compact?: boolean
  resetSharedPassword?: boolean
}

export function WalletImportForm({
  target,
  existingPassword = false,
  compact,
  resetSharedPassword,
  isLoading,
  discoverAccounts,
  importWallet,
  onComplete,
}: WalletImportFormProps) {
  const { t } = useTranslation('wallet')
  const [phrase, setPhrase] = useState('')
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [candidates, setCandidates] = useState<WalletAccountCandidate[]>([])
  const [selected, setSelected] = useState<WalletAccountCandidate | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [discovering, setDiscovering] = useState(false)
  const discovery = useRef(0)
  const words = phrase.split(/[\s,]+/).filter(Boolean)
  const validCount = words.length === 24
  const existing = target.kind === 'add' && existingPassword
  const passwordLabel =
    target.kind !== 'add' ? t('accounts.newPassword') : existing ? t('accounts.currentPassword') : undefined

  function changePhrase(value: string) {
    discovery.current++
    setDiscovering(false)
    setPhrase(value)
    setCandidates([])
    setSelected(null)
    setError(null)
  }

  async function submit() {
    if (isLoading || discovering || !validCount) return
    setError(null)
    if (!candidates.length) {
      const request = ++discovery.current
      setDiscovering(true)
      try {
        const accounts = await discoverAccounts(words)
        if (request === discovery.current) setCandidates(accounts)
      } catch (err) {
        if (request === discovery.current) setError(errorMessage(err))
      } finally {
        if (request === discovery.current) setDiscovering(false)
      }
      return
    }
    if (!selected) {
      setError(t('accounts.selectToImport'))
      return
    }
    if (password.length < 10 || (!existing && password !== confirmation)) {
      setError(t(existing ? 'accounts.currentPassword' : 'accounts.newPasswordRequired'))
      return
    }
    try {
      await importWallet(words, password, selected.version, importArgument(target))
      onComplete()
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  const passwordFields = (
    <WalletPasswordFields
      password={password}
      confirmation={confirmation}
      onPasswordChange={(value) => {
        setPassword(value)
        setError(null)
      }}
      onConfirmationChange={
        existing
          ? undefined
          : (value) => {
              setConfirmation(value)
              setError(null)
            }
      }
      existing={existing}
      passwordLabel={passwordLabel}
      disabled={isLoading}
    />
  )
  const count = (
    <span className={cn('block text-xs', validCount ? 'text-success' : 'text-muted-foreground')}>
      {t('import.wordCount', { count: words.length })}
    </span>
  )
  const disabled = isLoading || discovering || !validCount
  const icon =
    isLoading || discovering ? (
      <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
    ) : (
      <Upload className="h-4 w-4" aria-hidden="true" />
    )
  const label = isLoading
    ? t('import.importing')
    : !candidates.length
      ? t('accounts.find')
      : t(target.kind === 'add' ? 'import.title' : 'accounts.recover')

  return (
    <div className="space-y-3">
      {compact && passwordFields}
      <textarea
        className={cn(
          'h-24 w-full resize-none rounded-lg border bg-background p-3 text-sm text-foreground',
          'placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring'
        )}
        placeholder={t('import.placeholder')}
        value={phrase}
        onChange={(event) => changePhrase(event.target.value)}
        disabled={isLoading}
        spellCheck={false}
        autoComplete="off"
      />
      {!compact && count}
      {resetSharedPassword && <p className="text-sm text-muted-foreground">{t('accounts.resetPasswordImpact')}</p>}
      {!compact && passwordFields}
      <WalletAccountCandidates
        candidates={candidates}
        selected={selected}
        onSelect={(candidate) => {
          setSelected(candidate)
          setError(null)
        }}
      />
      {compact && count}
      {compact ? (
        <Button type="button" onClick={submit} disabled={disabled} className="w-full gap-2">
          {icon}
          {label}
        </Button>
      ) : (
        <ActionButton variant="filled" onClick={submit} disabled={disabled} className="w-full" icon={icon}>
          {label}
        </ActionButton>
      )}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}

export function WalletRecoveryScreen({
  walletId,
  onBack,
  ...form
}: ImportActions & {
  walletId?: string
  resetSharedPassword?: boolean
  onBack?: () => void
}) {
  const { t } = useTranslation('wallet')
  return (
    <div className="h-full bg-background-secondary overflow-auto" style={{ fontFamily: 'Inter, sans-serif' }}>
      <div className="p-8 max-w-4xl mx-auto">
        <div className="mb-8 flex items-center gap-3">
          <AppIcon name="wallet" className="h-6 w-6 text-icon" />
          <h1 className="text-xl font-semibold text-heading">{t('page.title')}</h1>
        </div>
        <div className="max-w-lg mx-auto space-y-6">
          <div className="flex items-start gap-3 p-4 bg-muted border border-border rounded-card">
            <AlertTriangle className="h-5 w-5 text-warning mt-0.5 shrink-0" aria-hidden="true" />
            <div>
              <p className="text-sm font-semibold text-heading">{t('recovery.title')}</p>
              <p className="text-xs text-muted-foreground mt-1">{t('recovery.description')}</p>
            </div>
          </div>
          <div className="space-y-3 rounded-card border border-border-subtle bg-elevation-2 p-5">
            {onBack && (
              <Button type="button" variant="glass" size="sm" onClick={onBack}>
                <ArrowLeft className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                {t('forgotPassword.backToUnlock')}
              </Button>
            )}
            <WalletImportForm
              {...form}
              target={walletId === undefined ? { kind: 'primary' } : { kind: 'recover', walletId }}
            />
          </div>
        </div>
      </div>
    </div>
  )
}
