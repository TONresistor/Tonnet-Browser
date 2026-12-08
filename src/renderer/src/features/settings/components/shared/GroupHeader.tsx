import { cn } from '@/lib/utils'

interface GroupHeaderProps {
  title: string
  description?: string
  inset?: boolean
}

export function GroupHeader({ title, description, inset }: GroupHeaderProps) {
  return (
    <div className={inset ? 'border-b border-border py-3' : 'mb-2 px-1'}>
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
  )
}
