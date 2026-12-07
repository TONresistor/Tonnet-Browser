import type { ComponentPropsWithoutRef } from 'react'

interface TextInputProps extends Pick<
  ComponentPropsWithoutRef<'input'>,
  'aria-describedby' | 'aria-invalid' | 'autoCapitalize' | 'autoFocus' | 'inputMode' | 'spellCheck'
> {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  ariaLabel?: string
}

export function TextInput({ value, onChange, placeholder, ariaLabel, ...inputProps }: TextInputProps) {
  return (
    <input
      type="text"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      aria-label={ariaLabel}
      {...inputProps}
      className="w-64 h-8 rounded-md bg-input border border-border px-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
    />
  )
}
