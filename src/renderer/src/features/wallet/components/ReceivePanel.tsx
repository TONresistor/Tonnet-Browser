/**
 * Receive panel: shows wallet address with a real scannable QR code.
 */

import { useState, useEffect, useRef, memo, type ReactNode } from 'react'
import { Copy, Check } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslation } from 'react-i18next'
import { UI_COPY_FEEDBACK_MS } from '@shared/constants'
import { createLogger } from '@/logger'
import { cn } from '@/lib/utils'

const log = createLogger('wallet:receive')
const QR_MARGIN = 2

interface ReceivePanelProps {
  address: string
  compact?: boolean
}

function AddressQR({ address, compact }: ReceivePanelProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    if (!canvasRef.current || !address) return
    let cancelled = false
    // qrcode is a heavy lib; load it only when a QR actually needs rendering.
    import('qrcode')
      .then(({ default: QRCode }) => {
        if (cancelled || !canvasRef.current) return
        return QRCode.toCanvas(canvasRef.current, address, {
          width: 200,
          margin: QR_MARGIN,
          color: {
            dark: '#000000',
            light: '#ffffff',
          },
          errorCorrectionLevel: 'M',
        })
      })
      .catch((err) => {
        // One terminal handler covers both a failed lib load and toCanvas.
        log.warn('QR code generation failed:', err)
      })
    return () => {
      cancelled = true
    }
  }, [address])

  return (
    <canvas
      ref={canvasRef}
      className={cn('rounded-lg', compact ? 'max-h-36 max-w-36' : 'max-h-44 max-w-44')}
      width={200}
      height={200}
    />
  )
}

export const ReceivePanel = memo(function ReceivePanel({ address, compact }: ReceivePanelProps) {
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
      <AddressQR address={address} compact={compact} />

      <div className="flex w-full max-w-md flex-col items-center">
        <p className="sr-only">{t('receive.addressLabel')}</p>
        <div className="flex w-fit max-w-full items-center gap-1 rounded-full bg-muted px-2 py-1">
          <span
            className="flex min-w-0 items-center whitespace-nowrap font-mono text-[13px] leading-5 text-foreground select-all"
            title={address}
            dir="ltr"
          >
            <span className="truncate">{address.slice(0, -6)}</span>
            <span className="shrink-0">{address.slice(-6)}</span>
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7 shrink-0"
            onClick={handleCopy}
            title={t('receive.copyTitle')}
            aria-label={t('receive.copyAria')}
          >
            {copied ? (
              <Check className="h-3.5 w-3.5 text-success" aria-hidden="true" />
            ) : (
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </Button>
        </div>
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

export function WalletReceiveTransition({ address, receiving, compact, card }: WalletReceiveTransitionProps) {
  return (
    <div className="@container">
      <div className={cn('grid items-start', compact ? 'min-h-[max(12rem,calc(100cqw*205/336))]' : 'min-h-56')}>
        <div className="min-w-0">{receiving ? <ReceivePanel address={address} compact={compact} /> : card}</div>
      </div>
    </div>
  )
}
