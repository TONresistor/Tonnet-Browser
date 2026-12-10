import { useEffect, useId, useRef, useState, type Ref } from 'react'
import { ChevronDown, Coins, Search, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { AppIcon } from '@/components/ui/AppIcon'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { formatJettonBalance } from '@/lib/ton-utils'
import { GRAM_ASSET, type SwapAsset } from '@shared/wallet-swap'
import { walletClient } from '../client'
import type { SwapAssetSide } from './wallet-view-state'

const logoCallbacks = new WeakMap<Element, () => void>()
let logoObserver: IntersectionObserver | undefined

function observeLogo(element: Element, load: () => void) {
  logoObserver ??= new IntersectionObserver((entries, observer) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue
      observer.unobserve(entry.target)
      logoCallbacks.get(entry.target)?.()
      logoCallbacks.delete(entry.target)
    }
  })
  logoCallbacks.set(element, load)
  logoObserver.observe(element)
  return () => {
    logoObserver?.unobserve(element)
    logoCallbacks.delete(element)
  }
}

function JettonIcon({ master }: { master: string }) {
  const element = useRef<HTMLSpanElement>(null)
  const [logo, setLogo] = useState<string | null>(null)

  useEffect(() => {
    if (!element.current || typeof IntersectionObserver === 'undefined') return
    let current = true
    const stop = observeLogo(element.current, () => {
      void walletClient
        .getSwapAssetLogo(master)
        .then((image) => {
          if (current) setLogo(image)
        })
        .catch(() => undefined)
    })
    return () => {
      current = false
      stop()
    }
  }, [master])

  return (
    <span
      ref={element}
      aria-hidden="true"
      className="grid size-5 shrink-0 place-items-center overflow-hidden rounded-full bg-muted text-muted-foreground"
    >
      {logo ? (
        <img src={logo} alt="" className="size-full object-contain" onError={() => setLogo(null)} />
      ) : (
        <Coins className="size-3.5" />
      )}
    </span>
  )
}

function AssetIcon({ asset }: { asset: SwapAsset }) {
  if (asset.master !== 'native') return <JettonIcon key={asset.master} master={asset.master} />
  return (
    <span
      aria-hidden="true"
      className="grid size-5 shrink-0 place-items-center rounded-full bg-tonsite text-identity-foreground"
    >
      <AppIcon name="gram" className="size-3.5" />
    </span>
  )
}

interface SwapAssetListProps {
  asset: SwapAsset | null
  side: SwapAssetSide
  nativeBalance: string
  onChange: (asset: SwapAsset) => void
}

function AssetContract({ master }: { master: string }) {
  if (master === 'native') return null
  return (
    <span className="col-start-2 row-start-2 justify-self-end text-right font-mono text-[10px] text-muted-foreground">
      {master.slice(0, 5)}…{master.slice(-4)}
    </span>
  )
}

function formatOwnedBalance(balance: string, decimals: number): string {
  const [whole, fraction = ''] = formatJettonBalance(balance, decimals).split('.')
  const cents = fraction.slice(0, 2).padEnd(2, '0')
  return balance !== '0' && whole === '0' && cents === '00' ? '< 0.01' : `${whole}.${cents}`
}

