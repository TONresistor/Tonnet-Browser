/**
 * Send TON form with confirmation step.
 * NEVER uses parseFloat — all amounts handled via BigInt.
 */

import { errorMessage } from '@shared/errors'
import { useState, useEffect, useId, useCallback, useImperativeHandle, memo, type Ref } from 'react'
import type { WalletJetton, WalletNft, WalletSendJetton } from '@shared/ipc-contract/wallet'
import { UI_NOTIFICATION_TIMEOUT_MS, WALLET_MAX_COMMENT_BYTES } from '@shared/constants'
import { ArrowLeft, LoaderCircle, CheckCircle2, ChevronDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { formatJettonBalance, formatTonAmount } from '@/lib/ton-utils'
import { walletClient } from '@/features/wallet/client'
import { isValidTonAddress, isValidRecipientInput, TX_FEE_RESERVE_NANO, utf8ByteLength } from '@/lib/ton-utils'
import { useTranslation } from 'react-i18next'
import { Toggle } from '@/features/settings/components/shared/Toggle'
import { SendActionIcon } from '@/features/wallet/components/SendActionIcon'
import { AssetThumbnail } from './WalletAssetList'
import { SecureLockIcon } from '@/components/ui/SecureLockIcon'

type ResolveState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'resolved'; address: string; domain: string }
  | { status: 'invalid-domain' }
  | { status: 'error'; message: string }

function truncateAddress(addr: string | undefined): string {
  if (!addr) return ''
  if (addr.length <= 12) return addr
  return `${addr.slice(0, 6)}...${addr.slice(-4)}`
}

export interface SendFormHandle {
  /** Consume Back while reviewing so the parent does not discard the draft. */
  backFromConfirmation(): boolean
}

interface SendFormProps {
  ref?: Ref<SendFormHandle>
  onSend: (
    to: string,
    amount: string,
    comment?: string,
    encryptedComment?: boolean,
    jetton?: WalletSendJetton
  ) => Promise<void>
  isSending: boolean
  error: string | null
  balance: string // nanoTON
}

function parseAssetAmount(value: string, decimals: number): bigint {
  const match = /^(\d{1,37})(?:[.,](\d+))?$/.exec(value)
  if (!match) return 0n
  const [, whole, fraction = ''] = match
  if (fraction.length > decimals) return 0n
  const units = BigInt(whole + fraction.padEnd(decimals, '0'))
  return units < 1n << 120n ? units : 0n
}

function jettonLabel(jetton: WalletJetton): string {
  return jetton.symbol ?? jetton.name ?? truncateAddress(jetton.master)
}

function useRecipientField(disabled: boolean) {
  const { t } = useTranslation('wallet')
  const [to, setTo] = useState('')
  const [resolve, setResolve] = useState<ResolveState>({ status: 'idle' })
  const [debouncedTo, setDebouncedTo] = useState('')

  useEffect(() => {
    const id = setTimeout(() => setDebouncedTo(to), 400)
    return () => clearTimeout(id)
  }, [to])

  useEffect(() => {
    const v = debouncedTo.trim()
    if (!v || !v.toLowerCase().endsWith('.ton')) {
      setResolve({ status: 'idle' })
      return
    }
    if (!isValidRecipientInput(v)) {
      setResolve({ status: 'invalid-domain' })
      return
    }
    let cancelled = false
    setResolve({ status: 'loading' })
    walletClient
      .resolveRecipient(v)
      .then((r) => {
        if (cancelled) return
        if (!r || typeof (r as { address?: string }).address !== 'string') {
          setResolve({ status: 'error', message: 'Wallet not found' })
          return
        }
        setResolve({ status: 'resolved', address: (r as { address: string }).address, domain: v.toLowerCase() })
      })
      .catch((e) => {
        if (!cancelled) setResolve({ status: 'error', message: errorMessage(e) })
      })
    return () => {
      cancelled = true
    }
  }, [debouncedTo])

  const toEndsWithTon = to.toLowerCase().endsWith('.ton')
  const resolved = resolve.status === 'resolved' && resolve.domain === to.toLowerCase() ? resolve.address : ''
  const address = isValidTonAddress(to) ? to : resolved
  const toValid = Boolean(address)
  const recipientField = (
    <div className="space-y-2">
      <label className="text-sm font-medium text-foreground" htmlFor="send-to">
        {t('send.recipientLabel')}
      </label>
      <Input
        id="send-to"
        disabled={disabled}
        value={to}
        onChange={(e) => setTo(e.target.value.trim())}
        placeholder={t('send.recipientPlaceholder')}
        className={cn(
          to && !isValidTonAddress(to) && !toEndsWithTon && 'border-destructive focus-visible:ring-destructive'
        )}
        aria-invalid={to ? !isValidTonAddress(to) && !toEndsWithTon : undefined}
      />
      {to && !isValidTonAddress(to) && !toEndsWithTon && (
        <p className="text-xs text-destructive">{t('send.invalidAddress')}</p>
      )}
      {toEndsWithTon && resolve.status === 'loading' && (
        <p className="text-xs text-muted-foreground flex items-center gap-1">
          <LoaderCircle className="h-3 w-3 animate-spin" aria-hidden="true" />
          Resolving domain...
        </p>
      )}
      {toEndsWithTon && resolve.status === 'resolved' && toValid && (
        <p className="text-xs text-muted-foreground font-mono">{truncateAddress(resolve.address)}</p>
      )}
      {toEndsWithTon && resolve.status === 'error' && <p className="text-xs text-destructive">{resolve.message}</p>}
      {toEndsWithTon && resolve.status === 'invalid-domain' && (
        <p className="text-xs text-destructive">{t('send.invalidDomain')}</p>
      )}
    </div>
  )
  return { to, setTo, toValid, address, recipientField }
}

