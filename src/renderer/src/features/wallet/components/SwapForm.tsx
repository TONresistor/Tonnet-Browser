import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Check } from 'lucide-react'
import { AppIcon } from '@/components/ui/AppIcon'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { formatJettonBalance } from '@/lib/ton-utils'
import { WALLET_TX_FEE_RESERVE_NANO } from '@shared/constants'
import { errorMessage } from '@shared/errors'
import type { WalletSwapQuote } from '@shared/ipc-contract/wallet'
import {
  MAX_SWAP_GAS_NANO,
  MAX_SWAP_SLIPPAGE_BPS,
  MIN_SWAP_SLIPPAGE_BPS,
  GRAM_ASSET,
  SWAP_PROTOCOL_LABELS,
  SWAP_ROUTE_LABELS,
  SWAP_ROUTE_PREFERENCES,
  SWAP_SLIPPAGE_BPS,
  type SwapAsset,
  type SwapRoutePreference,
} from '@shared/wallet-swap'
import { walletClient } from '../client'
import { SwapAssetList, SwapAssetPicker } from './SwapAssetPicker'
import type { SwapAssetSide } from './wallet-view-state'

export function SwapIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 28 28" fill="none" aria-hidden="true" className={className}>
      <path
        d="M16.6399 13.9301C16.9786 13.5965 17.5274 13.5966 17.8662 13.9301L22.7459 18.736C23.0847 19.0697 23.0847 19.6101 22.7459 19.9438L17.8662 24.7498C17.5274 25.0834 16.9787 25.0834 16.6399 24.7498C16.3014 24.4161 16.3012 23.8756 16.6399 23.542L20.0392 20.1941H6.9515C6.47249 20.1941 6.08421 19.8117 6.08421 19.3399C6.08432 18.8682 6.47256 18.4858 6.9515 18.4857H20.0392L16.6399 15.1378C16.3014 14.8041 16.3012 14.2637 16.6399 13.9301Z"
        fill="currentColor"
      />
      <path
        d="M10.1337 3.25014C10.4724 2.91655 11.0212 2.91669 11.36 3.25014C11.6987 3.5838 11.6987 4.12423 11.36 4.45789L7.96069 7.8058H21.0484C21.5274 7.8058 21.9156 8.18821 21.9157 8.65998C21.9157 9.13185 21.5275 9.51417 21.0484 9.51417H7.96069L11.36 12.8621C11.6987 13.1957 11.6987 13.7362 11.36 14.0698C11.0212 14.4035 10.4725 14.4035 10.1337 14.0698L5.25398 9.26386C4.91541 8.93018 4.91527 8.3897 5.25398 8.05611L10.1337 3.25014Z"
        fill="currentColor"
      />
    </svg>
  )
}

const CARD_CLASS = 'space-y-2 rounded-2xl border border-border bg-[hsl(var(--elevation-2))] px-3.5 py-2.5'
const DISPLAY_DECIMALS = 2
const SLIPPAGE_PRESETS = [10, SWAP_SLIPPAGE_BPS, 100, 200, MAX_SWAP_SLIPPAGE_BPS]
const SWAP_AMOUNT_INPUT = /^\d{0,25}(?:[.,]\d{0,2})?$/

function toDisplayUnits(units: bigint, decimals: number): bigint {
  return (units * 10n ** BigInt(DISPLAY_DECIMALS)) / 10n ** BigInt(decimals)
}

function formatSwapAmount(amount: string, decimals: number): string {
  const units = BigInt(amount)
  const displayUnits = toDisplayUnits(units, decimals)
  if (units > 0n && displayUnits === 0n) return '< 0.01'
  return formatJettonBalance(displayUnits.toString(), DISPLAY_DECIMALS)
}

function parseAmount(value: string, decimals: number): string | null {
  if (!SWAP_AMOUNT_INPUT.test(value)) return null
  const [whole, fraction = ''] = value.split(/[.,]/)
  if (fraction.length > decimals) return null
  const units = BigInt((whole || '0') + fraction.padEnd(decimals, '0'))
  return units > 0n ? units.toString() : null
}

