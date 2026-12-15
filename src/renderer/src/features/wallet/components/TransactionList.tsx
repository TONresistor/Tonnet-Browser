import { memo, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { ArrowUp, ArrowDown, ShieldCheck, Globe, Clock, XCircle, Coins, ImageIcon, ArrowLeft, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { truncateAddress } from '@/lib/format'
import { formatJettonBalance, formatTonAmount } from '@/lib/ton-utils'
import { useTranslation } from 'react-i18next'
import type { WalletTransaction } from '@shared/types'
import type { WalletJetton, WalletNft } from '@shared/ipc-contract/wallet'
import { Button } from '@/components/ui/button'
import { InsetGroup } from '@/components/ui/ios/InsetGroup'
import { AddressChip } from '@/components/ui/ios/AddressChip'
import { WalletNftDns } from './WalletNftDns'
import { walletClient } from '@/features/wallet/client'

interface TransactionListProps {
  transactions: WalletTransaction[]
  onSelect?: (tx: WalletTransaction) => void
  compact?: boolean
}

function formatDate(ts: number, locale?: string): string {
  return new Date(ts).toLocaleString(locale, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function formatDateCompact(ts: number, locale?: string): string {
  const d = new Date(ts)
  const now = new Date()
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
  }
  return d.toLocaleDateString(locale, { month: 'short', day: 'numeric' })
}

export const TransactionList = memo(function TransactionList({
  transactions,
  onSelect,
  compact,
}: TransactionListProps) {
  const { t, i18n } = useTranslation('wallet')

  if (transactions.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 py-8 text-muted-foreground">
        <Clock className="h-5 w-5 opacity-40" />
        <p className="text-[13px]">{t('history.empty')}</p>
      </div>
    )
  }

  return (
    <div className="divide-y divide-border-subtle">
      {transactions.map((tx) => {
        const isReceive = tx.type === 'receive'
        const isSend = tx.type === 'send'
        const isX402 = tx.type === 'x402'

        const published = tx.reserveKeyHashes && tx.status === 'confirmed'
        const TypeIcon = tx.reserveKeyHashes ? ShieldCheck : isX402 ? Globe : isSend ? ArrowUp : ArrowDown
        const StatusIcon = tx.status === 'failed' ? XCircle : tx.status === 'pending' ? Clock : null
        const statusColor = tx.status === 'failed' ? 'text-destructive' : 'text-warning'

        const amountColor = isReceive ? 'text-success' : 'text-foreground'
        const amountPrefix = isReceive ? '+' : '-'

        const jetton = tx.jetton
        const nft = tx.nft
        const counterparty = isReceive ? (nft?.sender ?? jetton?.sender ?? tx.address) : tx.address

        return (
          <button
            key={tx.id}
            type="button"
            onClick={() => onSelect?.(tx)}
            className="flex w-full items-center gap-3 px-4 py-1.5 text-left transition-colors hover:bg-elevation-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <div
              className={cn(
                'flex h-9 w-9 shrink-0 items-center justify-center rounded-full',
                isReceive ? 'bg-success' : 'bg-primary'
              )}
            >
              <TypeIcon className="h-[18px] w-[18px] text-identity-foreground" strokeWidth={2.5} aria-hidden="true" />
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-[15px] font-medium text-foreground">
                  {nft
                    ? t('nfts.received')
                    : published
                      ? t('reserveKeys.title')
                      : tx.reserveKeyRegistration
                        ? t('reserveKeys.activity')
                        : t(`history.types.${tx.type}`)}
                </span>
                {published ? (
                  <span className="shrink-0 text-sm font-medium text-success">{t('reserveKeys.published')}</span>
                ) : nft ? (
                  <span className="truncate text-right text-[15px] font-medium" dir="auto">
                    {nft.name ?? truncateAddress(nft.address, 8, 6)}
                  </span>
                ) : (
                  <span className={cn('shrink-0 text-[15px] font-semibold tabular-nums', amountColor)}>
                    {amountPrefix}
                    {jetton
                      ? jetton.decimals === undefined
                        ? t('jettons.baseUnits', { balance: jetton.amount })
                        : `${formatJettonBalance(jetton.amount, jetton.decimals)} ${jetton.symbol ?? t('tabs.jettons')}`
                      : `${formatTonAmount(tx.amount)} GRAM`}
                  </span>
                )}
              </div>
              <div className="flex items-center justify-between gap-2 text-[13px] text-muted-foreground">
                <span className="truncate">
                  {isX402 ? (
                    (tx.x402Domain ?? t('history.x402Payment'))
                  ) : (
                    <bdi dir="ltr" className="text-card-foreground/80">
                      {truncateAddress(counterparty, 6, 4)}
                    </bdi>
                  )}
                </span>
                <span className="flex shrink-0 items-center gap-1.5">
                  {StatusIcon && (
                    <span className={cn('flex items-center gap-1', statusColor)}>
                      <StatusIcon className="h-3 w-3" aria-hidden="true" />
                      <span className="sr-only">{t(`history.status.${tx.status}`)}</span>
                    </span>
                  )}
                  {(compact ? formatDateCompact : formatDate)(tx.timestamp, i18n.language)}
                </span>
              </div>
            </div>
          </button>
        )
      })}
    </div>
  )
})

const overviewTabs = ['transactions', 'jettons', 'nfts'] as const

type NftSelection = (nft: WalletNft, card: HTMLButtonElement) => void

export function useWalletNftDetail(scope: string) {
  const [selection, setSelection] = useState<{ nft: WalletNft; scope: string } | null>(null)
  const sourceCard = useRef<HTMLButtonElement>(null)
  const selectedNft = selection?.scope === scope ? selection.nft : null

  useLayoutEffect(() => {
    if (selectedNft || !sourceCard.current) return
    sourceCard.current.focus({ preventScroll: true })
    sourceCard.current = null
  }, [selectedNft])

  const openNft: NftSelection = (nft, card) => {
    sourceCard.current = card
    setSelection({ nft, scope })
  }
  return { selectedNft, openNft, closeNft: () => setSelection(null) }
}

export function WalletNftDetail({
  nft,
  onTransferred,
  onBack,
  onClose,
  compact,
}: {
  nft: WalletNft
  onTransferred: () => void
  onBack: () => void
  onClose?: () => void
  compact?: boolean
}) {
  const { t } = useTranslation('wallet')
  const id = useId()
  const backButton = useRef<HTMLButtonElement>(null)
  const chainFields = [
    { label: t('nfts.address'), value: nft.address, copy: t('nfts.copyAddress') },
    { label: t('nfts.owner'), value: nft.ownerAddress, copy: t('nfts.copyOwnerAddress') },
    {
      label: t('nfts.saleStatus'),
      value: nft.onSale === undefined ? undefined : t(nft.onSale ? 'nfts.onSale' : 'nfts.notOnSale'),
    },
  ]
  useLayoutEffect(() => backButton.current?.focus({ preventScroll: true }), [])
  const backControl = (
    <Button ref={backButton} type="button" variant="glass" size="sm" className="gap-1.5" onClick={onBack}>
      <ArrowLeft className="size-4" aria-hidden="true" />
      {t('send.back')}
    </Button>
  )

  return (
    <section
      aria-labelledby={id}
      className={cn(
        'absolute inset-0 z-10 flex min-h-0 flex-col overflow-hidden',
        compact ? 'bg-[hsl(var(--elevation-1))]' : 'bg-background-secondary'
      )}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          onBack()
        }
      }}
    >
      {compact && (
        <header className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-3 py-1.5">
          {backControl}
          {onClose && (
            <Button
              type="button"
              variant="glass"
              size="icon"
              className="size-8"
              onClick={onClose}
              aria-label={t('common:buttons.close')}
            >
              <X className="size-3.5" aria-hidden="true" />
            </Button>
          )}
        </header>
      )}
      <div className={cn('min-h-0 flex-1 overflow-auto', compact ? 'p-3' : 'p-4')}>
        <div className="mx-auto max-w-md space-y-4">
          {!compact && backControl}
          <div className="space-y-4">
            <div
              className={cn(
                'mx-auto w-full overflow-hidden rounded-card border border-border-subtle',
                compact ? 'max-w-56' : 'max-w-80'
              )}
            >
              <AssetThumbnail src={nft.thumbnail} nft />
            </div>
            <div className="min-w-0 space-y-2 text-center">
              <div>
                <h2
                  id={id}
                  className={cn('break-words font-semibold text-heading', compact ? 'text-lg' : 'text-2xl')}
                  dir="auto"
                >
                  {nft.name ?? t('tabs.nfts')}
                </h2>
                {(nft.collection || nft.collectionAddress) && (
                  <div className="flex min-w-0 items-center justify-center gap-1 text-sm text-muted-foreground">
                    <span className="truncate" dir="auto" title={nft.collectionDescription ?? nft.collection}>
                      {nft.collection ?? t('nfts.collection')}
                    </span>
                    {nft.collectionAddress && (
                      <AddressChip
                        address={nft.collectionAddress}
                        displayAddress=""
                        label={t('nfts.copyCollectionAddress')}
                        copiedLabel={t('receive.copied')}
                        className="size-6 shrink-0 justify-center bg-transparent p-0 [&>span:first-child]:hidden"
                      />
                    )}
                  </div>
                )}
              </div>
              {nft.description && (
                <p className="whitespace-pre-line break-words text-sm text-card-foreground" dir="auto">
                  {nft.description}
                </p>
              )}
            </div>
          </div>
          {nft.dnsKind && <WalletNftDns key={nft.address} address={nft.address} onTransferred={onTransferred} />}
          {Boolean(nft.attributes?.length) && (
            <div>
              <h3 className="mb-1 text-xs font-semibold text-heading">{t('nfts.attributes')}</h3>
              <dl className="grid grid-cols-2 gap-1.5">
                {nft.attributes?.map(({ label, value }, index) => (
                  <div
                    key={`${label}-${index}`}
                    className="min-w-0 rounded-lg border border-border-subtle bg-card px-2 py-1"
                  >
                    <dt className="break-words text-xs text-muted-foreground" dir="auto">
                      {label}
                    </dt>
                    <dd className="break-words text-xs font-medium" dir="auto">
                      {value}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
          <dl className="divide-y divide-border-subtle rounded-card border border-border-subtle bg-card">
            {chainFields.map(
              ({ label, value, copy }) =>
                value !== undefined && (
                  <div key={label} className="flex min-h-8 items-center justify-between gap-2 px-3 py-1 text-xs">
                    <dt className="shrink-0 text-muted-foreground">{label}</dt>
                    <dd className="min-w-0 truncate text-right" dir="auto" title={value}>
                      {copy ? (
                        <AddressChip
                          address={value}
                          startChars={5}
                          endChars={4}
                          label={copy}
                          copiedLabel={t('receive.copied')}
                          className="bg-transparent px-0 py-0.5"
                        />
                      ) : (
                        value
                      )}
                    </dd>
                  </div>
                )
            )}
          </dl>
        </div>
      </div>
    </section>
  )
}

export function WalletOverviewTabs({
  assetRefresh,
  onSelectNft,
  ...transactionList
}: TransactionListProps & {
  assetRefresh: number
  onSelectNft: NftSelection
}) {
  const { t } = useTranslation('wallet')
  const id = useId()
  const [activeTab, setActiveTab] = useState<(typeof overviewTabs)[number]>('transactions')
  const lastUnindexedJettonAt = transactionList.transactions.reduce(
    (latest, tx) =>
      tx.type === 'send' && tx.jetton && tx.hash && !tx.jetton.settlement && tx.status !== 'failed'
        ? Math.max(latest, tx.timestamp)
        : latest,
    0
  )

  useEffect(() => {
    if (activeTab !== 'transactions' || Date.now() - lastUnindexedJettonAt > 120_000) return
    let current = true
    let timer: number | undefined
    async function refresh() {
      await walletClient.getHistory().catch(() => undefined)
      if (current && Date.now() - lastUnindexedJettonAt <= 120_000)
        timer = window.setTimeout(() => void refresh(), 10_000)
    }
    timer = window.setTimeout(() => void refresh(), 2_000)
    return () => {
      current = false
      window.clearTimeout(timer)
    }
  }, [activeTab, lastUnindexedJettonAt])

  function navigateTabs(event: KeyboardEvent<HTMLButtonElement>) {
    let next: (typeof overviewTabs)[number]
    switch (event.key) {
      case 'ArrowLeft':
      case 'ArrowRight': {
        const direction = event.key === 'ArrowLeft' ? -1 : 1
        const index = overviewTabs.indexOf(activeTab)
        next = overviewTabs[(index + direction + overviewTabs.length) % overviewTabs.length]
        break
      }
      case 'Home':
        next = 'transactions'
        break
      case 'End':
        next = 'nfts'
        break
      default:
        return
    }
    event.preventDefault()
    setActiveTab(next)
    document.getElementById(`${id}-${next}-tab`)?.focus()
  }

  return (
    <>
      <div
        className={cn(
          'sticky top-0 z-[1] pb-2',
          transactionList.compact ? 'bg-[hsl(var(--elevation-1))]' : 'bg-background-secondary'
        )}
      >
        <div role="tablist" aria-label={t('page.title')} className="flex gap-1 rounded-lg bg-muted p-1">
          {overviewTabs.map((tab) => (
            <Button
              key={tab}
              id={`${id}-${tab}-tab`}
              type="button"
              role="tab"
              aria-selected={activeTab === tab}
              aria-controls={`${id}-${tab}-panel`}
              tabIndex={activeTab === tab ? 0 : -1}
              variant="ghost"
              size="sm"
              className={cn('flex-1', activeTab === tab && 'bg-card text-foreground shadow-sm')}
              onClick={() => setActiveTab(tab)}
              onKeyDown={navigateTabs}
            >
              {t(`tabs.${tab}`)}
            </Button>
          ))}
        </div>
      </div>
      {overviewTabs.map((tab) => (
        <div
          key={tab}
          id={`${id}-${tab}-panel`}
          role="tabpanel"
          aria-labelledby={`${id}-${tab}-tab`}
          hidden={activeTab !== tab}
          tabIndex={0}
        >
          {tab === 'nfts' ? (
            <WalletAssetList
              kind="nfts"
              active={activeTab === tab}
              refresh={assetRefresh}
              compact={transactionList.compact}
              onSelectNft={onSelectNft}
            />
          ) : tab === 'transactions' && transactionList.transactions.length === 0 ? (
            <TransactionList {...transactionList} />
          ) : (
            <InsetGroup bodyClassName="py-1">
              {tab === 'transactions' ? (
                <TransactionList {...transactionList} />
              ) : (
                <WalletAssetList kind="jettons" active={activeTab === tab} refresh={assetRefresh} />
              )}
            </InsetGroup>
          )}
        </div>
      ))}
    </>
  )
}

function assetAddress(item: WalletJetton | WalletNft): string {
  return 'master' in item ? item.master : item.address
}

function AssetThumbnail({ src, nft = false }: { src?: string; nft?: boolean }) {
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

function WalletAssetList({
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
