import { memo, useEffect, useId, useState, type KeyboardEvent } from 'react'
import { ArrowUp, ArrowDown, Globe, Clock, XCircle, Coins } from 'lucide-react'
import { cn } from '@/lib/utils'
import { truncateAddress } from '@/lib/format'
import { formatJettonBalance, formatTonAmount } from '@/lib/ton-utils'
import { useTranslation } from 'react-i18next'
import type { WalletTransaction } from '@shared/types'
import type { WalletJetton } from '@shared/ipc-contract/wallet'
import { Button } from '@/components/ui/button'
import { InsetGroup } from '@/components/ui/ios/InsetGroup'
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

        const TypeIcon = isX402 ? Globe : isSend ? ArrowUp : ArrowDown
        const StatusIcon = tx.status === 'failed' ? XCircle : tx.status === 'pending' ? Clock : null
        const statusColor = tx.status === 'failed' ? 'text-destructive' : 'text-warning'

        const amountColor = isReceive ? 'text-success' : 'text-foreground'
        const amountPrefix = isReceive ? '+' : '-'

        const jetton = tx.jetton
        const counterparty = jetton?.sender ?? tx.address
        const subtitle = isX402
          ? (tx.x402Domain ?? t('history.x402Payment'))
          : `${isReceive ? t('history.from', { defaultValue: 'from' }) : t('history.to', { defaultValue: 'to' })} ${truncateAddress(counterparty, 6, 4)}`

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
                  {tx.reserveKeyRegistration ? t('reserveKeys.activity') : t(`history.types.${tx.type}`)}
                </span>
                <span className={cn('shrink-0 text-[15px] font-semibold tabular-nums', amountColor)}>
                  {amountPrefix}
                  {jetton
                    ? jetton.decimals === undefined
                      ? t('jettons.baseUnits', { balance: jetton.amount })
                      : `${formatJettonBalance(jetton.amount, jetton.decimals)} ${jetton.symbol ?? t('tabs.jettons')}`
                    : `${formatTonAmount(tx.amount)} GRAM`}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 text-[13px] text-muted-foreground">
                <span className="truncate">{subtitle}</span>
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

const overviewTabs = ['transactions', 'jettons'] as const

export function WalletOverviewTabs({
  jettonRefresh,
  ...transactionList
}: TransactionListProps & {
  jettonRefresh: number
}) {
  const { t } = useTranslation('wallet')
  const id = useId()
  const [activeTab, setActiveTab] = useState<(typeof overviewTabs)[number]>('transactions')

  function navigateTabs(event: KeyboardEvent<HTMLButtonElement>) {
    let next: (typeof overviewTabs)[number]
    switch (event.key) {
      case 'ArrowLeft':
      case 'ArrowRight':
        next = activeTab === 'transactions' ? 'jettons' : 'transactions'
        break
      case 'Home':
        next = 'transactions'
        break
      case 'End':
        next = 'jettons'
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
      <div role="tablist" aria-label={t('page.title')} className="mb-2 flex gap-1 rounded-lg bg-muted p-1">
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
      {overviewTabs.map((tab) => (
        <div
          key={tab}
          id={`${id}-${tab}-panel`}
          role="tabpanel"
          aria-labelledby={`${id}-${tab}-tab`}
          hidden={activeTab !== tab}
          tabIndex={0}
        >
          {activeTab === tab && (
            <InsetGroup bodyClassName="py-1">
              {tab === 'transactions' ? <TransactionList {...transactionList} /> : <JettonList key={jettonRefresh} />}
            </InsetGroup>
          )}
        </div>
      ))}
    </>
  )
}

function JettonList() {
  const { t } = useTranslation('wallet')
  const [jettons, setJettons] = useState<WalletJetton[]>([])
  const [offset, setOffset] = useState(0)
  const [nextOffset, setNextOffset] = useState<number | null>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'disabled' | 'error'>('loading')

  useEffect(() => {
    let current = true
    void walletClient
      .getJettons(offset)
      .then((result) => {
        if (!current) return
        setStatus(result.status)
        if (result.status === 'disabled') {
          setJettons([])
          setNextOffset(null)
          return
        }
        setJettons((previous) => {
          const assets = new Map(previous.map((jetton) => [jetton.master, jetton]))
          for (const jetton of result.jettons) assets.set(jetton.master, jetton)
          return [...assets.values()]
        })
        setNextOffset(result.nextOffset)
      })
      .catch(() => {
        if (current) setStatus('error')
      })
    return () => {
      current = false
    }
  }, [offset])

  return (
    <>
      {jettons.length > 0 && (
        <ul className="divide-y divide-border-subtle">
          {jettons.map(({ master, balance, name, symbol, decimals, logo }) => (
            <li key={master} className="flex items-center gap-3 px-4 py-2">
              {logo ? (
                <img src={logo} alt="" className="size-8 shrink-0 rounded-full object-contain" />
              ) : (
                <span className="grid size-8 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground">
                  <Coins className="size-4" aria-hidden="true" />
                </span>
              )}
              <p className="min-w-0 flex-1 truncate font-medium" dir="auto" title={master}>
                {name ?? symbol ?? truncateAddress(master, 8, 6)}
              </p>
              <p className="min-w-0 break-all text-right text-sm tabular-nums" dir="ltr">
                {decimals === undefined
                  ? t('jettons.baseUnits', { balance })
                  : [formatJettonBalance(balance, decimals), symbol].filter(Boolean).join(' ')}
              </p>
            </li>
          ))}
        </ul>
      )}
      {status === 'loading' && (
        <p role="status" className="px-4 py-3 text-sm text-muted-foreground">
          {t('jettons.loading')}
        </p>
      )}
      {status === 'disabled' && <p className="px-4 py-3 text-sm text-muted-foreground">{t('jettons.disabled')}</p>}
      {status === 'error' && (
        <p role="alert" className="px-4 py-3 text-sm text-destructive">
          {t('jettons.error')}
        </p>
      )}
      {status === 'ready' && jettons.length === 0 && nextOffset === null && (
        <p className="px-4 py-3 text-sm text-muted-foreground">{t('jettons.empty')}</p>
      )}
      {status === 'ready' && nextOffset !== null && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="m-2"
          onClick={() => {
            setStatus('loading')
            setOffset(nextOffset)
          }}
        >
          {t('jettons.more')}
        </Button>
      )}
    </>
  )
}
