import { memo, useEffect, useId, useState, type KeyboardEvent } from 'react'
import { ArrowUp, ArrowDown, ShieldCheck, Globe, Clock, XCircle } from 'lucide-react'
import { cn } from '@/lib/utils'
import { truncateAddress } from '@/lib/format'
import { formatJettonBalance, formatTonAmount } from '@/lib/ton-utils'
import { useTranslation } from 'react-i18next'
import type { WalletTransaction } from '@shared/types'
import { AuctionIcon } from '@/components/ui/AppIcon'
import { Button } from '@/components/ui/button'
import { InsetGroup } from '@/components/ui/ios/InsetGroup'
import { walletClient } from '../client'
import { WalletAssetList, type NftSelection } from './WalletAssetList'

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
        const auctionTitle = tx.dnsAuctionDomain
          ? t(isReceive ? 'history.auctionRefund' : 'history.auction')
          : undefined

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
              {tx.dnsAuctionDomain ? (
                <AuctionIcon className="size-6 text-identity-foreground" />
              ) : (
                <TypeIcon className="h-[18px] w-[18px] text-identity-foreground" strokeWidth={2.5} aria-hidden="true" />
              )}
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate text-[15px] font-medium text-foreground" title={auctionTitle}>
                  {auctionTitle
                    ? compact
                      ? t(isReceive ? 'history.dnsRefund' : 'history.dnsBid')
                      : auctionTitle
                    : nft
                      ? t(isReceive ? 'nfts.received' : 'nfts.sent')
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
                  <span
                    className={cn('shrink-0 whitespace-nowrap text-[15px] font-semibold tabular-nums', amountColor)}
                  >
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
                  {tx.dnsAuctionDomain ? (
                    <bdi dir="ltr" title={tx.dnsAuctionDomain}>
                      {tx.dnsAuctionDomain}
                    </bdi>
                  ) : isX402 ? (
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
          transactionList.compact ? 'bg-elevation-1' : 'bg-background-secondary'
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
              className={cn(
                'flex-1 hover:text-foreground',
                activeTab === tab ? 'bg-card text-foreground shadow-sm hover:bg-card' : 'hover:bg-card/45'
              )}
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
