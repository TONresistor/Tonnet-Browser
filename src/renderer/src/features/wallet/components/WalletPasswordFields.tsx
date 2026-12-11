import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Eye, EyeOff } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useState, type Ref } from 'react'

interface WalletPasswordFieldsProps {
  password: string
  confirmation?: string
  onPasswordChange: (value: string) => void
  onConfirmationChange?: (value: string) => void
  disabled?: boolean
  autoFocus?: boolean
  existing?: boolean
  passwordLabel?: string
  passwordInputRef?: Ref<HTMLInputElement>
  labels?: { password: string; showPassword: string; hidePassword: string }
}

export function WalletPasswordFields({
  password,
  confirmation,
  onPasswordChange,
  onConfirmationChange,
  disabled,
  autoFocus,
  existing,
  passwordLabel,
  passwordInputRef,
  labels,
}: WalletPasswordFieldsProps) {
  const { t } = useTranslation('wallet')
  const [visible, setVisible] = useState(false)
  return (
    <div className="w-full space-y-2">
      <div className="relative">
        <Input
          ref={passwordInputRef}
          type={visible ? 'text' : 'password'}
          value={password}
          onChange={(event) => onPasswordChange(event.target.value)}
          placeholder={passwordLabel ?? labels?.password ?? t('passwordFields.password')}
          autoComplete={existing ? 'current-password' : 'new-password'}
          autoFocus={autoFocus}
          disabled={disabled}
          className="pr-10"
        />
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={() => setVisible((current) => !current)}
          disabled={disabled}
          aria-label={
            visible
              ? (labels?.hidePassword ?? t('passwordFields.hidePassword'))
              : (labels?.showPassword ?? t('passwordFields.showPassword'))
          }
          className="absolute right-0 top-0 h-9 w-9 text-muted-foreground hover:text-foreground"
        >
          {visible ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
        </Button>
      </div>
      {onConfirmationChange && (
        <div className="relative">
          <Input
            type={visible ? 'text' : 'password'}
            value={confirmation ?? ''}
            onChange={(event) => onConfirmationChange(event.target.value)}
            placeholder={t('passwordFields.confirmation')}
            autoComplete="new-password"
            disabled={disabled}
            className="pr-10"
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => setVisible((current) => !current)}
            disabled={disabled}
            aria-label={t(visible ? 'passwordFields.hideConfirmation' : 'passwordFields.showConfirmation')}
            className="absolute right-0 top-0 h-9 w-9 text-muted-foreground hover:text-foreground"
          >
            {visible ? (
              <EyeOff className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Eye className="h-4 w-4" aria-hidden="true" />
            )}
          </Button>
        </div>
      )}
    </div>
  )
}