export function SwapSettingsButton({ open, onClick }: { open: boolean; onClick: () => void }) {
  const { t } = useTranslation('wallet')
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="size-8 text-muted-foreground hover:text-heading aria-expanded:bg-accent aria-expanded:text-heading"
      title={t('swap.settings')}
      aria-label={t('swap.settings')}
      aria-expanded={open}
      onClick={onClick}
    >
      <AppIcon name="swapSettings" className="size-4" />
    </Button>
  )
}

interface SwapSettings {
  slippageBps: number
  routePreference: SwapRoutePreference
}

function SwapSettingsPanel({
  value,
  disabled,
  onApply,
}: {
  value: SwapSettings
  disabled: boolean
  onApply: (settings: SwapSettings) => void
}) {
  const { t, i18n } = useTranslation('wallet')
  const [draft, setDraft] = useState(() => formatJettonBalance(value.slippageBps.toString(), 2))
  const [routePreference, setRoutePreference] = useState(value.routePreference)
  const draftBps = Number(parseAmount(draft, 2))
  const valid = draftBps >= MIN_SWAP_SLIPPAGE_BPS && draftBps <= MAX_SWAP_SLIPPAGE_BPS
  const percent = new Intl.NumberFormat(i18n.language, { style: 'percent', maximumFractionDigits: 2 })
  const formatSlippage = (bps: number) => percent.format(bps / 10_000)
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault()
        if (valid && !disabled) onApply({ slippageBps: draftBps, routePreference })
      }}
    >
      <fieldset disabled={disabled} className="rounded-xl border border-border px-3 pb-3">
        <legend className="px-1 text-xs text-muted-foreground">{t('swap.route')}</legend>
        <div className="grid grid-cols-2 gap-2">
          {SWAP_ROUTE_PREFERENCES.map((route) => (
            <Button
              key={route}
              type="button"
              variant={route === routePreference ? 'secondary' : 'ghost'}
              size="sm"
              className={route === 'auto' ? 'col-span-2 min-w-0 px-1' : 'min-w-0 px-1'}
              aria-pressed={route === routePreference}
              onClick={() => setRoutePreference(route)}
            >
              {SWAP_ROUTE_LABELS[route]}
            </Button>
          ))}
        </div>
      </fieldset>
      <fieldset disabled={disabled} className="space-y-2 rounded-xl border border-border px-3 pb-3">
        <legend className="px-1 text-xs text-muted-foreground">{t('swap.maxSlippage')}</legend>
        <div className="grid grid-cols-5 gap-2">
          {SLIPPAGE_PRESETS.map((preset) => (
            <Button
              key={preset}
              type="button"
              variant={preset === draftBps ? 'secondary' : 'ghost'}
              size="sm"
              className="min-w-0 px-1"
              aria-pressed={preset === draftBps}
              onClick={() => setDraft(formatJettonBalance(preset.toString(), 2))}
            >
              {formatSlippage(preset)}
            </Button>
          ))}
        </div>
        <Input
          inputMode="decimal"
          maxLength={4}
          aria-label={t('swap.customSlippage')}
          placeholder={t('swap.customSlippage')}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
        {!valid && (
          <p className="text-xs text-muted-foreground">
            {t('swap.slippageRange', {
              min: formatSlippage(MIN_SWAP_SLIPPAGE_BPS),
              max: formatSlippage(MAX_SWAP_SLIPPAGE_BPS),
            })}
          </p>
        )}
      </fieldset>
      <Button type="submit" size="sm" className="ml-auto flex" disabled={!valid || disabled}>
        {t('swap.applyOptions')}
      </Button>
    </form>
  )
}

