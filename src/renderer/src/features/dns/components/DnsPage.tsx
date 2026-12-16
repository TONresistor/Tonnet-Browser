import { useState, useCallback, useEffect, memo } from 'react'
import { Search, LoaderCircle, Copy, Check, ExternalLink, ArrowRight } from 'lucide-react'
import type { ReactNode } from 'react'
import type { DnsListing } from '@shared/ipc-contract/wallet'
import tonLogo from '@/assets/ton.svg'
import { AppIcon, AuctionIcon } from '@/components/ui/AppIcon'
import { tonToNano, isTonDomain } from '@/lib/ton-utils'
import { cn } from '@/lib/utils'
import { UI_COPY_FEEDBACK_MS, TON_WALLET_PAGE } from '@shared/constants'
import { useTranslation } from 'react-i18next'
import type { DnsResolveResult } from '@shared/types'
import { useAddBrowserTab } from '@/features/browser/navigation'
import { useWalletAddress } from '@/features/wallet/public'
import { dnsClient } from '@/features/dns/client'
import { processNavigationInput } from '@/lib/url-utils'
import { InsetGroup } from '@/components/ui/ios/InsetGroup'
import { AddressChip } from '@/components/ui/ios/AddressChip'
import { ActionButton } from '@/components/ui/ios/ActionButton'

/** Long-identifier value (hex / address): truncated, copyable. Falls back to "Not set". */
function DnsValue({ value }: { value?: string | null }) {
  const { t } = useTranslation('dns')
  if (!value) return <span className="text-muted-foreground">{t('values.notSet', { defaultValue: 'Not set' })}</span>
  return (
    <AddressChip
      address={value}
      startChars={8}
      endChars={6}
      className="min-w-0 bg-transparent px-0 py-0 font-sans text-base text-foreground [&>span:first-child]:truncate [&>svg]:size-3.5 [&>svg]:shrink-0"
    />
  )
}

function CopyButton({ value }: { value: string }) {
  const { t } = useTranslation('dns')
  const [copied, setCopied] = useState(false)
  const handleCopy = useCallback(() => {
    navigator.clipboard.writeText(value)
    setCopied(true)
    setTimeout(() => setCopied(false), UI_COPY_FEEDBACK_MS)
  }, [value])
  return (
    <button
      type="button"
      onClick={handleCopy}
      className="ml-1.5 shrink-0 rounded-full py-1 transition-colors hover:bg-surface-hover"
      title={copied ? t('copied') : undefined}
    >
      {copied ? <Check className="h-3.5 w-3.5 text-success" /> : <Copy className="h-3.5 w-3.5 text-muted-foreground" />}
    </button>
  )
}

const txtNamesBySha256 = new Map([
  ['f996fb7d6518dd53bb455cbb9d997b34ad5ffc8847494deaa691653cc9915431', 'msg_id'],
  ['4af39bd778675d5c6178161e77c17e81f512eac4cfb6f687917786d934f80b8b', 'msg_room'],
])

function DnsRow({ label, title = label, children }: { label: string; title?: string; children: ReactNode }) {
  return (
    <div className="flex min-h-12 items-center justify-between gap-3 border-b border-border-subtle px-5 py-2 text-base last:border-0 sm:px-6">
      <span className="max-w-[44%] shrink-0 truncate font-medium text-foreground/85" title={title}>
        {label}
      </span>
      <span className="flex min-w-0 items-center justify-end text-right text-foreground">{children}</span>
    </div>
  )
}

function grams(nano: string) {
  const n = BigInt(nano)
  const fraction = (n % 1000000000n).toString().padStart(9, '0').replace(/0+$/, '')
  return (n / 1000000000n).toString() + (fraction ? '.' + fraction : '')
}

function BidPrice({ nano }: { nano: string }) {
  return (
    <strong className="inline-flex items-center gap-1.5" title="GRAM">
      {grams(nano)}
      <AppIcon name="gram" className="size-6 text-identity-foreground" />
      <span className="sr-only">GRAM</span>
    </strong>
  )
}

