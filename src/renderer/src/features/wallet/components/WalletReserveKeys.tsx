import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight } from 'lucide-react'
import { errorMessage } from '@shared/errors'
import type { WalletTransaction } from '@shared/types'
import { Button } from '@/components/ui/button'
import { InsetGroup } from '@/components/ui/ios/InsetGroup'
import { walletClient } from '../client'
import { WalletPasswordFields } from './WalletPasswordFields'

export function WalletReserveKeys({
  passwordProtected,
  transactions,
}: {
  passwordProtected: boolean
  transactions: readonly WalletTransaction[]
}) {
  const { t } = useTranslation('wallet')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [submitted, setSubmitted] = useState<WalletTransaction>()
  const registration =
    transactions.find((tx) => tx.reserveKeyRegistration && tx.status === 'confirmed') ??
    transactions.find((tx) => tx.reserveKeyRegistration)
  const status =
    registration?.status === 'confirmed' || !submitted || registration?.id === submitted.id
      ? registration?.status
      : submitted.status

  async function publish() {
    if (busy) return
    const enteredPassword = passwordProtected ? password : undefined
    setPassword('')
    setBusy(true)
    setError(undefined)
    try {
      setSubmitted(await walletClient.publishReserveKeys(enteredPassword))
    } catch (reason) {
      setError(errorMessage(reason))
    } finally {
      setBusy(false)
    }
  }

  if (status === 'confirmed') return null

  return (
    <InsetGroup title={t('reserveKeys.title')} className="mb-5">
      {status === 'pending' ? (
        <p role="status" className="px-4 py-3 text-sm text-muted-foreground">
          {t('reserveKeys.pending')}
        </p>
      ) : (
        <details className="group">
          <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-[15px] font-medium text-card-foreground transition-colors hover:bg-elevation-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
            <span>{t('reserveKeys.prepare')}</span>
            <ChevronRight
              aria-hidden="true"
              className="h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200 group-open:rotate-90 motion-reduce:transition-none"
            />
          </summary>
          <form
            className="space-y-3 border-t border-border-subtle p-4"
            onSubmit={(event) => {
              event.preventDefault()
              void publish()
            }}
          >
            <p className="text-sm text-muted-foreground">{t('reserveKeys.description')}</p>
            {status === 'failed' && <p className="text-sm text-destructive">{t('reserveKeys.failed')}</p>}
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
              <Button type="submit" disabled={busy || (passwordProtected && password.length < 10)}>
                {t(busy ? 'reserveKeys.preparing' : 'reserveKeys.review')}
              </Button>
            </div>
          </form>
        </details>
      )}
    </InsetGroup>
  )
}
