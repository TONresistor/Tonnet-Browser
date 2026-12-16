import { useEffect, useRef, useState } from 'react'
import { Coins, ImageIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { WalletJetton, WalletNft } from '@shared/ipc-contract/wallet'
import { Button } from '@/components/ui/button'
import { truncateAddress } from '@/lib/format'
import { formatJettonBalance } from '@/lib/ton-utils'
import { cn } from '@/lib/utils'
import { walletClient } from '../client'

export type NftSelection = (nft: WalletNft, card: HTMLButtonElement) => void

function assetAddress(item: WalletJetton | WalletNft): string {
  return 'master' in item ? item.master : item.address
}

export function AssetThumbnail({ src, nft = false }: { src?: string; nft?: boolean }) {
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
  const [status, setStatus] = useState<'loading' | 'ready' | 'disabled' | 'error'>('loading')
  const cache = useRef<AssetSnapshot | null>(null)
  const pendingPages = useRef(new Map<number, Promise<AssetPage>>())
  const loadMore = useRef<(() => void) | null>(null)
  const items = snapshot?.items ?? []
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

      try {
        for (let page = 0; page < pagesToRead && offset !== null; page++) {
          const result = await fetchPage(offset)
          if (!current) return
          if (result.status === 'disabled') {
            cache.current = null
            setSnapshot(null)
            setStatus('disabled')
            return
          }
          for (const item of 'jettons' in result ? result.jettons : result.nfts) assets.set(assetAddress(item), item)
          offset = result.nextOffset
          pageCount++
        }
        const updated = { items: [...assets.values()], nextOffset: offset, pageCount }
        cache.current = updated
        setSnapshot(updated)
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
                  <AssetThumbnail src={item.thumbnail} nft />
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
