import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { WalletAssetPageQuery, WalletJetton, WalletNft } from '@shared/ipc-contract/wallet'
import { Button } from '@/components/ui/button'
import { truncateAddress } from '@/lib/format'
import { formatJettonBalance } from '@/lib/ton-utils'
import { cn } from '@/lib/utils'
import { walletClient } from '../client'
import { useWalletStore, type AssetSnapshot } from '../store'
import { AssetThumbnail } from './AssetThumbnail'

export type NftSelection = (nft: WalletNft, card: HTMLButtonElement) => void

function assetAddress(item: WalletJetton | WalletNft): string {
  return 'master' in item ? item.master : item.address
}

const ASSET_REFRESH_INTERVAL = 30_000
type AssetPage = Awaited<ReturnType<typeof walletClient.getJettons> | ReturnType<typeof walletClient.getNfts>>

interface AssetListProps {
  kind: 'jettons' | 'nfts'
  active: boolean
  refresh: number
  compact?: boolean
  onSelectNft?: NftSelection
}

export function WalletAssetList(props: AssetListProps) {
  const cache = useWalletStore((state) => state.assetCache)
  const session = useWalletStore((state) => state.sessionRevision)
  return <SessionAssetList {...props} key={cache.revision} session={session} pages={cache.pages} />
}

function SessionAssetList({
  kind,
  active,
  refresh,
  compact,
  onSelectNft,
  session,
  pages,
}: AssetListProps & { session: number; pages: Map<'jettons' | 'nfts', AssetSnapshot> }) {
  const { t } = useTranslation('wallet')
  const [snapshot, setSnapshot] = useState(() => pages.get(kind))
  const won = snapshot?.won ?? []
  const [status, setStatus] = useState<'loading' | 'ready' | 'disabled' | 'error'>(snapshot ? 'ready' : 'loading')
  // On a remount show the cached page immediately, then revalidate it once visible.
  const lastRefresh = useRef(snapshot ? -1 : refresh)
  const loadMore = useRef<(() => void) | null>(null)
  const owned = snapshot?.items ?? []
  const addresses = won.length ? new Set(owned.map(assetAddress)) : null
  const items = addresses ? [...won.filter((item) => !addresses.has(item.address)), ...owned] : owned
  const nextOffset = snapshot?.nextOffset ?? null

  useEffect(() => {
    let current = true
    let pending = false
    let appendQueued = false
    const manual = lastRefresh.current !== refresh
    if (active) lastRefresh.current = refresh

    function publish(next: AssetSnapshot) {
      pages.set(kind, next)
      setSnapshot(next)
      setStatus('ready')
    }

    async function load(append = false) {
      if (pending) {
        if (append) appendQueued = true
        return
      }
      const previous = pages.get(kind)
      let offset = append ? (previous?.nextOffset ?? null) : 0
      if (offset === null) return
      pending = true
      const assets = new Map(append && previous ? previous.items.map((item) => [assetAddress(item), item]) : [])
      const pagesToRead = append ? 1 : (previous?.pageCount ?? 1)
      let pageCount = append ? (previous?.pageCount ?? 0) : 0
      try {
        for (let page = 0; page < pagesToRead && offset !== null; page++) {
          const query: WalletAssetPageQuery = { offset, session, background: !active }
          const result: AssetPage = await (kind === 'nfts'
            ? walletClient.getNfts(query)
            : walletClient.getJettons(query))
          if (!current) return
          if (result.status === 'disabled') {
            pages.delete(kind)
            setSnapshot(undefined)
            setStatus('disabled')
            return
          }
          for (const item of 'jettons' in result ? result.jettons : result.nfts) assets.set(assetAddress(item), item)
          offset = result.nextOffset
          pageCount++
        }
        publish({
          items: [...assets.values()],
          nextOffset: offset,
          pageCount,
          updatedAt: append && previous ? previous.updatedAt : Date.now(),
          won: pages.get(kind)?.won,
          wonAt: pages.get(kind)?.wonAt,
        })
      } catch {
        if (current && (!previous || append)) setStatus('error')
      } finally {
        pending = false
        if (current && appendQueued) {
          appendQueued = false
          void load(true)
        }
      }
    }

    const cached = pages.get(kind)
    if (cached) {
      setSnapshot(cached)
      setStatus('ready')
    }
    // Warm only the first page of hidden tabs. Revalidate visible balances
    // without discarding the last successful result.
    if (!cached || (active && (manual || Date.now() - cached.updatedAt >= ASSET_REFRESH_INTERVAL))) void load()
    loadMore.current = () => void load(true)
    const interval = active ? window.setInterval(() => void load(), ASSET_REFRESH_INTERVAL) : undefined
    return () => {
      current = false
      loadMore.current = null
      window.clearInterval(interval)
    }
  }, [active, kind, refresh, pages, session])

  const updatedAt = snapshot?.updatedAt
  useEffect(() => {
    if (!active || kind !== 'nfts' || updatedAt === undefined || pages.get(kind)?.wonAt === updatedAt) return
    let current = true
    void walletClient
      .getWonDnsAuctions(session)
      .then((result) => {
        const latest = pages.get(kind)
        if (!current || !latest || latest.updatedAt !== updatedAt) return
        if (result.status === 'disabled') {
          pages.delete(kind)
          setSnapshot(undefined)
          setStatus('disabled')
          return
        }
        const next = { ...latest, won: result.nfts, wonAt: updatedAt }
        pages.set(kind, next)
        setSnapshot(next)
      })
      .catch(() => {
        if (current && pages.get(kind)?.updatedAt === updatedAt)
          setSnapshot((previous) => previous && { ...previous, won: previous.won ?? [] })
      })
    return () => {
      current = false
    }
  }, [active, kind, pages, session, updatedAt])

  if (!active) return null
  const waitingForAuctions = kind === 'nfts' && snapshot && snapshot.won === undefined && !items.length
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
                  <AssetThumbnail src={item.logo} thumbnailKey={item.thumbnailKey} />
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
      {(status === 'loading' || waitingForAuctions) && (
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
      {status === 'ready' && !waitingForAuctions && items.length === 0 && nextOffset === null && (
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
