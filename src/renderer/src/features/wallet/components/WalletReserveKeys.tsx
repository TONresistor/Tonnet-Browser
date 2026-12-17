import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CheckCircle2, ChevronRight, Clock, Fingerprint, KeyRound, ShieldCheck, X } from 'lucide-react'
import { errorMessage } from '@shared/errors'
import type { WalletTransaction } from '@shared/types'
import { Button } from '@/components/ui/button'
import { InsetGroup } from '@/components/ui/ios/InsetGroup'
import { formatTonFixed } from '@/lib/ton-utils'
import { useWalletStore } from '../store'
import { walletClient } from '../client'
import { WalletPasswordFields } from './WalletPasswordFields'

const keyFacts = [
  [KeyRound, 'reserveKeys.description', 'reserveKeys.compact.description'],
  [ShieldCheck, 'reserveKeys.unchanged', 'reserveKeys.compact.unchanged'],
  [Fingerprint, 'reserveKeys.hashes', 'reserveKeys.compact.hashes'],
] as const

export function WalletReserveKeys({
  compact = false,
  passwordProtected,
  transactions,
}: {
  compact?: boolean
  passwordProtected: boolean
  transactions: readonly WalletTransaction[]
}) {
  const { t } = useTranslation('wallet')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [submitted, setSubmitted] = useState<WalletTransaction>()
  const [open, setOpen] = useState(false)
  const [estimateResult, setEstimateResult] = useState<{ fee: string } | { error: string }>()
  const [delayed, setDelayed] = useState(false)
  const loadHistory = useWalletStore((state) => state.loadHistory)
  const confirmed = transactions.some((tx) => tx.reserveKeyHashes && tx.status === 'confirmed')
  const registration =
    transactions.find(
      (tx) => tx.reserveKeyHashes && (!submitted || tx.id === submitted.id || tx.operationId === submitted.operationId)
    ) ?? submitted
  const pendingSince = registration?.status === 'pending' ? registration.timestamp : undefined

  useEffect(() => {
    if (pendingSince === undefined) return
    const timer = setTimeout(() => setDelayed(true), Math.max(0, pendingSince + 15000 - Date.now()))
    return () => clearTimeout(timer)
  }, [pendingSince])

  async function estimate() {
    setEstimateResult(undefined)
    try {
      setEstimateResult({ fee: await walletClient.estimateReserveKeyFee() })
    } catch (reason) {
      setEstimateResult({ error: errorMessage(reason) })
    }
  }

  async function publish() {
    if (busy) return
    const enteredPassword = passwordProtected ? password : undefined
    setPassword('')
    setBusy(true)
    setDelayed(false)
    setError(undefined)
    try {
      setSubmitted(await walletClient.publishReserveKeys(enteredPassword))
    } catch (reason) {
      setError(errorMessage(reason))
    } finally {
      setBusy(false)
    }
  }

  if (submitted?.status === 'confirmed' && !submitted.operationId)
    return (
      <InsetGroup className="mb-5">
        <div role="status" className="flex items-center gap-3 px-4 py-3 text-sm">
          <CheckCircle2 className="size-5 shrink-0 text-success" />
          <span className="flex-1">{t('reserveKeys.already')}</span>
          <Button
            size="icon"
            variant="ghost"
            aria-label={t('common:buttons.close')}
            onClick={() => setSubmitted(undefined)}
          >
            <X className="size-4" />
          </Button>
        </div>
      </InsetGroup>
    )
  if (confirmed || submitted?.status === 'confirmed') return null

  return (
    <InsetGroup title={pendingSince !== undefined ? t('reserveKeys.title') : undefined} className="mb-5">
      {pendingSince !== undefined ? (
        <div role="status" className="flex items-center gap-3 px-4 py-3 text-sm">
          <Clock className="size-5 shrink-0 text-primary" />
          <span className="flex-1">{t(delayed ? 'reserveKeys.delayed' : 'reserveKeys.pending')}</span>
          {delayed && (
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={async () => {
                setBusy(true)
                try {
                  await loadHistory()
                } finally {
                  setBusy(false)
                }
              }}
            >
              {t('reserveKeys.checkStatus')}
            </Button>
          )}
        </div>
      ) : (
        <details
          className="group"
          onToggle={(event) => {
            const expanded = event.currentTarget.open
            setOpen(expanded)
            if (!expanded) setPassword('')
            else if (!compact) void estimate()
          }}
        >
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-4 py-2 text-[15px] font-medium text-card-foreground transition-colors hover:bg-elevation-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
            <span>{t('reserveKeys.prepare')}</span>
            <ChevronRight
              aria-hidden="true"
              className="h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200 group-open:rotate-90 motion-reduce:transition-none"
            />
          </summary>
          {open && (
            <form
              className="space-y-2 border-t border-border-subtle px-4 py-2.5"
              onSubmit={(event) => {
                event.preventDefault()
                void publish()
              }}
            >
              <ul className={compact ? 'space-y-1 text-sm leading-[18px]' : 'space-y-2 text-sm leading-[18px]'}>
                {keyFacts.map(([Icon, label, shortLabel]) => (
                  <li key={label} className="flex items-center gap-2">
                    <Icon aria-hidden className="size-[18px] shrink-0 text-primary" />
                    {t(compact ? shortLabel : label)}
                  </li>
                ))}
              </ul>
              {!compact && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle pt-2 text-[13px]">
                  <span className="text-muted-foreground">
                    {estimateResult && 'error' in estimateResult ? estimateResult.error : t('reserveKeys.estimatedFee')}
                  </span>
                  {estimateResult && 'error' in estimateResult ? (
                    <Button type="button" variant="ghost" size="sm" onClick={() => void estimate()}>
                      {t('common:buttons.retry')}
                    </Button>
                  ) : (
                    <span className="font-semibold tabular-nums">
                      {!estimateResult
                        ? '…'
                        : BigInt(estimateResult.fee) < 1_000_000n
                          ? '< 0.001 GRAM'
                          : `~${formatTonFixed(estimateResult.fee, 3)} GRAM`}
                    </span>
                  )}
                </div>
              )}
              {registration?.status === 'failed' && (
                <p className="text-sm text-destructive">{t('reserveKeys.failed')}</p>
              )}
              {passwordProtected && (
                <WalletPasswordFields
                  password={password}
                  onPasswordChange={setPassword}
                  disabled={busy}
                  labels={{
                    password: t('reserveKeys.password'),
                    showPassword: t('reserveKeys.showPassword'),
                    hidePassword: t('reserveKeys.hidePassword'),
                  }}
                />
              )}
              {error && (
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              )}
              <div className="flex justify-end">
                <Button
                  type="submit"
                  className={compact ? 'w-full justify-center' : undefined}
                  disabled={busy || (!compact && !estimateResult) || (passwordProtected && password.length < 10)}
                >
                  {t(busy ? 'reserveKeys.checking' : 'reserveKeys.review')}
                </Button>
              </div>
            </form>
          )}
        </details>
      )}
    </InsetGroup>
  )
}
