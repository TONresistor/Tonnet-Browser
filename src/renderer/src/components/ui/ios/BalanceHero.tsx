import { cn } from '@/lib/utils'
import { useEffect, useId, useRef, type ReactNode } from 'react'
import { AddressChip } from './AddressChip'

interface BalanceHeroProps {
  amount: string
  unit?: string
  size?: 'lg' | 'xl'
  children?: ReactNode
  className?: string
}

export function BalanceHero({ amount, unit = 'GRAM', size = 'xl', children, className }: BalanceHeroProps) {
  return (
    <div className={cn('flex flex-col items-center gap-3 text-center', className)}>
      <p
        className={cn(
          'font-bold tracking-tight tabular-nums text-foreground',
          size === 'xl' ? 'text-[40px] leading-none' : 'text-3xl leading-none'
        )}
      >
        {amount}
        {unit && (
          <span className={cn('ml-1.5 font-semibold text-muted-foreground', size === 'xl' ? 'text-2xl' : 'text-lg')}>
            {unit}
          </span>
        )}
      </p>
      {children}
    </div>
  )
}

interface BalanceCardProps {
  amount: string
  address: string
  copyLabel: string
  copiedLabel: string
  receiveLabel: string
  onReceive: () => void
  compact?: boolean
}

function WalletDiamond() {
  const gradient = useId()
  return (
    <svg
      viewBox="0 0 48 42"
      aria-hidden="true"
      className="pointer-events-none absolute left-[9.4%] top-[45%] size-[6.1cqw] -translate-1/2 drop-shadow-[0_1px_1px_color-mix(in_srgb,var(--color-scrim)_42%,transparent)]"
    >
      <defs>
        <linearGradient id={gradient} x2="0.8" y2="1">
          <stop stopColor="var(--color-identity-foreground)" />
          <stop
            offset=".44"
            stopColor="color-mix(in srgb, var(--color-identity-foreground) 78%, var(--color-settings-cyan))"
          />
          <stop
            offset="1"
            stopColor="color-mix(in srgb, var(--color-identity-foreground) 43%, var(--color-settings-blue))"
          />
        </linearGradient>
      </defs>
      <path d="M12 3h24l10 13-22 23L2 16Z" fill={`url(#${gradient})`} />
      <path d="M12 3 2 16h13l5-13ZM20 3l-5 13h18L28 3Z" fill="var(--color-identity-foreground)" opacity=".8" />
      <path d="M28 3l5 13h13L36 3Z" fill="var(--color-settings-cyan)" opacity=".38" />
      <path d="M2 16h13l9 23Z" fill="var(--color-settings-blue)" opacity=".25" />
      <path d="m15 16 9 23 9-23Z" fill="var(--color-identity-foreground)" opacity=".77" />
      <path d="m33 16-9 23 22-23Z" fill="var(--color-settings-indigo)" opacity=".16" />
      <path d="M2 16h44M20 3l-5 13 9 23" fill="none" stroke="var(--color-identity-foreground)" strokeOpacity=".47" />
    </svg>
  )
}

