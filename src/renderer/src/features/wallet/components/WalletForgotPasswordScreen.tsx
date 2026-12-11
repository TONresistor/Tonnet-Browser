import { ArrowLeft, Upload, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { AppIcon } from '@/components/ui/AppIcon'
import { ActionButton } from '@/components/ui/ios/ActionButton'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export function WalletForgotPasswordScreen({
  compact = false,
  onRecover,
  onBack,
  onClose,
}: {
  compact?: boolean
  onRecover: () => void
  onBack: () => void
  onClose?: () => void
}) {
  const { t } = useTranslation('wallet')
  const content = (
    <div
      className={cn(
        'w-full space-y-4',
        compact ? 'max-w-xs text-center' : 'max-w-sm rounded-card border border-border-subtle bg-elevation-2 p-5'
      )}
    >
      <div>
        <h2 className={cn('font-semibold text-heading', compact ? 'text-sm' : 'text-base')}>
          {t('forgotPassword.title')}
        </h2>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{t('forgotPassword.recoverDescription')}</p>
      </div>

      <ActionButton
        variant="filled"
        className="w-full"
        onClick={() => {
          onRecover()
          onBack()
        }}
        icon={<Upload className="h-4 w-4" />}
      >
        {t('forgotPassword.recover')}
      </ActionButton>
      <Button type="button" variant="glass" size="sm" onClick={onBack} className="w-full">
        <ArrowLeft className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
        {t('forgotPassword.backToUnlock')}
      </Button>
    </div>
  )

  if (!compact) {
    return <div className="flex h-full items-center justify-center bg-background-secondary p-6">{content}</div>
  }

  return (
    <div className="flex h-full flex-col border-l border-border bg-[hsl(var(--elevation-1))]">
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <div className="flex items-center gap-2">
          <AppIcon name="wallet" className="h-4 w-4 text-icon" />
          <span className="text-sm font-semibold text-heading">{t('page.title')}</span>
        </div>
        {onClose && (
          <Button
            variant="glass"
            size="icon"
            className="size-8"
            onClick={onClose}
            aria-label={t('common:buttons.close')}
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        )}
      </div>
      <div className="flex flex-1 items-center justify-center overflow-auto p-4">{content}</div>
    </div>
  )
}