function useTransferComment(disabled: boolean) {
  const { t } = useTranslation('wallet')
  const [comment, setComment] = useState('')
  const [encryptedComment, setEncryptedComment] = useState(false)
  const trimmedComment = comment.trim()
  const commentBytes = utf8ByteLength(trimmedComment)
  const commentTooLong = commentBytes > WALLET_MAX_COMMENT_BYTES
  const resetComment = () => {
    setComment('')
    setEncryptedComment(false)
  }
  const commentField = (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <label className="text-sm font-medium text-foreground" htmlFor="send-comment">
          {t('send.commentLabel')}
        </label>
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground">{t('send.encryptedLabel')}</span>
          <Toggle
            disabled={disabled}
            checked={encryptedComment}
            onChange={setEncryptedComment}
            ariaLabel={t('send.encryptedAria')}
          />
        </div>
      </div>
      <textarea
        id="send-comment"
        disabled={disabled}
        value={comment}
        onChange={(e) => setComment(e.target.value)}
        placeholder={t('send.commentPlaceholder')}
        rows={2}
        spellCheck={false}
        autoComplete="off"
        className={cn(
          'w-full resize-none rounded-lg border border-input bg-transparent px-3 py-2 text-sm text-foreground',
          'shadow-sm transition-colors placeholder:text-muted-foreground',
          'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
          commentTooLong && 'border-destructive focus-visible:ring-destructive'
        )}
        aria-invalid={commentTooLong || undefined}
      />
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {t(encryptedComment ? 'send.encryptedNote' : 'send.commentNote')}
        </p>
        <span
          className={cn('text-xs tabular-nums shrink-0', commentTooLong ? 'text-destructive' : 'text-muted-foreground')}
        >
          {commentBytes}/{WALLET_MAX_COMMENT_BYTES}
        </span>
      </div>
    </div>
  )
  return { commentField, trimmedComment, encryptedComment, commentTooLong, resetComment }
}

export function NftSendForm({
  nft,
  name,
  disabled,
  saving,
  onTransfer,
}: {
  nft: WalletNft
  name: string
  disabled: boolean
  saving: boolean
  onTransfer: (address: string, comment?: string, encrypted?: boolean) => void
}) {
  const { t } = useTranslation('wallet')
  const { address, recipientField } = useRecipientField(disabled)
  const { commentField, trimmedComment, encryptedComment, commentTooLong } = useTransferComment(disabled)
  return (
    <div className="flex flex-col gap-4">
      {recipientField}
      <div className="space-y-2">
        <p className="text-sm font-medium text-foreground">{t('nftDns.asset')}</p>
        <div className="flex min-w-0 items-center gap-2 rounded-card border border-border bg-input px-2 py-1 shadow-sm">
          <div className="size-8 shrink-0 overflow-hidden rounded-lg">
            <AssetThumbnail nft={nft} name={name} />
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-medium leading-4 text-heading" title={name}>
              {name}
            </p>
            {nft.collection && (
              <p className="truncate text-xs leading-4 text-muted-foreground" dir="auto">
                {nft.collection}
              </p>
            )}
          </div>
        </div>
      </div>
      {commentField}
      <Button
        type="button"
        disabled={disabled || !address || commentTooLong}
        onClick={() => onTransfer(address, trimmedComment || undefined, Boolean(trimmedComment && encryptedComment))}
        className="w-full"
      >
        {saving ? (
          <LoaderCircle className="h-4 w-4 mr-1.5 animate-spin" aria-hidden="true" />
        ) : (
          <SendActionIcon className="h-4 w-4 mr-1.5" />
        )}
        {saving ? t('send.sending') : t('send.reviewButton')}
      </Button>
    </div>
  )
}