export function BalanceCard({
  amount,
  address,
  copyLabel,
  copiedLabel,
  receiveLabel,
  onReceive,
  compact,
}: BalanceCardProps) {
  const rootRef = useRef<HTMLDivElement>(null)
  const [whole, fraction] = amount.split('.')
  const addressGroups = address.match(/.{1,4}/g) ?? []

  useEffect(() => {
    const root = rootRef.current
    if (!root) return

    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    const events = new AbortController()
    const resetSurface = () => {
      for (const property of ['--wallet-light-x', '--wallet-light-y', '--wallet-pitch', '--wallet-yaw']) {
        root.style.removeProperty(property)
      }
    }
    root.addEventListener(
      'pointermove',
      (event) => {
        if (motion.matches || event.pointerType === 'touch') return
        const bounds = root.getBoundingClientRect()
        if (!bounds.width || !bounds.height) return
        const x = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width))
        const y = Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height))
        root.style.setProperty('--wallet-light-x', `${x * 100}%`)
        root.style.setProperty('--wallet-light-y', `${y * 100}%`)
        root.style.setProperty('--wallet-pitch', `${(0.5 - y) * 12}deg`)
        root.style.setProperty('--wallet-yaw', `${(x - 0.5) * 16}deg`)
      },
      { passive: true, signal: events.signal }
    )
    root.addEventListener('pointerleave', resetSurface, { signal: events.signal })
    window.addEventListener('blur', resetSurface, { signal: events.signal })
    motion.addEventListener('change', resetSurface, { signal: events.signal })

    return () => events.abort()
  }, [])

  return (
    <div
      ref={rootRef}
      className={cn(
        '@container relative isolate mx-auto aspect-[336/205] w-full text-identity-foreground',
        !compact && 'max-w-[352px]'
      )}
    >
      <div className="absolute inset-0 rounded-[6cqw] bg-settings-blue shadow-md ring-1 ring-inset ring-identity-foreground/30 motion-safe:transition-transform motion-safe:duration-150 motion-safe:ease-out motion-safe:[transform:perspective(650px)_rotateX(var(--wallet-pitch,0deg))_rotateY(var(--wallet-yaw,0deg))]">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-[inherit] bg-[radial-gradient(ellipse_at_var(--wallet-light-x,34%)_var(--wallet-light-y,20%),color-mix(in_srgb,var(--color-identity-foreground)_23%,transparent),transparent_62%),repeating-radial-gradient(ellipse_at_50%_48%,transparent_0_3px,color-mix(in_srgb,var(--color-identity-foreground)_1.5%,transparent)_4px,transparent_5px),linear-gradient(145deg,color-mix(in_srgb,var(--color-settings-blue)_78%,var(--color-identity-foreground)),var(--color-settings-blue)_55%,color-mix(in_srgb,var(--color-settings-blue)_64%,var(--color-settings-cyan)))]"
        />
        <WalletDiamond />
        <p className="absolute left-[15%] right-[31%] top-[45%] flex -translate-y-1/2 flex-wrap items-baseline text-[7cqw] leading-none font-semibold tracking-tight tabular-nums drop-shadow-sm">
          <span className="min-w-0 break-all">
            {whole}
            {fraction && <span className="text-[0.72em]">.{fraction}</span>}
          </span>
          <span className="ml-[2cqw] text-identity-foreground/70"> GRAM</span>
        </p>

        <button
          type="button"
          aria-label={receiveLabel}
          title={receiveLabel}
          onClick={onReceive}
          className="absolute left-[72.02%] top-[36.1%] grid h-[19.2%] w-[14.8%] place-items-center rounded-[3.1cqw] bg-linear-to-br from-[color-mix(in_srgb,var(--color-identity-foreground)_84%,var(--color-settings-blue))] to-[color-mix(in_srgb,var(--color-identity-foreground)_53%,var(--color-settings-slate))] text-scrim/45 shadow-[0_2px_4px_color-mix(in_srgb,var(--color-scrim)_26%,transparent)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-identity-foreground"
        >
          <svg viewBox="0 0 28 28" className="size-[6.1cqw]" aria-hidden="true">
            <g fill="none" stroke="currentColor" strokeWidth="1.75">
              <rect x="4" y="4" width="7" height="7" rx="1.8" />
              <rect x="17" y="4" width="7" height="7" rx="1.8" />
              <rect x="4" y="17" width="7" height="7" rx="1.8" />
            </g>
            <g fill="currentColor">
              <circle cx="17.3" cy="17.3" r="1.2" />
              <circle cx="23.3" cy="17.3" r="1.2" />
              <circle cx="20.3" cy="20.3" r="1.2" />
              <circle cx="17.3" cy="23.3" r="1.2" />
              <circle cx="23.3" cy="23.3" r="1.2" />
            </g>
          </svg>
        </button>

        <AddressChip
          address={address}
          displayAddress={
            <span dir="ltr" className="grid grid-cols-[repeat(6,auto)] justify-between gap-x-1">
              {addressGroups.map((group, index) => (
                <span key={index}>{group}</span>
              ))}
            </span>
          }
          label={copyLabel}
          copiedLabel={copiedLabel}
          className="absolute bottom-[8%] left-[6.5%] w-[87%] gap-[3cqw] rounded-sm bg-transparent px-0 py-0 text-left text-[clamp(0.625rem,3cqw,0.75rem)] leading-snug text-identity-foreground drop-shadow-sm hover:text-identity-foreground/80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-identity-foreground [&>span:first-child]:flex-1 [&>svg]:size-[3.4cqw] [&>svg]:shrink-0"
        />
      </div>
    </div>
  )
}
