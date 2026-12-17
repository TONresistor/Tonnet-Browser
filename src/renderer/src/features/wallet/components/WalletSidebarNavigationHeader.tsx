import type { ReactNode, Ref } from 'react'
import { ArrowLeft, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { toolbarCapsuleClassName } from '@/components/ui/toolbar-styles'

export function WalletSidebarNavigationHeader({
  as: Header = 'div',
  title,
  onBack,
  backButtonRef,
  backDisabled,
  action,
  onClose,
}: {
  as?: 'div' | 'header'
  title: string
  onBack: () => void
  backButtonRef?: Ref<HTMLButtonElement>
  backDisabled?: boolean
  action?: ReactNode
  onClose?: () => void
}) {
  const { t } = useTranslation('wallet')
  return (
    <Header className="relative flex shrink-0 items-center justify-between gap-2 border-b border-border px-4 py-3">
      <div className="flex min-w-0 items-center gap-2">
        <Button
          ref={backButtonRef}
          type="button"
          variant="glass"
          size="icon"
          className="size-8 shrink-0"
          onClick={onBack}
          disabled={backDisabled}
          title={t('send.back')}
          aria-label={t('send.back')}
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
        </Button>
        <span className="min-w-0 truncate text-sm font-semibold text-heading">{title}</span>
      </div>
      {(action || onClose) && (
        <div className={`shrink-0 ${toolbarCapsuleClassName}`}>
          {action}
          {onClose && (
            <Button
              type="button"
              variant="toolbar"
              size="iconCompact"
              onClick={onClose}
              title={t('common:buttons.close')}
              aria-label={t('common:buttons.close')}
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          )}
        </div>
      )}
    </Header>
  )
}
