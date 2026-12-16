import { useState, useCallback, useEffect, memo } from 'react'
import { Search, LoaderCircle, Copy, Check, ExternalLink, ArrowRight } from 'lucide-react'
import type { ReactNode } from 'react'
import type { DnsListing } from '@shared/ipc-contract/wallet'
import tonLogo from '@/assets/ton.svg'
import { AppIcon } from '@/components/ui/AppIcon'
import { tonToNano, isTonDomain } from '@/lib/ton-utils'
import { cn } from '@/lib/utils'
import { UI_COPY_FEEDBACK_MS, TON_WALLET_PAGE } from '@shared/constants'
import { useTranslation } from 'react-i18next'
import type { DnsResolveResult } from '@shared/types'
import { useAddBrowserTab } from '@/features/browser/navigation'
import { dnsClient } from '@/features/dns/client'
import { processNavigationInput } from '@/lib/url-utils'
import { InsetGroup } from '@/components/ui/ios/InsetGroup'
import { AddressChip } from '@/components/ui/ios/AddressChip'
import { ActionButton } from '@/components/ui/ios/ActionButton'

function AuctionIcon() {
  return (
    <svg width="28" height="28" viewBox="0 0 28 28" fill="currentColor" aria-hidden="true" className="shrink-0">
      <path d="M5.31191 22.2454C4.58763 22.2454 4 22.8623 4 23.6227C4 24.3831 4.58763 25 5.31191 25V22.2454ZM13.1834 25C13.9077 25 14.4953 24.3831 14.4953 23.6227C14.4953 22.8623 13.9077 22.2454 13.1834 22.2454V25ZM5.31191 25H13.1834V22.2454H5.31191V25Z" />
      <path d="M14.3364 5.94469L19.2834 11.1383L14.8489 15.7947L9.90104 10.6011L14.3364 5.94469Z" />
      <path d="M15.5202 3.40351C15.0078 3.94062 15.0078 4.81308 15.5202 5.35109L19.8489 9.89546C20.3613 10.4335 21.1924 10.4335 21.704 9.89546C22.2165 9.35835 22.2165 8.48588 21.704 7.94787L17.3754 3.40351C16.8629 2.8655 16.0318 2.8655 15.5202 3.40351Z" />
      <path d="M7.4805 11.8439C6.96803 12.381 6.96803 13.2535 7.4805 13.7915L11.8091 18.3359C12.3216 18.8739 13.1526 18.8739 13.6651 18.3359C14.1767 17.7988 14.1767 16.9263 13.6651 16.3883L9.33562 11.8439C8.82316 11.3059 7.99296 11.3059 7.4805 11.8439Z" />
      <path d="M19.1775 13.0867L24.4875 18.6605C25.1708 19.3778 25.1708 20.5408 24.4875 21.2582C23.8042 21.9755 22.6965 21.9755 22.0132 21.2582L16.704 15.6835L19.1775 13.0867Z" />
    </svg>
  )
}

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

function DomainCard({ domain, listing, reload }: { domain: string; listing: DnsListing; reload: () => void }) {
  const { t, i18n } = useTranslation('dns')
  const addTab = useAddBrowserTab()
  const { state, owner, bidder, highest, minimum, end, duration } = listing
  const [amount, setAmount] = useState<string | null>(null)
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const active = state === 'auction'
  const available = state === 'available'
  const price = amount && /^\d{1,10}(?:\.\d{1,9})?$/.test(amount) ? tonToNano(amount) : '0'
  const valid = minimum && BigInt(price) >= BigInt(minimum) && price.length <= 19
  const submit = async () => {
    if (!minimum || (state !== 'auction' && state !== 'available') || busy) return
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
            <span>{t(owner ? 'owner' : active ? 'bidder' : 'winner')}</span>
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
        {minimum && (
          <div className="flex items-center justify-between gap-3">
            <span>{t('minimum')}</span>
            <BidPrice nano={minimum} />
          </div>
        )}
        {(minimum || state === 'reserved') && (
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
      {minimum && (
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
      {status && (
        <p role="status" className="text-center text-sm text-muted-foreground">
          {t('result.' + status)}
        </p>
      )}
      {status === 'wallet' && (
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
        {listing && <DomainCard key={domain + listing.state} domain={domain} listing={listing} reload={reload} />}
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