export const SendForm = memo(function SendForm({ ref, onSend, isSending, error, balance }: SendFormProps) {
  const { t } = useTranslation('wallet')
  const { to, setTo, toValid, recipientField } = useRecipientField(isSending)
  // Keep the raw draft: dropping a separator while typing can change the amount.
  const [amount, setAmount] = useState('')
  const amountErrorId = useId()
  const [jettons, setJettons] = useState<WalletJetton[]>([])
  const [selectedMaster, setSelectedMaster] = useState('')
  const jetton = jettons.find((asset) => asset.master === selectedMaster)
  const symbol = jetton ? jettonLabel(jetton) : 'GRAM'
  const decimals = jetton?.decimals ?? 9
  const assetBalance = BigInt(jetton?.balance ?? balance ?? '0')
  const amountUnits = parseAssetAmount(amount, decimals)

  useEffect(() => {
    let current = true
    async function load() {
      let offset: number | null = 0
      while (current && offset !== null) {
        const result = await walletClient.getJettons(offset)
        if (!current || result.status === 'disabled') return
        const available = result.jettons.filter((asset) => asset.decimals !== undefined)
        setJettons((previous) => {
          const byMaster = new Map(previous.map((asset) => [asset.master, asset]))
          for (const asset of available) byMaster.set(asset.master, asset)
          return [...byMaster.values()]
        })
        offset = result.nextOffset
      }
    }
    void load().catch(() => undefined)
    return () => {
      current = false
    }
  }, [])
  const { commentField, trimmedComment, encryptedComment, commentTooLong, resetComment } = useTransferComment(isSending)
  const [confirming, setConfirming] = useState(false)
  const backFromConfirmation = useCallback(() => {
    if (!confirming) return false
    if (!isSending) setConfirming(false)
    return true
  }, [confirming, isSending])
  useImperativeHandle(ref, () => ({ backFromConfirmation }), [backFromConfirmation])
  const [success, setSuccess] = useState(false)
  const amountValid = amountUnits > 0n
  const invalidAmount = amount !== '' && !amountValid
  const exceedsBalance = amountUnits > assetBalance
  const canProceed = toValid && amountValid && !exceedsBalance && !commentTooLong

  const handleMax = () => {
    const maxNano = jetton ? assetBalance : assetBalance > TX_FEE_RESERVE_NANO ? assetBalance - TX_FEE_RESERVE_NANO : 0n
    if (maxNano > 0n) {
      setAmount(jetton ? formatJettonBalance(maxNano.toString(), decimals) : formatTonAmount(maxNano.toString()))
    }
  }

  const handleConfirm = () => {
    if (canProceed) setConfirming(true)
  }

  const handleSend = async () => {
    try {
      if (jetton) {
        await onSend(
          to,
          amountUnits.toString(),
          trimmedComment || undefined,
          encryptedComment && Boolean(trimmedComment),
          {
            master: jetton.master,
            decimals,
          }
        )
      } else {
        await onSend(
          to,
          amountUnits.toString(),
          trimmedComment || undefined,
          encryptedComment && Boolean(trimmedComment)
        )
      }
      setSuccess(true)
      setConfirming(false)
      setTo('')
      setAmount('')
      setSelectedMaster('')
      resetComment()
      setTimeout(() => setSuccess(false), UI_NOTIFICATION_TIMEOUT_MS)
    } catch {
      setConfirming(false)
    }
  }

  if (success) {
    return (
      <div className="flex flex-col items-center justify-center py-4 gap-2">
        <CheckCircle2 className="h-8 w-8 text-success" aria-hidden="true" />
        <p className="text-base font-medium text-foreground">{t('send.success')}</p>
        <p className="text-sm text-muted-foreground">{t('send.successDesc')}</p>
      </div>
    )
  }

  if (confirming) {
    return (
      <div className="flex flex-col gap-4">
        <div className="bg-muted rounded-lg p-4 space-y-3">
          <h3 className="text-sm font-medium text-heading">{t('send.confirm')}</h3>
          <div className="space-y-2 text-sm">
            <div className="flex justify-between">
              <span className="text-muted-foreground">{t('send.to')}</span>
              <span className="font-mono text-foreground text-xs break-all max-w-[200px]">{to}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">{t('send.amount')}</span>
              <span className="font-medium text-foreground">
                {amount} {symbol}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">{t('send.fee')}</span>
              <span className="text-muted-foreground">{jetton ? t('send.jettonFee') : t('send.estimatedFee')}</span>
            </div>
            {trimmedComment && (
              <div className="flex justify-between gap-3">
                <span className="text-muted-foreground shrink-0">{t('send.comment')}</span>
                <span className="text-foreground text-xs break-words text-right max-w-[200px]">{trimmedComment}</span>
              </div>
            )}
            {trimmedComment && encryptedComment && (
              <div className="flex justify-between gap-3">
                <span className="text-muted-foreground shrink-0">{t('send.privacy')}</span>
                <span className="inline-flex items-center gap-1 text-xs text-foreground">
                  <SecureLockIcon className="h-3 w-3" />
                  {t('send.encryptedLabel')}
                </span>
              </div>
            )}
          </div>
        </div>

        {error && <p className="text-sm text-destructive">{error}</p>}

        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="glass" className="flex-1" onClick={backFromConfirmation} disabled={isSending}>
            <ArrowLeft className="h-4 w-4 mr-1.5" aria-hidden="true" />
            {t('send.back')}
          </Button>
          <Button type="button" className="flex-1" onClick={handleSend} disabled={isSending}>
            {isSending ? (
              <LoaderCircle className="h-4 w-4 mr-1.5 animate-spin" aria-hidden="true" />
            ) : (
              <SendActionIcon className="h-4 w-4 mr-1.5" />
            )}
            {isSending ? t('send.sending') : t('send.confirm')}
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      {recipientField}

      <div className="space-y-2">
        <label className="text-sm font-medium text-foreground" htmlFor="send-amount">
          {t('send.amountLabel')}
        </label>
        <div className="relative">
          <Input
            id="send-amount"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            placeholder="0.0"
            inputMode="decimal"
            className={cn('pr-40', invalidAmount && 'border-destructive focus-visible:ring-destructive')}
            aria-invalid={invalidAmount || undefined}
            aria-describedby={invalidAmount ? amountErrorId : undefined}
          />
          <div className="absolute inset-y-1 right-1 flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleMax}
              className="text-xs text-primary hover:text-primary/80 font-medium"
            >
              {t('send.max')}
            </button>
            <div className="relative flex h-full">
              <select
                value={selectedMaster}
                aria-label={t('send.asset')}
                className="h-full max-w-28 cursor-pointer appearance-none truncate rounded-full bg-muted pl-2.5 pr-6 text-sm font-medium text-foreground focus-visible:outline focus-visible:outline-ring"
                onChange={(event) => {
                  setSelectedMaster(event.target.value)
                  setAmount('')
                }}
              >
                <option value="">GRAM</option>
                {jettons.map((asset) => (
                  <option key={asset.master} value={asset.master}>
                    {jettonLabel(asset)}
                  </option>
                ))}
              </select>
              <ChevronDown
                className="pointer-events-none absolute right-1.5 top-1/2 size-3 -translate-y-1/2"
                aria-hidden="true"
              />
            </div>
          </div>
        </div>
        {invalidAmount && (
          <p id={amountErrorId} className="text-xs text-destructive">
            {t('send.invalidAmount')}
          </p>
        )}
        {exceedsBalance && <p className="text-xs text-destructive">{t('send.insufficientBalance')}</p>}
        <p className="text-xs text-muted-foreground">
          {jetton ? t('send.jettonFee') : t('send.feeNote', { fee: '~0.01' })}
        </p>
      </div>

      {commentField}

      {error && <p className="text-sm text-destructive">{error}</p>}

      <Button type="button" onClick={handleConfirm} disabled={!canProceed} className="w-full">
        <SendActionIcon className="h-4 w-4 mr-1.5" />
        {t('send.reviewButton')}
      </Button>
    </div>
  )
})