function ClockTile({ value, previous, wide = false }: { value: string; previous: string; wide?: boolean }) {
  return (
    <span
      className={cn(
        'relative grid h-12 min-w-0 place-items-center overflow-hidden whitespace-nowrap rounded-xl bg-card',
        wide ? 'flex-[3] px-1' : 'flex-1'
      )}
    >
      {value}
      {previous !== value && (
        <span key={value} aria-hidden="true" className="dns-flip hidden" data-before={previous} data-after={value}>
          <span>{previous}</span>
        </span>
      )}
    </span>
  )
}

function clockPairs(seconds: number) {
  return [Math.floor(seconds / 3600) % 24, Math.floor(seconds / 60) % 60, seconds % 60].map((part) =>
    String(part).padStart(2, '0')
  )
}

function Countdown({ end, duration, reload }: { end?: number; duration?: number; reload: () => void }) {
  const { t } = useTranslation('dns')
  const [{ now, previous }, setTick] = useState(() => {
    const time = Math.floor(Date.now() / 1000)
    return { now: time, previous: time }
  })
  useEffect(() => {
    if (!end) return
    const interval = setInterval(() => {
      const time = Math.floor(Date.now() / 1000)
      setTick((last) => ({ now: time, previous: time === last.now + 1 ? last.now : time }))
      if (time > end) {
        clearInterval(interval)
        reload()
      }
    }, 1000)
    return () => clearInterval(interval)
  }, [end, reload])
  const remaining = (time: number) => duration ?? Math.max(0, (end ?? time) - time)
  const days = (time: number) => t('days', { count: Math.floor(remaining(time) / 86400) })
  const digits = clockPairs(remaining(now))
  const oldDigits = clockPairs(remaining(previous))
  return (
    <div role="timer" className="flex items-center gap-1 text-base font-semibold tabular-nums text-heading sm:text-xl">
      <ClockTile wide value={days(now)} previous={days(previous)} />
      {digits.map((pair, i) => (
        <div key={i} className="flex flex-[2.7] items-center gap-1">
          <span className="flex-[0.8] text-center text-muted-foreground/60">:</span>
          <ClockTile value={pair[0]} previous={oldDigits[i][0]} />
          <ClockTile value={pair[1]} previous={oldDigits[i][1]} />
        </div>
      ))}
    </div>
  )
}

