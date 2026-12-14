/**
 * Receive panel: shows wallet address with a real scannable QR code.
 */

import { useState, useEffect, useLayoutEffect, useRef, memo, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, Copy, Check } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { UI_COPY_FEEDBACK_MS } from '@shared/constants'
import { createLogger } from '@/logger'
import { cn } from '@/lib/utils'
import { formatTonAmount } from '@/lib/ton-utils'
import { BalanceCard } from '@/components/ui/ios/BalanceHero'
import { ActionTile } from '@/components/ui/ios/ActionTile'
import { SwapIcon } from './SwapForm'
import type { BitMatrix } from 'qrcode'

const log = createLogger('wallet:receive')
const QR_MARGIN = 2
const REVEAL_DURATION = 500
const REVEAL_STEPS = 32
const STEP_FADE_DURATION = 90
const SPIRAL_TURNS = 3
const FLIP_OUT = 160
const FLIP_IN = 180
const MOTION_PREFERENCE = '(prefers-reduced-motion: reduce)'

interface ReceivePanelProps {
  address: string
  compact?: boolean
  revealDelay?: number
}

function revealQr(
  context: CanvasRenderingContext2D,
  image: HTMLCanvasElement,
  matrix: BitMatrix,
  delay: number
): () => void {
  const { size } = matrix
  const side = image.width / (size + QR_MARGIN * 2)
  const steps = Array.from({ length: REVEAL_STEPS }, () => new Path2D())
  const center = (size - 1) / 2
  const outerRadius = Math.hypot(center, center)

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (!matrix.get(y, x)) continue
      const radius = Math.hypot(x - center, y - center) / outerRadius
      const angle = (Math.atan2(y - center, x - center) / (2 * Math.PI) + 1) % 1
      const idealTurn = (1 - radius) * SPIRAL_TURNS
      const passage = Math.max(0, Math.min(SPIRAL_TURNS, Math.round(idealTurn - angle) + angle))
      const step = Math.round((passage / SPIRAL_TURNS) * (REVEAL_STEPS - 1))
      steps[step].rect((x + QR_MARGIN) * side, (y + QR_MARGIN) * side, side, side)
    }
  }

  const start = performance.now() + delay
  const stepInterval = (REVEAL_DURATION - STEP_FADE_DURATION) / (REVEAL_STEPS - 1)
  let frame = 0
  function paint(now: number) {
    const elapsed = now - start
    context.globalAlpha = 1
    if (elapsed >= REVEAL_DURATION) {
      context.drawImage(image, 0, 0)
      return
    }

    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, image.width, image.height)
    context.fillStyle = '#000000'
    for (const [index, path] of steps.entries()) {
      const age = elapsed - index * stepInterval
      if (age <= 0) break
      context.globalAlpha = Math.min(1, age / STEP_FADE_DURATION)
      context.fill(path)
    }
    frame = requestAnimationFrame(paint)
  }

  paint(performance.now())
  return () => cancelAnimationFrame(frame)
}

function AddressQR({ address, compact, revealDelay = 0 }: ReceivePanelProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !address) return
    let cancelled = false
    let stopReveal: (() => void) | undefined
    // qrcode is a heavy lib; load it only when a QR actually needs rendering.
    import('qrcode')
      .then(async ({ default: QRCode }) => {
        if (cancelled) return
        const image = await QRCode.toCanvas(address, {
          width: 200,
          margin: QR_MARGIN,
          color: {
            dark: '#000000',
            light: '#ffffff',
          },
          errorCorrectionLevel: 'M',
        })
        if (cancelled) return
        const context = canvas.getContext('2d')
        if (!context) return
        canvas.width = image.width
        canvas.height = image.height
        if (window.matchMedia(MOTION_PREFERENCE).matches) {
          context.drawImage(image, 0, 0)
          return
        }
        stopReveal = revealQr(
          context,
          image,
          QRCode.create(address, { errorCorrectionLevel: 'M' }).modules,
          revealDelay
        )
      })
      .catch((err) => {
        // One terminal handler covers both a failed lib load and toCanvas.
        log.warn('QR code generation failed:', err)
      })
    return () => {
      cancelled = true
      stopReveal?.()
    }
  }, [address, revealDelay])

  return (
    <canvas
      ref={canvasRef}
      className={cn('rounded-lg', compact ? 'max-h-36 max-w-36' : 'max-h-44 max-w-44')}
      width={200}
      height={200}
    />
  )
}

export const ReceivePanel = memo(function ReceivePanel({ address, compact, revealDelay }: ReceivePanelProps) {
  const { t } = useTranslation('wallet')
  const [copied, setCopied] = useState(false)

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(address)
      setCopied(true)
      setTimeout(() => setCopied(false), UI_COPY_FEEDBACK_MS)
    } catch {
      // clipboard unavailable
    }
  }

  return (
    <div className="flex flex-col items-center gap-3">
      <AddressQR address={address} compact={compact} revealDelay={revealDelay} />

      <div className="flex w-full max-w-md flex-col items-center">
        <p className="sr-only">{t('receive.addressLabel')}</p>
        <button
          type="button"
          className="flex w-fit max-w-full cursor-pointer items-center gap-1 rounded-full bg-muted px-2 py-1 text-left transition-colors select-none hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          onClick={handleCopy}
          title={address}
          aria-label={t('receive.copyAria')}
        >
          <span
            className="flex min-w-0 items-center whitespace-nowrap font-mono text-[13px] leading-5 text-foreground"
            dir="ltr"
          >
            <span className="truncate">{address.slice(0, -6)}</span>
            <span className="shrink-0">{address.slice(-6)}</span>
          </span>
          <span className="grid size-7 shrink-0 place-items-center">
            {copied ? (
              <Check className="h-3.5 w-3.5 text-success" aria-hidden="true" />
            ) : (
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </span>
        </button>
        <span className="sr-only" aria-live="polite">
          {copied ? t('receive.copied') : ''}
        </span>
      </div>
    </div>
  )
})

