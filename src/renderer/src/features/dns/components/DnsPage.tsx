import { useState, useCallback, useEffect, memo } from 'react'
import { Search, LoaderCircle, Copy, Check, ExternalLink, Gavel, ArrowRight } from 'lucide-react'
import type { ReactNode } from 'react'
import type { DnsListing } from '@shared/ipc-contract/wallet'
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

/** Long-identifier value (hex / address): truncated, copyable. Falls back to "Not set". */
function DnsValue({ value }: { value?: string | null }) {
  const { t } = useTranslation('dns')
  if (!value) return <span className="text-muted-foreground">{t('values.notSet', { defaultValue: 'Not set' })}</span>
  return (
    <AddressChip
      address={value}
      startChars={8}
      endChars={6}
      className="bg-transparent px-0 font-mono text-xs text-foreground"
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
      className="ml-1.5 rounded-full p-1 transition-colors hover:bg-surface-hover"
      title={copied ? t('copied') : undefined}
    >
      {copied ? <Check className="h-3.5 w-3.5 text-success" /> : <Copy className="h-3.5 w-3.5 text-muted-foreground" />}
    </button>
  )
}

function DnsRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-border-subtle px-4 py-2.5 last:border-0">
      <span className="max-w-[44%] truncate text-xs text-muted-foreground" title={label}>
        {label}
      </span>
      <span className="flex min-w-0 items-center justify-end text-sm text-foreground">{children}</span>
    </div>
  )
}

function grams(nano: string) {
  const n = BigInt(nano)
  const fraction = (n % 1000000000n).toString().padStart(9, '0').replace(/0+$/, '')
  return (n / 1000000000n).toString() + (fraction ? '.' + fraction : '')
}

function Countdown({ end, duration, reload }: { end?: number; duration?: number; reload: () => void }) {
  const { t } = useTranslation('dns')
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000))
  useEffect(() => {
    if (!end) return
    const interval = setInterval(() => {
      const time = Math.floor(Date.now() / 1000)
      setNow(time)
      if (time > end) {
        clearInterval(interval)
        reload()
      }
    }, 1000)
    return () => clearInterval(interval)
  }, [end, reload])
  const seconds = duration ?? Math.max(0, (end ?? now) - now)
  const digits = [Math.floor(seconds / 3600) % 24, Math.floor(seconds / 60) % 60, seconds % 60]
  const cell = 'grid h-12 place-items-center rounded-xl bg-card'
  return (
    <div role="timer" className="flex items-center gap-1 text-base font-semibold tabular-nums text-heading sm:text-xl">
      <span className={cn(cell, 'min-w-0 flex-[3] whitespace-nowrap px-1')}>
        {t('days', { count: Math.floor(seconds / 86400) })}
      </span>
      {digits.map((pair, i) => (
        <div key={i} className="flex flex-[2.7] items-center gap-1">
          <span className="flex-[0.8] text-center text-muted-foreground/60">:</span>
          {pair
            .toString()
            .padStart(2, '0')
            .split('')
            .map((digit, j) => (
              <span className={cn(cell, 'flex-1')} key={j}>
                {digit}
              </span>
            ))}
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
      <div className="space-y-4 rounded-[24px] bg-card p-5 text-base font-medium text-foreground sm:p-8 sm:text-lg">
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
            <strong>{grams(highest)} GRAM</strong>
          </div>
        )}
        {minimum && (
          <div className="flex items-center justify-between gap-3">
            <span>{t('minimum')}</span>
            <strong className="inline-flex items-center gap-1.5" title="GRAM">
              {grams(minimum)} <AppIcon name="gram" className="size-5 text-primary" />
              <span className="sr-only">GRAM</span>
            </strong>
          </div>
        )}
        {(minimum || state === 'reserved') && (
          <p
            className={cn(
              'text-left text-[15px] font-normal leading-6 text-muted-foreground',
              minimum && 'border-t border-border pt-4'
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
            icon={busy ? <LoaderCircle className="size-5 animate-spin" /> : <Gavel className="size-5" />}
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
      {minimum && (
        <details className="text-center text-sm">
          <summary className="cursor-pointer list-none font-semibold text-primary">{t('about')}</summary>
          <p className="mt-2 text-muted-foreground">{t('aboutText')}</p>
        </details>
      )}
    </div>
  )
}

function DnsPage() {
  const { t } = useTranslation('dns')
  const addTab = useAddBrowserTab()
  const [query, setQuery] = useState('')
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
          if (!value.owner) {
            setResult(null)
            return
          }
        } else if (!isTonDomain(domain)) throw new Error('Invalid domain')
        const records = await dnsClient.resolve(domain)
        if (current) setResult(records)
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
    <div className="h-full overflow-auto bg-background-secondary" style={{ fontFamily: 'Inter, sans-serif' }}>
      <div className="mx-auto max-w-[488px] space-y-7 px-5 py-7">
        <h1 className="text-center text-xl font-semibold text-heading">{t('title')}</h1>
        <form
          className="flex h-12 items-center gap-3 rounded-full bg-card pl-4 pr-1.5 focus-within:ring-2 focus-within:ring-ring"
          onSubmit={(event) => {
            event.preventDefault()
            search()
          }}
        >
          <Search className="size-5 shrink-0 text-muted-foreground" />
          <input
            aria-label={t('searchPlaceholder')}
            placeholder={t('searchPlaceholder')}
            spellCheck={false}
            className="min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-muted-foreground"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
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
            className="grid size-9 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground disabled:opacity-50"
          >
            {loading ? <LoaderCircle className="size-4 animate-spin" /> : <ArrowRight className="size-5" />}
          </button>
        </form>
        {!domain && <p className="text-center text-sm text-muted-foreground">{t('empty')}</p>}
        {listing && <DomainCard key={domain + listing.state} domain={domain} listing={listing} reload={reload} />}
        {failed && (
          <p role="alert" className="text-center text-sm text-destructive">
            {t('error')}
          </p>
        )}
        {result && !hasData && !listing && <p className="text-center text-muted-foreground">{t('notFound')}</p>}
        {Boolean(hasData) && result && (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <h3 className="break-all text-sm font-semibold text-heading">{listing ? t('records') : domain}</h3>
              {(result.site_adnl || result.has_storage) && (
                <ActionButton
                  variant="filled"
                  className="h-8 px-3 text-[13px]"
                  icon={<ExternalLink className="size-3.5" />}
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

            <InsetGroup title={t('fields.textRecords')}>
              {result.text_records && Object.keys(result.text_records).length > 0 ? (
                Object.entries(result.text_records).map(([k, v]) => (
                  <DnsRow key={k} label={k}>
                    <span className="truncate font-mono text-xs">{String(v)}</span>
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