function DomainCard({
  domain,
  listing,
  reload,
  leading,
  loading,
}: {
  domain: string
  listing: DnsListing
  reload: () => void
  leading: boolean
  loading: boolean
}) {
  const { t, i18n } = useTranslation('dns')
  const addTab = useAddBrowserTab()
  const { state, owner, bidder, highest, minimum, end, duration } = listing
  const [amount, setAmount] = useState<string | null>(null)
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const active = state === 'auction'
  const available = state === 'available'
  useEffect(() => {
    if (!active || busy || loading) return
    const interval = window.setInterval(() => {
      if (!document.hidden) reload()
    }, 10000)
    return () => window.clearInterval(interval)
  }, [active, busy, loading, reload])
  const price = amount && /^\d{1,10}(?:\.\d{1,9})?$/.test(amount) ? tonToNano(amount) : '0'
  const valid = minimum && BigInt(price) >= BigInt(minimum) && price.length <= 19
  const submit = async () => {
    if (leading || !minimum || (!active && !available) || busy) return
    if (amount === null) {
      setAmount(grams(minimum))
      return
    }
    if (!valid) return
    setBusy(true)
    setStatus('')
    try {
      const result = await dnsClient.bid({ domain, state, minimum, amount: price, end })
      if (result === 'cancelled') return
      setStatus(result)
      if (result === 'changed' || result === 'submitted' || result === 'pending') {
        setAmount(null)
        reload()
      }
    } catch {
      setStatus('failed')
    } finally {
      setBusy(false)
    }
  }
  const deadline =
    end && new Date(end * 1000).toLocaleDateString(i18n.language, { day: '2-digit', month: '2-digit', year: 'numeric' })
  return (
    <div className="space-y-6">
      <div className="text-center">
        <span
          className={cn(
            'inline-flex rounded-full px-3.5 py-1 text-base font-semibold',
            available
              ? 'bg-success/10 text-success'
              : active
                ? 'bg-primary/10 text-primary'
                : 'bg-destructive/10 text-destructive'
          )}
        >
          {t('states.' + state)}
        </span>
        <h2 className="mt-2 break-all text-4xl font-bold leading-tight tracking-tight text-heading sm:text-[40px]">
          {domain}
        </h2>
      </div>
      <div
        className={cn(
          'rounded-[24px] bg-card text-base font-medium text-foreground sm:text-lg',
          owner ? 'px-5 py-3 sm:px-6' : minimum ? 'space-y-3 px-5 py-5 sm:px-6' : 'space-y-4 p-5 sm:p-8',
          available && 'pb-3'
        )}
      >
        {(owner || bidder) && (
          <div className="flex items-center justify-between gap-2">
            <span>{t(owner ? 'owner' : 'bidder')}</span>
            <AddressChip
              address={owner ?? bidder!}
              startChars={8}
              endChars={8}
              className="min-w-0 bg-transparent px-0 font-sans text-sm text-primary sm:text-lg"
            />
          </div>
        )}
        {highest && (
          <div className="flex items-center justify-between gap-2">
            <span>{t('highest')}</span>
            <BidPrice nano={highest} />
          </div>
        )}
        {minimum && !leading && (
          <div className="flex items-center justify-between gap-3">
            <span>{t('minimum')}</span>
            <BidPrice nano={minimum} />
          </div>
        )}
        {leading && (
          <p role="status" className="border-t border-border pt-3 text-center text-sm font-semibold text-success">
            {t('leading')}
          </p>
        )}
        {((minimum && !leading) || state === 'reserved') && (
          <p
            className={cn(
              'font-normal text-muted-foreground',
              minimum ? 'border-t border-border pt-3 text-sm leading-5' : 'text-[15px] leading-6',
              available ? 'whitespace-pre-line pt-2 text-center leading-[18px]' : 'text-left'
            )}
          >
            {t(available ? 'explain' : active ? 'raise' : 'reserved')}
          </p>
        )}
      </div>
      {(state === 'taken' || available || active) && (
        <div className="space-y-4 text-center">
          <p className="text-lg font-medium text-foreground/85">
            {available ? t('duration') : active ? t('ends') : t('expires', { date: deadline })}
          </p>
          <Countdown end={end} duration={duration} reload={reload} />
        </div>
      )}
      {state === 'expired' && <p className="text-center text-muted-foreground">{t('expired', { date: deadline })}</p>}
      {minimum && !leading && (
        <div className="space-y-3">
          {amount !== null && (
            <label className="block space-y-1 text-sm font-medium">
              {t('yourBid')}
              <input
                type="text"
                autoFocus
                inputMode="decimal"
                value={amount}
                disabled={busy}
                onChange={(event) => setAmount(event.target.value.replace(',', '.'))}
                aria-invalid={!valid}
                className="mt-1 h-11 w-full rounded-full border border-border bg-input px-4 text-base tabular-nums text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
              />
            </label>
          )}
          <ActionButton
            variant="filled"
            className="h-12 w-full"
            icon={busy ? <LoaderCircle className="size-5 animate-spin" /> : <AuctionIcon />}
            disabled={busy || (amount !== null && !valid) || status === 'pending' || status === 'submitted'}
            onClick={() => void submit()}
          >
            {t(busy ? 'waiting' : amount !== null ? 'review' : active ? 'bid' : 'start')}
          </ActionButton>
          {amount !== null && !busy && (
            <button
              type="button"
              className="w-full text-sm font-medium text-primary"
              onClick={() => {
                setAmount(null)
                setStatus('')
              }}
            >
              {t('common:buttons.cancel')}
            </button>
          )}
        </div>
      )}
      {status && !leading && (
        <p role="status" className="text-center text-sm text-muted-foreground">
          {t('result.' + status)}
        </p>
      )}
      {!leading && status === 'wallet' && (
        <ActionButton className="w-full" onClick={() => addTab(TON_WALLET_PAGE)}>
          {t('openWallet')}
        </ActionButton>
      )}
    </div>
  )
}