export function SwapForm({
  balance,
  sidebarPicker,
  settingsOpen,
  onCloseSettings,
}: {
  balance: string
  settingsOpen: boolean
  onCloseSettings: () => void
  sidebarPicker?: { side?: SwapAssetSide; onChange: (side?: SwapAssetSide) => void }
}) {
  const { t } = useTranslation('wallet')
  const amountId = useId()
  const payTrigger = useRef<HTMLButtonElement>(null)
  const receiveTrigger = useRef<HTMLButtonElement>(null)
  const sentHeading = useRef<HTMLHeadingElement>(null)
  const lastPicker = useRef<SwapAssetSide | undefined>(undefined)
  const pickerSide = sidebarPicker?.side

  useEffect(() => {
    if (!pickerSide && lastPicker.current) {
      const trigger = lastPicker.current === 'pay' ? payTrigger : receiveTrigger
      trigger.current?.focus({ preventScroll: true })
    }
    lastPicker.current = pickerSide
  }, [pickerSide])
  const [jetton, setJetton] = useState<SwapAsset | null>(null)
  const [fromGram, setFromGram] = useState(true)
  const [amount, setAmount] = useState('')
  const [maxJetton, setMaxJetton] = useState<string | null>(null)
  const [jettonBalance, setJettonBalance] = useState<{ master: string; amount: string | null } | null>(null)
  const [quote, setQuote] = useState<WalletSwapQuote | null>(null)
  const [settings, setSettings] = useState<SwapSettings>({
    slippageBps: SWAP_SLIPPAGE_BPS,
    routePreference: 'auto',
  })
  const [working, setWorking] = useState<'quote' | 'send' | null>(null)
  const [error, setError] = useState('')
  const [result, setResult] = useState<{ status: 'sent' | 'unconfirmed'; quote: WalletSwapQuote } | null>(null)
  const from = fromGram ? GRAM_ASSET : (jetton ?? GRAM_ASSET)
  const to = fromGram ? jetton : GRAM_ASSET
  const units = maxJetton ?? parseAmount(amount, from.decimals)
  const displayAmount = maxJetton === null ? amount : formatSwapAmount(maxJetton, from.decimals)
  const payBalance = fromGram ? balance : jettonBalance?.master === from.master ? jettonBalance.amount : undefined
  const attached = quote ? BigInt(quote.gas) + (fromGram ? BigInt(quote.amount) : 0n) : 0n
  const availableGram = BigInt(balance)
  const maxGram = toDisplayUnits(availableGram - MAX_SWAP_GAS_NANO - WALLET_TX_FEE_RESERVE_NANO, GRAM_ASSET.decimals)
  const tooLittleGram = quote !== null && attached >= availableGram
  const resultStatus = result?.status

  useEffect(() => {
    if (fromGram || resultStatus === 'sent') return
    let current = true
    const master = from.master
    void walletClient.getSwapJettonBalance(master).then(
      (amount) => {
        if (current) setJettonBalance({ master, amount })
      },
      () => {
        if (current) setJettonBalance({ master, amount: null })
      }
    )
    return () => {
      current = false
    }
  }, [balance, from.master, fromGram, resultStatus])

  useEffect(() => {
    if (result?.status === 'sent') sentHeading.current?.focus({ preventScroll: true })
  }, [result])

  useEffect(() => {
    if (!quote || working) return
    const timer = window.setTimeout(() => setQuote(null), Math.max(0, quote.expiresAt * 1_000 - Date.now()))
    return () => window.clearTimeout(timer)
  }, [quote, working])

  const resetQuote = () => {
    setQuote(null)
    setResult(null)
    setError('')
  }

  const startNewSwap = () => {
    setMaxJetton(null)
    setAmount('')
    resetQuote()
  }

  const requestQuote = async ({ slippageBps, routePreference }: SwapSettings) => {
    if (!to) return
    setQuote(null)
    setError('')
    setWorking('quote')
    try {
      const quoteAmount = maxJetton === null ? amount.replace(',', '.') : formatJettonBalance(maxJetton, from.decimals)
      setQuote(await walletClient.quoteSwap(from.master, to.master, quoteAmount, slippageBps, routePreference))
    } catch (reason) {
      if (reason && typeof reason === 'object' && 'code' in reason && reason.code === 'SWAP_NO_ROUTE') {
        setError(
          routePreference === 'auto'
            ? t('swap.noRoute')
            : t('swap.noRouteOn', { dex: SWAP_ROUTE_LABELS[routePreference] })
        )
      } else setError(errorMessage(reason))
    } finally {
      setWorking(null)
    }
  }

  const applySettings = (next: SwapSettings) => {
    if (working) return
    onCloseSettings()
    if (next.slippageBps === settings.slippageBps && next.routePreference === settings.routePreference) return
    setSettings(next)
    setError('')
    if (quote && units) void requestQuote(next)
  }

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!to || !units || working || tooLittleGram || result || settingsOpen) return
    setError('')
    if (
      !quote ||
      quote.expiresAt * 1_000 <= Date.now() ||
      quote.slippageBps !== settings.slippageBps ||
      quote.routePreference !== settings.routePreference
    ) {
      await requestQuote(settings)
      return
    }
    setWorking('send')
    try {
      const status = await walletClient.executeSwap(quote.id)
      setResult({ status, quote })
    } catch (reason) {
      setError(errorMessage(reason))
    } finally {
      setQuote(null)
      setWorking(null)
    }
  }

  const changeAsset = (side: SwapAssetSide, asset: SwapAsset) => {
    if (asset.master === (side === 'pay' ? from.master : to?.master)) return
    const nextFromGram = (side === 'pay') === (asset.master === 'native')
    const nextJetton = asset.master === 'native' ? jetton : asset
    if (!nextJetton) return
    if (fromGram !== nextFromGram || (!nextFromGram && nextJetton.master !== jetton?.master)) {
      setMaxJetton(null)
      setAmount('')
    }
    setJetton(nextJetton)
    setFromGram(nextFromGram)
    resetQuote()
  }

  if (sidebarPicker && pickerSide) {
    return (
      <SwapAssetList
        asset={pickerSide === 'pay' ? from : to}
        side={pickerSide}
        nativeBalance={balance}
        onChange={(asset) => {
          changeAsset(pickerSide, asset)
          sidebarPicker.onChange()
        }}
      />
    )
  }

  if (settingsOpen) {
    return <SwapSettingsPanel value={settings} disabled={Boolean(working)} onApply={applySettings} />
  }

  if (result?.status === 'sent') {
    const { amount, from, minReceived, to } = result.quote
    return (
      <div className="space-y-4">
        <div className="flex flex-col items-center gap-2 py-3 text-center">
          <span className="grid size-10 place-items-center rounded-full bg-success/15 text-success" aria-hidden="true">
            <Check className="size-5" strokeWidth={2.5} />
          </span>
          <h2 ref={sentHeading} tabIndex={-1} className="text-lg font-semibold text-heading outline-none">
            {t('swap.sent')}
          </h2>
        </div>
        <dl className={`${CARD_CLASS} text-sm`}>
          <div className="flex justify-between gap-3">
            <dt className="text-muted-foreground">{t('swap.amountSent')}</dt>
            <dd className="min-w-0 break-all text-right tabular-nums">
              {formatSwapAmount(amount, from.decimals)} {from.symbol}
            </dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-muted-foreground">{t('swap.minimumExpected')}</dt>
            <dd className="min-w-0 break-all text-right tabular-nums">
              {formatSwapAmount(minReceived, to.decimals)} {to.symbol}
            </dd>
          </div>
        </dl>
        <Button type="button" variant="secondary" className="w-full" onClick={startNewSwap}>
          {t('swap.new')}
        </Button>
      </div>
    )
  }

  return (
    <form onSubmit={submit} className="space-y-2" aria-label={t('tabs.swap')}>
      <div className="relative grid gap-1.5">
        <div className={CARD_CLASS}>
          <div className="flex min-h-6 items-center justify-between gap-2">
            <label className="shrink-0 text-xs font-medium text-muted-foreground" htmlFor={amountId}>
              {t('swap.pay')}
            </label>
            <div className="flex min-w-0 items-center gap-2 text-xs">
              {payBalance !== undefined && (
                <span className="truncate tabular-nums text-muted-foreground">
                  {payBalance === null
                    ? t('swap.balanceUnavailable')
                    : t('swap.balance', { amount: formatSwapAmount(payBalance, from.decimals), symbol: from.symbol })}
                </span>
              )}
              <Button
                type="button"
                variant="link"
                size="sm"
                className="h-6 shrink-0 px-0 text-[11px] font-semibold"
                disabled={Boolean(working) || (fromGram ? maxGram <= 0n : BigInt(payBalance ?? '0') <= 0n)}
                onClick={() => {
                  if (fromGram) setAmount(formatJettonBalance(maxGram.toString(), DISPLAY_DECIMALS))
                  else if (payBalance) setMaxJetton(payBalance)
                  resetQuote()
                }}
              >
                {t('swap.max')}
              </Button>
            </div>
          </div>
          <div className="flex h-9 items-center gap-2">
            <Input
              id={amountId}
              inputMode="decimal"
              placeholder="0"
              value={displayAmount}
              onFocus={(event) => {
                if (maxJetton !== null) event.currentTarget.select()
              }}
              onChange={({ target }) => {
                if (
                  !SWAP_AMOUNT_INPUT.test(target.value) ||
                  (target.value.split(/[.,]/)[1]?.length ?? 0) > from.decimals
                )
                  return
                setMaxJetton(null)
                setAmount(target.value)
                resetQuote()
              }}
              disabled={Boolean(working)}
              className="min-w-0 flex-1 rounded-md border-0 bg-transparent px-0 text-2xl font-semibold tracking-tight tabular-nums shadow-none"
            />
            <SwapAssetPicker
              asset={from}
              label={t('swap.payAsset')}
              triggerRef={payTrigger}
              onOpen={sidebarPicker ? () => sidebarPicker.onChange('pay') : undefined}
              side="pay"
              nativeBalance={balance}
              disabled={Boolean(working)}
              onChange={(asset) => changeAsset('pay', asset)}
            />
          </div>
        </div>
        <div className={CARD_CLASS}>
          <p className="flex min-h-6 items-center text-xs font-medium text-muted-foreground">{t('swap.receive')}</p>
          <div className="flex h-9 items-center gap-2">
            <output
              className="min-w-0 flex-1 truncate text-2xl font-semibold tracking-tight tabular-nums text-heading"
              aria-live="polite"
            >
              {quote && BigInt(quote.receive) > 0n ? formatSwapAmount(quote.receive, quote.to.decimals) : null}
            </output>
            <SwapAssetPicker
              asset={to}
              side="receive"
              nativeBalance={balance}
              label={t('swap.receiveAsset')}
              triggerRef={receiveTrigger}
              onOpen={sidebarPicker ? () => sidebarPicker.onChange('receive') : undefined}
              disabled={Boolean(working)}
              onChange={(asset) => changeAsset('receive', asset)}
            />
          </div>
        </div>
        <Button
          type="button"
          variant="secondary"
          size="icon"
          className="absolute left-1/2 top-1/2 size-7 -translate-1/2 border border-border shadow-sm"
          aria-label={t('swap.reverse')}
          disabled={!jetton || Boolean(working)}
          onClick={() => {
            setFromGram((current) => !current)
            setMaxJetton(null)
            setAmount('')
            resetQuote()
          }}
        >
          <SwapIcon className="size-5 rotate-90" />
        </Button>
      </div>
      {quote && (
        <dl className="space-y-2 rounded-xl border border-border p-3 text-sm">
          <div className="flex justify-between gap-3">
            <dt className="text-muted-foreground">{t('swap.route')}</dt>
            <dd>{SWAP_PROTOCOL_LABELS[quote.protocol]}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-muted-foreground">{t('swap.minimum')}</dt>
            <dd>
              {formatSwapAmount(quote.minReceived, quote.to.decimals)} {quote.to.symbol}
            </dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-muted-foreground">{t('swap.gas')}</dt>
            <dd>{formatSwapAmount(quote.gas, GRAM_ASSET.decimals)} GRAM</dd>
          </div>
        </dl>
      )}
      {(error || tooLittleGram) && (
        <p role="alert" className="text-sm text-destructive">
          {error || t('swap.lowGram')}
        </p>
      )}
      {result && (
        <p role="status" className="text-sm text-heading">
          {t('swap.unconfirmed')}
        </p>
      )}
      {result ? (
        <Button type="button" className="w-full" onClick={startNewSwap}>
          {t('swap.new')}
        </Button>
      ) : (
        <Button type="submit" className="w-full" disabled={!to || !units || Boolean(working) || tooLittleGram}>
          {t(
            working === 'quote'
              ? 'swap.quoting'
              : working === 'send'
                ? 'swap.sending'
                : quote
                  ? 'swap.review'
                  : 'swap.quote'
          )}
        </Button>
      )}
      <p className="pt-2 text-center text-xs text-muted-foreground">{t('swap.poweredBy', { provider: 'DeDust.io' })}</p>
    </form>
  )
}
