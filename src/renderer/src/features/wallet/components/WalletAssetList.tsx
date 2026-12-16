import { useEffect, useRef, useState } from 'react'
import { Coins, ImageIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { WalletJetton, WalletNft } from '@shared/ipc-contract/wallet'
import { TON_DNS_ROOT_REGEX } from '@shared/utils/ton'
import { Button } from '@/components/ui/button'
import { truncateAddress } from '@/lib/format'
import { formatJettonBalance } from '@/lib/ton-utils'
import { cn } from '@/lib/utils'
import { walletClient } from '../client'

export type NftSelection = (nft: WalletNft, card: HTMLButtonElement) => void

function assetAddress(item: WalletJetton | WalletNft): string {
  return 'master' in item ? item.master : item.address
}

function TonDnsArtwork({ domain }: { domain: string }) {
  const length = domain.length - '.ton'.length
  const tier = length <= 4 ? 'super' : length <= 7 ? 'rare' : length <= 10 ? 'medium' : 'normal'
  const advance = 0.6
  const maxWidth = 784
  let size = 92
  let text = domain
  while (size > 40 && text.length * size * advance > maxWidth) size -= 4
  while (text.length * size * advance > maxWidth) {
    const middle = Math.floor(text.length / 2)
    text = text.slice(0, middle - 5) + '...' + text.slice(middle + 5)
  }
  const width = Math.floor(text.length * size * advance)

  return (
    <span className="ton-dns-artwork" data-tier={tier} aria-hidden="true" dir="ltr">
      <span className="ton-dns-plate" style={{ width: `${((width + 120) / 1024) * 100}%` }} />
      <svg viewBox="0 0 1024 1024" className="relative block w-full">
        <path
          fill="currentColor"
          fillRule="evenodd"
          d="M134 64a70 70 0 1 0 0 140a70 70 0 1 0 0-140Z
             M114.5 110h39a9 9 0 0 1 7.8 13.5l-24.5 42a3.25 3.25 0 0 1-5.6 0l-24.5-42a9 9 0 0 1 7.8-13.5Z
             M131 116h-16.5a2.75 2.75 0 0 0-2.4 4.1L131 152Z
             M137 116h16.5a2.75 2.75 0 0 1 2.4 4.1L137 152Z"
        />
        <text
          x="512"
          y={512 + (size * 5) / 18}
          textAnchor="middle"
          fontSize={size}
          textLength={width}
          lengthAdjust="spacingAndGlyphs"
          textRendering="geometricPrecision"
        >
          {text}
        </text>
      </svg>
    </span>
  )
}

function NftThumbnail({ nft }: { nft: WalletNft }) {
  const [src, setSrc] = useState<string | null>(null)
  const image = useRef<HTMLImageElement>(null)
  useEffect(() => {
    if (image.current || !nft.thumbnailKey) return
    let current = true
    void walletClient
      .getNftThumbnail(nft.thumbnailKey)
      .then((result) => {
        if (current) setSrc(result)
      })
      .catch(() => undefined)
    return () => {
      current = false
    }
  }, [nft])
  return src ? (
    <img
      ref={image}
      src={src}
      alt=""
      className="aspect-square w-full bg-muted object-contain"
      onError={() => setSrc(null)}
    />
  ) : (
    <span className="grid aspect-square w-full place-items-center bg-muted text-muted-foreground">
      <ImageIcon className="size-7" aria-hidden="true" />
    </span>
  )
}

export function AssetThumbnail({
  nft,
  src = nft?.thumbnail,
  name = nft?.name,
}: {
  nft?: WalletNft
  src?: string
  name?: string
}) {
  if (nft?.dnsKind === 'ton' && name && TON_DNS_ROOT_REGEX.test(name)) return <TonDnsArtwork domain={name} />
  if (nft?.thumbnailKey) return <NftThumbnail key={nft.thumbnailKey} nft={nft} />
  const Icon = nft ? ImageIcon : Coins
  const shape = nft ? 'aspect-square w-full' : 'size-8 shrink-0 rounded-full'
  return src ? (
    <img src={src} alt="" className={cn('object-contain', shape, nft && 'bg-muted')} />
  ) : (
    <span className={cn('grid place-items-center bg-muted text-muted-foreground', shape)}>
      <Icon className={nft ? 'size-7' : 'size-4'} aria-hidden="true" />
    </span>
  )
}

type AssetPage = Awaited<ReturnType<typeof walletClient.getJettons> | ReturnType<typeof walletClient.getNfts>>

interface AssetSnapshot {
  items: Array<WalletJetton | WalletNft>
  nextOffset: number | null
  pageCount: number
}

const ASSET_REFRESH_INTERVAL = 30_000

export function WalletAssetList({
  kind,
  active,
  refresh,
  compact,
  onSelectNft,
}: {
  kind: 'jettons' | 'nfts'
  active: boolean
  refresh: number
  compact?: boolean
  onSelectNft?: NftSelection
}) {
  const { t } = useTranslation('wallet')
  const [snapshot, setSnapshot] = useState<AssetSnapshot | null>(null)
  const [won, setWon] = useState<WalletNft[]>([])
  const [status, setStatus] = useState<'loading' | 'ready' | 'disabled' | 'error'>('loading')
  const cache = useRef<AssetSnapshot | null>(null)
  const pendingPages = useRef(new Map<number, Promise<AssetPage>>())
  const loadMore = useRef<(() => void) | null>(null)
  const owned = snapshot?.items ?? []
  const addresses = won.length ? new Set(owned.map(assetAddress)) : null
  const items = addresses ? [...won.filter((item) => !addresses.has(item.address)), ...owned] : owned
  const nextOffset = snapshot?.nextOffset ?? null

  useEffect(() => {
    if (!active) return
    let current = true
    let pending: 'refresh' | 'append' | null = null
    let appendQueued = false
    const requests = pendingPages.current

    function fetchPage(offset: number): Promise<AssetPage> {
      const pendingPage = requests.get(offset)
      if (pendingPage) return pendingPage
      const request = kind === 'nfts' ? walletClient.getNfts(offset) : walletClient.getJettons(offset)
      const page = request.finally(() => requests.delete(offset))
      requests.set(offset, page)
      return page
    }

    async function load(mode: 'refresh' | 'append') {
      if (pending) {
        if (mode === 'append' && pending === 'refresh') appendQueued = true
        return
      }

      const previous = cache.current
      let offset = mode === 'append' ? (previous?.nextOffset ?? null) : 0
      if (offset === null) return
      pending = mode

      const assets = new Map(
        mode === 'append' && previous ? previous.items.map((item) => [assetAddress(item), item]) : []
      )
      const pagesToRead = mode === 'append' ? 1 : (previous?.pageCount ?? 1)
      let pageCount = mode === 'append' ? (previous?.pageCount ?? 0) : 0
      let nftSession: number | undefined

      try {
        for (let page = 0; page < pagesToRead && offset !== null; page++) {
          const result = await fetchPage(offset)
          if (!current) return
          if (result.status === 'disabled') {
            cache.current = null
            setSnapshot(null)
            setWon([])
            setStatus('disabled')
            return
          }
          if (offset === 0 && 'nfts' in result) nftSession = result.session
          for (const item of 'jettons' in result ? result.jettons : result.nfts) assets.set(assetAddress(item), item)
          offset = result.nextOffset
          pageCount++
        }
        const updated = { items: [...assets.values()], nextOffset: offset, pageCount }
        cache.current = updated
        setSnapshot(updated)
        if (nftSession !== undefined) {
          if (updated.items.length) setStatus('ready')
          const auctions = await walletClient.getWonDnsAuctions(nftSession).catch(() => null)
          if (!current) return
          setWon(auctions?.status === 'ready' ? auctions.nfts : [])
        }
        setStatus('ready')
      } catch {
        if (current && (!previous || mode === 'append')) setStatus('error')
      } finally {
        pending = null
        if (current && appendQueued) {
          appendQueued = false
          void load('append')
        }
      }
    }

    loadMore.current = () => void load('append')
    void load('refresh')
    const interval = window.setInterval(() => void load('refresh'), ASSET_REFRESH_INTERVAL)
    return () => {
      current = false
      loadMore.current = null
      window.clearInterval(interval)
    }
  }, [active, kind, refresh])

  return (
    <>
      {items.length > 0 && (
        <ul
          className={cn(
            kind === 'nfts'
              ? cn('grid gap-2', compact ? 'grid-cols-2' : 'grid-cols-3')
              : 'divide-y divide-border-subtle'
          )}
        >
          {items.map((item) => (
            <li
              key={assetAddress(item)}
              className={
                'master' in item
                  ? 'flex items-center gap-3 px-4 py-2'
                  : 'min-w-0 overflow-hidden rounded-card border border-border-subtle bg-card'
              }
            >
              {'master' in item ? (
                <>
                  <AssetThumbnail src={item.logo} />
                  <p className="min-w-0 flex-1 truncate font-medium" dir="auto" title={item.name ?? item.master}>
                    {item.symbol ?? item.name ?? truncateAddress(item.master, 8, 6)}
                  </p>
                  <p className="min-w-0 break-all text-right text-sm tabular-nums" dir="ltr">
                    {item.decimals === undefined
                      ? t('jettons.baseUnits', { balance: item.balance })
                      : [formatJettonBalance(item.balance, item.decimals), item.symbol].filter(Boolean).join(' ')}
                  </p>
                </>
              ) : (
                <button
                  type="button"
                  className="block w-full text-left transition-colors hover:bg-elevation-3 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                  onClick={(event) => onSelectNft?.(item, event.currentTarget)}
                >
                  <AssetThumbnail nft={item} />
                  <div className="px-2.5 py-2">
                    <p className="truncate text-sm font-medium" dir="auto" title={item.address}>
                      {item.name ?? truncateAddress(item.address, 8, 6)}
                    </p>
                    {item.collection && (
                      <p className="truncate text-xs text-muted-foreground" dir="auto" title={item.collection}>
                        {item.collection}
                      </p>
                    )}
                  </div>
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {status === 'loading' && (
        <p role="status" className="px-4 py-3 text-sm text-muted-foreground">
          {t(`${kind}.loading`)}
        </p>
      )}
      {status === 'disabled' && <p className="px-4 py-3 text-sm text-muted-foreground">{t(`${kind}.disabled`)}</p>}
      {status === 'error' && (
        <p role="alert" className="px-4 py-3 text-sm text-destructive">
          {t(`${kind}.error`)}
        </p>
      )}
      {status === 'ready' && items.length === 0 && nextOffset === null && (
        <p className="px-4 py-3 text-sm text-muted-foreground">{t(`${kind}.empty`)}</p>
      )}
      {nextOffset !== null && (
        <Button type="button" variant="ghost" size="sm" className="m-2" onClick={() => loadMore.current?.()}>
          {t(`${kind}.more`)}
        </Button>
      )}
    </>
  )
}
