import { useCallback, useId, useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '@shared/errors'
import { useOverlay } from '@/hooks/useOverlay'
import { clampToViewport } from '@/lib/overlay-position'
import { useWalletStore } from '../store'

export function WalletSelector({ interactive = true }: { interactive?: boolean }) {
  const { t } = useTranslation('wallet')
  const { activeId, profiles } = useWalletStore((state) => state.accounts)
  const selectAccount = useWalletStore((state) => state.selectAccount)
  const isLoading = useWalletStore((state) => state.isLoading)
  const [open, setOpen] = useState(false)
  const [switching, setSwitching] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const menuId = `wallet-switcher-${useId()}`
  const menuRef = useRef<ReturnType<typeof useOverlay> | null>(null)
  const wallets = profiles.map(({ id, name, number }, index) => ({
    id,
    name: name ?? t('accounts.defaultName', { number: number ?? index + 1 }),
  }))
  const active = wallets.find(({ id }) => id === activeId)
  const canSwitch = interactive && Boolean(active) && wallets.length > 1

  const handleAction = useCallback(
    async (action: string) => {
      menuRef.current?.hide()
      setOpen(false)
      const id = action.startsWith('wallet:') ? action.slice('wallet:'.length) : ''
      if (
        !canSwitch ||
        isLoading ||
        switching ||
        !id ||
        id === activeId ||
        !profiles.some((wallet) => wallet.id === id)
      ) {
        return
      }

      setSwitching(true)
      setError(null)
      try {
        await selectAccount(id)
      } catch (error) {
        setError(errorMessage(error))
      } finally {
        setSwitching(false)
      }
    },
    [activeId, canSwitch, isLoading, profiles, selectAccount, switching]
  )
  const menu = useOverlay(menuId, canSwitch ? handleAction : undefined)
  menuRef.current = menu

  if (!canSwitch || !active) {
    return <span className="block truncate">{active?.name ?? t('page.title')}</span>
  }

  const openMenu = (button: HTMLButtonElement) => {
    if (open) {
      menu.hide()
      setOpen(false)
      return
    }
    const bounds = button.getBoundingClientRect()
    const width = Math.min(Math.max(192, bounds.width), window.innerWidth - 16)
    const height = Math.min(wallets.length * 37 + 6, 320, window.innerHeight - 16)
    const below = bounds.bottom + 6
    const y = below + height <= window.innerHeight - 8 ? below : bounds.top - 6 - height
    const theme = getComputedStyle(button)

    menu.show(
      { ...clampToViewport(bounds.left, y, width, height, 8), width, height },
      {
        type: 'menu',
        surface: {
          background: `hsl(${theme.getPropertyValue('--popover').trim()})`,
          foreground: `hsl(${theme.getPropertyValue('--popover-foreground').trim()})`,
        },
        items: wallets.map(({ id, name }) => ({
          id: `wallet:${id}`,
          label: name,
          ...(id === activeId && { icon: '✓', disabled: true }),
        })),
      }
    )
    setOpen(true)
  }

  return (
    <span className="relative min-w-0">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        className="flex min-w-0 max-w-full cursor-pointer items-center gap-1 rounded-sm text-inherit focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default"
        disabled={switching || isLoading}
        onClick={(event) => openMenu(event.currentTarget)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            if (!open) openMenu(event.currentTarget)
          }
        }}
      >
        <span className="truncate">{active.name}</span>
        <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      </button>
      {error && (
        <span
          role="alert"
          className="absolute top-full z-10 mt-1 block w-max max-w-56 rounded-md bg-elevation-2 px-2 py-1 text-xs text-destructive"
        >
          {error}
        </span>
      )}
    </span>
  )
}