export function SwapAssetList({ asset, side, nativeBalance, onChange }: SwapAssetListProps) {
  const { t } = useTranslation('wallet')
  const prioritizeOwned = side === 'pay'
  const search = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [animateRows, setAnimateRows] = useState(true)
  const [catalog, setCatalog] = useState<SwapAsset[]>([GRAM_ASSET])
  const [loading, setLoading] = useState(true)
  const [owned, setOwned] = useState<ReadonlyMap<string, string>>(new Map())

  useEffect(() => {
    search.current?.focus()
  }, [])

  useEffect(() => {
    let current = true
    void walletClient
      .getSwapAssets()
      .then((assets) => {
        if (current) setCatalog(assets)
      })
      .catch(() => undefined)
      .finally(() => {
        if (current) setLoading(false)
      })

    async function loadHoldings() {
      const balances = new Map<string, string>()
      let offset: number | null = 0
      while (current && offset !== null) {
        const page = await walletClient.getJettons(offset)
        if (!current) return
        if (page.status === 'disabled') return
        for (const jetton of page.jettons) {
          if (jetton.balance !== '0') balances.set(jetton.master, jetton.balance)
        }
        setOwned(new Map(balances))
        offset = page.nextOffset
      }
    }
    void loadHoldings().catch(() => undefined)
    return () => {
      current = false
    }
  }, [])

  const needle = query.trim().toLowerCase()
  const getBalance = (item: SwapAsset) => {
    if (item.master === 'native') return nativeBalance
    return owned.get(item.master) ?? item.aliases?.map((address) => owned.get(address)).find(Boolean)
  }
  const matches = catalog
    .filter((item) => {
      if (!asset && item.master === 'native') return false
      return [item.name, item.symbol, item.master, ...(item.aliases ?? [])].some((value) =>
        value.toLowerCase().includes(needle)
      )
    })
    .map((item) => ({ item, balance: getBalance(item) }))
  const options = prioritizeOwned
    ? [
        ...matches.filter(({ balance }) => balance && balance !== '0'),
        ...matches.filter(({ balance }) => !balance || balance === '0'),
      ]
    : matches

  return (
    <>
      <div className="shrink-0 border-b border-border px-3 py-3">
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            ref={search}
            type="search"
            className="pl-9"
            aria-label={t('swap.searchAssets')}
            placeholder={t('swap.searchAssets')}
            value={query}
            maxLength={100}
            onChange={(event) => {
              setAnimateRows(false)
              setQuery(event.target.value)
            }}
          />
        </div>
      </div>
      <ul className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {options.map(({ item, balance }, index) => (
          <li
            key={item.master}
            className={animateRows && index < 8 ? 'swap-asset-enter' : undefined}
            style={animateRows && index < 8 ? { animationDelay: `${index * 18}ms` } : undefined}
          >
            <Button
              type="button"
              variant="ghost"
              className="h-auto w-full justify-start gap-2 rounded-lg px-2 py-1.5 text-left"
              aria-current={item.master === asset?.master ? true : undefined}
              onClick={() => onChange(item)}
            >
              <AssetIcon asset={item} />
              <span className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-2 leading-tight">
                <span className="col-start-1 row-start-1 truncate text-sm font-medium">{item.symbol}</span>
                {balance !== undefined && (
                  <span className="col-start-2 row-start-1 justify-self-end text-sm font-medium tabular-nums">
                    {formatOwnedBalance(balance, item.decimals)}
                  </span>
                )}
                <span className="col-start-1 row-start-2 truncate text-xs text-muted-foreground">{item.name}</span>
                <AssetContract master={item.master} />
              </span>
            </Button>
          </li>
        ))}
        {!options.length && (
          <li className="p-4 text-center text-sm text-muted-foreground" role="status">
            {t(loading ? 'swap.loadingAssets' : 'swap.noAssets')}
          </li>
        )}
      </ul>
    </>
  )
}

export function SwapAssetPicker({
  asset,
  label,
  disabled,
  side,
  nativeBalance,
  onChange,
  onOpen,
  triggerRef,
}: SwapAssetListProps & {
  label: string
  disabled: boolean
  onOpen?: () => void
  triggerRef?: Ref<HTMLButtonElement>
}) {
  const { t } = useTranslation('wallet')
  const titleId = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button
        ref={triggerRef}
        type="button"
        variant="ghost"
        size="sm"
        className="max-w-[60%] shrink-0 justify-start gap-1.5 bg-background/70 px-2 text-sm font-semibold text-heading"
        aria-label={asset ? `${label}: ${asset.symbol}` : label}
        aria-haspopup={onOpen ? undefined : 'dialog'}
        disabled={disabled}
        onClick={() => {
          if (onOpen) {
            onOpen()
            return
          }
          dialog.current?.showModal()
          setOpen(true)
        }}
      >
        {asset && <AssetIcon asset={asset} />}
        <span className="min-w-0 truncate">{asset?.symbol ?? t('swap.selectAsset')}</span>
        <ChevronDown className="ml-auto size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      </Button>
      {!onOpen && (
        <dialog
          ref={dialog}
          aria-labelledby={titleId}
          onClose={() => setOpen(false)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && event.target instanceof HTMLInputElement) event.preventDefault()
          }}
          className="m-auto max-h-[75vh] w-[90vw] max-w-sm flex-col overflow-hidden rounded-2xl border border-border bg-card p-0 text-foreground shadow-xl backdrop:bg-scrim/55 open:flex"
        >
          <div className="flex shrink-0 items-center justify-between gap-2 px-3 pt-3">
            <h2 id={titleId} className="text-sm font-semibold text-heading">
              {label}
            </h2>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-7"
              aria-label={t('page.close', { defaultValue: 'Close' })}
              onClick={() => dialog.current?.close()}
            >
              <X className="size-4" aria-hidden="true" />
            </Button>
          </div>
          {open && (
            <SwapAssetList
              asset={asset}
              side={side}
              nativeBalance={nativeBalance}
              onChange={(item) => {
                dialog.current?.close()
                onChange(item)
              }}
            />
          )}
        </dialog>
      )}
    </>
  )
}