interface WalletReceiveTransitionProps {
  address: string
  receiving: boolean
  compact?: boolean
  card: ReactNode
}

function WalletReceiveTransition({ address, receiving, compact, card }: WalletReceiveTransitionProps) {
  const [shown, setShown] = useState(receiving)
  const flipping = shown !== receiving
  const balanceFace = useRef<HTMLDivElement>(null)
  const receiveFace = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    if (!flipping) return
    const from = receiving ? balanceFace.current : receiveFace.current
    const to = receiving ? receiveFace.current : balanceFace.current
    if (
      !from ||
      !to ||
      !from.offsetHeight ||
      !to.offsetHeight ||
      typeof from.animate !== 'function' ||
      window.matchMedia(MOTION_PREFERENCE).matches
    ) {
      setShown(receiving)
      return
    }

    const direction = receiving ? 1 : -1
    const flipOut = from.animate(
      [
        { transform: 'rotateY(0deg)', opacity: 1 },
        { transform: `rotateY(${direction * 90}deg)`, opacity: 0 },
      ],
      { duration: FLIP_OUT, easing: 'ease-in', fill: 'both' }
    )
    const flipIn = to.animate(
      [
        { transform: `rotateY(${direction * -90}deg)`, opacity: 0 },
        { transform: 'rotateY(0deg)', opacity: 1 },
      ],
      { duration: FLIP_IN, delay: FLIP_OUT, easing: 'ease-out', fill: 'both' }
    )
    let active = true
    const finish = () => {
      if (active) setShown(receiving)
    }
    const deadline = window.setTimeout(finish, FLIP_OUT + FLIP_IN + 32)
    void flipIn.finished.then(finish, () => undefined)
    return () => {
      active = false
      window.clearTimeout(deadline)
      flipOut.cancel()
      flipIn.cancel()
    }
  }, [flipping, receiving])

  return (
    <div className="@container">
      <div
        className={cn(
          'grid items-start [perspective:900px]',
          compact ? 'min-h-[max(12rem,calc(100cqw*205/336))]' : 'min-h-56'
        )}
      >
        {(!receiving || flipping) && (
          <div ref={balanceFace} inert={receiving} className="col-start-1 row-start-1 min-w-0">
            {card}
          </div>
        )}
        {(receiving || flipping) && (
          <div ref={receiveFace} inert={!receiving} className="col-start-1 row-start-1 min-w-0">
            <ReceivePanel address={address} compact={compact} revealDelay={FLIP_OUT} />
          </div>
        )}
      </div>
    </div>
  )
}

interface WalletBalancePanelProps {
  address: string
  balance: string
  receiving: boolean
  compact?: boolean
  onSend: () => void
  onReceive: () => void
  onSwap: () => void
}

export function WalletBalancePanel({
  address,
  balance,
  receiving,
  compact,
  onSend,
  onReceive,
  onSwap,
}: WalletBalancePanelProps) {
  const { t } = useTranslation('wallet')
  const receiveAction = useRef<HTMLButtonElement>(null)
  const actionClass = compact ? undefined : 'w-auto min-w-20 gap-1 rounded-xl px-3 py-2'
  const iconClass = compact ? 'size-6' : 'size-5'
  const card = (
    <WalletReceiveTransition
      address={address}
      receiving={receiving}
      compact={compact}
      card={
        <BalanceCard
          amount={formatTonAmount(balance)}
          address={address}
          copyLabel={t('receive.copyAria')}
          copiedLabel={t('receive.copied')}
          receiveLabel={t('tabs.receive')}
          onReceive={() => {
            receiveAction.current?.focus({ preventScroll: true })
            onReceive()
          }}
          compact={compact}
        />
      }
    />
  )
  const actions = (
    <div className={compact ? 'flex justify-center gap-3 px-4 pb-2' : 'mx-auto grid w-fit grid-cols-3 gap-2'}>
      <ActionTile
        className={actionClass}
        icon={<ArrowUp className={iconClass} strokeWidth={2.5} />}
        label={t('tabs.send')}
        onClick={onSend}
      />
      <ActionTile
        ref={receiveAction}
        className={actionClass}
        icon={<ArrowDown className={iconClass} strokeWidth={2.5} />}
        label={t('tabs.receive')}
        aria-expanded={receiving}
        onClick={onReceive}
      />
      <ActionTile
        className={actionClass}
        icon={<SwapIcon className={iconClass} />}
        label={t('tabs.swap')}
        onClick={onSwap}
      />
    </div>
  )

  return compact ? (
    <>
      <div className="px-4 py-4">{card}</div>
      {actions}
    </>
  ) : (
    <div className="mb-2 space-y-3">
      {card}
      {actions}
    </div>
  )
}