function DnsPage() {
  const { t } = useTranslation('dns')
  const addTab = useAddBrowserTab()
  const activeWallet = useWalletAddress()
  const [query, setQuery] = useState('')
  const [compact, setCompact] = useState(false)
  const [domain, setDomain] = useState('')
  const [listing, setListing] = useState<DnsListing | null>(null)
  const [result, setResult] = useState<DnsResolveResult | null>(null)
  const [failed, setFailed] = useState(false)
  const [loading, setLoading] = useState(false)
  const [revision, setRevision] = useState(0)
  const reload = useCallback(() => setRevision((v) => v + 1), [])
  const search = () => {
    const input = query
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/\/$/, '')
    if (!input || loading) return
    setFailed(false)
    setListing(null)
    setResult(null)
    setDomain(input.includes('.') ? input : input + '.ton')
    reload()
  }
  useEffect(() => {
    if (!domain) return
    let current = true
    const root = /^[a-z0-9][a-z0-9-]{2,124}[a-z0-9]\.ton$/.test(domain)
    const load = async () => {
      setLoading(true)
      setFailed(false)
      try {
        if (root) {
          const value = await dnsClient.lookup(domain)
          if (!current) return
          setListing(value)
          setCompact(true)
          if (!value.owner) {
            setResult(null)
            return
          }
        } else if (!isTonDomain(domain)) throw new Error('Invalid domain')
        const records = await dnsClient.resolve(domain)
        if (current) {
          setResult(records)
          setCompact(true)
        }
      } catch {
        if (current) setFailed(true)
      } finally {
        if (current) setLoading(false)
      }
    }
    void load()
    return () => {
      current = false
    }
  }, [domain, revision])
  const hasData =
    result &&
    (result.site_adnl ||
      result.storage_bag_id ||
      result.has_storage ||
      result.next_resolver ||
      result.wallet ||
      Object.keys(result.text_records ?? {}).length)
  return (
    <div
      className="flex h-full flex-col overflow-auto bg-background-secondary"
      style={{ fontFamily: 'Inter, sans-serif' }}
    >
      <header
        className={cn(
          'flex shrink-0 items-center px-5 py-4 sm:px-6',
          compact ? 'flex-wrap justify-between gap-4' : 'my-auto flex-col gap-6'
        )}
      >
        <h1
          className={cn(
            'flex shrink-0 items-center font-bold tracking-tight text-heading',
            compact ? 'gap-2 text-[22px]' : 'gap-3 text-4xl'
          )}
        >
          <img
            src={tonLogo}
            alt=""
            className={cn('rounded-full bg-identity-foreground', compact ? 'size-8' : 'size-12')}
          />
          {t('title')}
        </h1>
        <form
          className={cn(
            'flex w-full items-center rounded-full bg-card focus-within:ring-2 focus-within:ring-ring',
            compact ? 'ml-auto h-10 max-w-72 gap-2 pl-3.5 pr-1 text-sm' : 'h-12 max-w-md gap-3 pl-4 pr-1.5'
          )}
          onSubmit={(event) => {
            event.preventDefault()
            search()
          }}
        >
          <Search className={cn('shrink-0 text-muted-foreground', compact ? 'size-4' : 'size-5')} />
          <input
            aria-label={t('searchPlaceholder')}
            placeholder={t('searchPlaceholder')}
            spellCheck={false}
            className="min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-muted-foreground"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              if (!event.target.value.trim()) setCompact(false)
              setDomain('')
              setResult(null)
              setListing(null)
              setLoading(false)
              setFailed(false)
            }}
          />
          <button
            type="submit"
            aria-label={t('search')}
            disabled={!query.trim() || loading}
            className={cn(
              'grid shrink-0 place-items-center rounded-full bg-primary text-primary-foreground disabled:opacity-50',
              compact ? 'size-8' : 'size-9'
            )}
          >
            {loading ? <LoaderCircle className="size-4 animate-spin" /> : <ArrowRight className="size-4" />}
          </button>
        </form>
        {!compact && !failed && <p className="text-center text-sm text-muted-foreground">{t('empty')}</p>}
        {failed && !compact && (
          <p role="alert" className="text-center text-sm text-destructive">
            {t('error')}
          </p>
        )}
      </header>
      <div hidden={!compact} className="mx-auto w-full max-w-[488px] space-y-7 px-5 pb-7 pt-8 sm:pt-14">
        {listing && (
          <DomainCard
            key={[domain, listing.state, listing.bidder, activeWallet].join(':')}
            domain={domain}
            listing={listing}
            reload={reload}
            leading={listing.state === 'auction' && !!activeWallet && listing.bidder === activeWallet}
            loading={loading}
          />
        )}
        {failed && compact && (
          <p role="alert" className="text-center text-sm text-destructive">
            {t('error')}
          </p>
        )}
        {result && !hasData && !listing && <p className="text-center text-muted-foreground">{t('notFound')}</p>}
        {Boolean(hasData) && result && (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <h3 className="break-all text-lg font-semibold text-heading">{listing ? t('records') : domain}</h3>
              {(result.site_adnl || result.has_storage) && (
                <ActionButton
                  variant="filled"
                  className="h-9 shrink-0 px-3.5 text-sm"
                  icon={<ExternalLink className="size-4" />}
                  onClick={() => addTab(processNavigationInput(domain))}
                >
                  {t('visit')}
                </ActionButton>
              )}
            </div>
            <InsetGroup>
              <DnsRow label={t('fields.adnl')}>
                <DnsValue value={result.site_adnl} />
              </DnsRow>
              <DnsRow label={t('fields.storage')}>
                {result.storage_bag_id ? (
                  <DnsValue value={result.storage_bag_id} />
                ) : (
                  <span className="text-muted-foreground">
                    {result.has_storage
                      ? t('values.onVisit', { defaultValue: 'Available on visit' })
                      : t('values.notSet', { defaultValue: 'Not set' })}
                  </span>
                )}
              </DnsRow>
              <DnsRow label={t('fields.nextResolver')}>
                <DnsValue value={result.next_resolver} />
              </DnsRow>
              <DnsRow label={t('fields.wallet')}>
                <DnsValue value={result.wallet} />
              </DnsRow>
            </InsetGroup>

            <h3 className="text-lg font-semibold text-heading">{t('fields.textRecords')}</h3>
            <InsetGroup>
              {result.text_records && Object.keys(result.text_records).length > 0 ? (
                Object.entries(result.text_records).map(([k, v]) => (
                  <DnsRow key={k} label={txtNamesBySha256.get(k.toLowerCase()) ?? k} title={k}>
                    <span className="truncate" title={String(v)}>
                      {String(v)}
                    </span>
                    <CopyButton value={String(v)} />
                  </DnsRow>
                ))
              ) : (
                <DnsRow label="">
                  <span className="text-muted-foreground">{t('values.none', { defaultValue: 'None' })}</span>
                </DnsRow>
              )}
            </InsetGroup>
          </div>
        )}
      </div>
    </div>
  )
}

export default memo(DnsPage)
