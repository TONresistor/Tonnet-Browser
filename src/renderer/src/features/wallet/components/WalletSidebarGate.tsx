import { ExternalLink, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { AppIcon } from '@/components/ui/AppIcon'
import { Button } from '@/components/ui/button'
import { ActionButton } from '@/components/ui/ios/ActionButton'
import { WalletPasswordFields } from './WalletPasswordFields'
import { SecureLockIcon } from '@/components/ui/SecureLockIcon'
import { useEffect, useRef, type ReactNode } from 'react'

type SidebarGateMode = 'unlock' | 'setup' | 'backup'

export function WalletSidebarGate({
  mode,
  walletTitle,
  password,
  confirmation,
  pending,
  error,
  onPassword,
  onConfirmation,
  onSubmit,
  onForgotPassword,
  onOpenFull,
  onClose,
  previousPassword,
}: {
  mode: SidebarGateMode
  walletTitle?: ReactNode
  password: string
  confirmation?: string
  pending: boolean
  error: string | null
  onPassword: (value: string) => void
  onConfirmation?: (value: string) => void
  onSubmit: () => void | Promise<void>
  onForgotPassword?: () => void
  onOpenFull: () => void
  onClose: () => void
  previousPassword?: { value: string; onChange: (value: string) => void }
}) {
  const { t } = useTranslation('wallet')
  const title = t(
    mode === 'unlock'
      ? 'sidebarGate.lockedTitle'
      : mode === 'setup'
        ? 'sidebarGate.setupTitle'
        : 'sidebarGate.backupTitle'
  )
  const description = t(
    mode === 'unlock'
      ? 'sidebarGate.lockedDescription'
      : mode === 'setup'
        ? 'sidebarGate.setupDescription'
        : 'sidebarGate.backupDescription'
  )
  const ready = password.length >= 10 && (mode !== 'setup' || password === confirmation)
  const passwordInputRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!error) return
    passwordInputRef.current?.focus()
    passwordInputRef.current?.select()
  }, [error])

  return (
    <div className="flex h-full flex-col border-l border-border bg-[hsl(var(--elevation-1))]">
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <AppIcon name="wallet" className="h-4 w-4 shrink-0 text-icon" />
          <span className="min-w-0 text-sm font-semibold text-heading">{walletTitle ?? t('page.title')}</span>
        </div>
        <Button
          variant="glass"
          size="icon"
          className="size-8 shrink-0"
          onClick={onClose}
          aria-label={t('common:buttons.close')}
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </Button>
      </div>

      <div className="flex flex-1 items-center justify-center p-4">
        <div className="w-full max-w-xs space-y-4 text-center">
          <div>
            <h2 className="text-sm font-semibold text-heading">{title}</h2>
            <p className="mt-1 text-xs text-muted-foreground">{description}</p>
          </div>
          {mode !== 'backup' && (
            <form
              className="space-y-4"
              onSubmit={(event) => {
                event.preventDefault()
                void onSubmit()
              }}
            >
              <WalletPasswordFields
                password={password}
                confirmation={confirmation}
                onPasswordChange={onPassword}
                onConfirmationChange={onConfirmation}
                disabled={pending}
                passwordInputRef={passwordInputRef}
                autoFocus={mode === 'unlock'}
                existing={mode === 'unlock'}
                passwordLabel={mode === 'unlock' ? t('accounts.currentPassword') : undefined}
              />
              {previousPassword && (
                <WalletPasswordFields
                  password={previousPassword.value}
                  onPasswordChange={previousPassword.onChange}
                  passwordLabel={t('accounts.previousPassword')}
                  existing
                  disabled={pending}
                />
              )}
              <ActionButton
                type="submit"
                variant="filled"
                className="w-full"
                disabled={!ready || pending}
                icon={<SecureLockIcon className="h-4 w-4" />}
              >
                {t(
                  pending ? 'sidebarGate.pending' : mode === 'setup' ? 'sidebarGate.setupTitle' : 'sidebarGate.unlock'
                )}
              </ActionButton>
              {error && (
                <p role="alert" className="text-xs text-destructive">
                  {error}
                </p>
              )}
              {mode === 'unlock' && onForgotPassword && (
                <button
                  type="button"
                  onClick={onForgotPassword}
                  className="w-full text-center text-xs font-medium text-primary hover:text-primary/80"
                >
                  {t('sidebarGate.forgotPassword')}
                </button>
              )}
            </form>
          )}
        </div>
      </div>

      <div className="border-t border-border px-4 py-3">
        <button
          type="button"
          onClick={onOpenFull}
          className="flex w-full items-center justify-center gap-1.5 text-xs font-medium text-primary transition-colors hover:text-primary/80"
        >
          <ExternalLink className="h-3 w-3" aria-hidden="true" />
          {t('page.openFull')}
        </button>
      </div>
    </div>
  )
}
