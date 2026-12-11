import { cn } from '@/lib/utils'
import type { ReactNode } from 'react'

interface GroupHeaderProps {
  title: string
  description?: string
  inset?: boolean
  actions?: ReactNode
}

export function GroupHeader({ title, description, inset, actions }: GroupHeaderProps) {
  return (
    <div
      className={cn(
        inset ? 'border-b border-border py-3' : 'mb-2 px-1',
        actions && 'flex flex-wrap items-center justify-between gap-2'
      )}
    >
      <div>
        <h4
          className={cn(
            'font-medium',
            inset ? 'text-foreground' : 'text-[13px] uppercase tracking-wide text-muted-foreground'
          )}
        >
          {title}
        </h4>
        {description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions}
    </div>
  )
}
