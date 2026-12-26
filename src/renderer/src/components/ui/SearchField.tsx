import type { ComponentPropsWithRef, ReactNode } from 'react'
import { Search } from 'lucide-react'
import { cn } from '@/lib/utils'

type SearchFieldProps = ComponentPropsWithRef<'input'> & {
  leading?: ReactNode
  prominent?: boolean
}

export function SearchField({ className, leading, prominent, children, ...input }: SearchFieldProps) {
  return (
    <div
      className={cn(
        'flex min-w-0 items-center rounded-full border border-border-subtle bg-elevation-2 text-foreground transition-colors focus-within:border-muted-foreground',
        prominent ? 'h-14 gap-3 pl-4 pr-1.5 text-base' : 'h-9 gap-2 px-3 text-sm',
        children && !prominent && 'pr-1',
        className
      )}
    >
      {leading ?? (
        <Search aria-hidden="true" className={cn('shrink-0 text-muted-foreground', prominent ? 'size-5' : 'size-4')} />
      )}
      <input
        aria-label={input.placeholder}
        {...input}
        className="h-full min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground"
      />
      {children}
    </div>
  )
}
