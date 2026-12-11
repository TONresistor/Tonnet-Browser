import type { ComponentPropsWithoutRef } from 'react'
import { cn } from '@/lib/utils'

interface TextInputProps extends Pick<
  ComponentPropsWithoutRef<'input'>,
  'aria-describedby' | 'aria-invalid' | 'autoCapitalize' | 'autoFocus' | 'inputMode' | 'spellCheck' | 'onBlur'
> {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  ariaLabel?: string
  className?: string
}

export function TextInput({ value, onChange, placeholder, ariaLabel, className, ...inputProps }: TextInputProps) {
  return (
    <input
      type="text"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      aria-label={ariaLabel}
      {...inputProps}
      className={cn(
        'w-64 h-8 rounded-md bg-input border border-border px-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring',
        className
      )}
    />
  )
}
