import { useEffect, useRef, useState } from 'react'
import { walletClient } from '../client'
import { useWalletStore } from '../store'
import { ArrowUp, ArrowDown, Globe, ShieldCheck } from 'lucide-react'
import { cn } from '@/lib/utils'
import { formatJettonBalance, formatTonAmount } from '@/lib/ton-utils'
import { InsetGroup } from '@/components/ui/ios/InsetGroup'
import { AuctionIcon } from '@/components/ui/AppIcon'
import { AddressChip } from '@/components/ui/ios/AddressChip'
import { useTranslation } from 'react-i18next'
import type { WalletTransaction } from '@shared/types'
import type { ReactNode } from 'react'
import { SecureLockIcon } from '@/components/ui/SecureLockIcon'

interface TransactionDetailViewProps {
  transaction: WalletTransaction
  selfAddress: string
  onBack: () => void
  density?: 'compact' | 'regular'
}

function DetailRow({ label, children, compact }: { label: string; children: ReactNode; compact: boolean }) {
  return (
    <div
      className={cn(
        'flex items-center justify-between gap-3 border-b border-border-subtle last:border-0',
        compact ? 'px-3 py-2.5' : 'px-4 py-3'
      )}
    >
      <span className={cn('shrink-0 text-muted-foreground', compact ? 'text-[12px]' : 'text-[13px]')}>{label}</span>
      <span className={cn('min-w-0 truncate text-right text-card-foreground', compact ? 'text-[13px]' : 'text-[14px]')}>
        {children}
      </span>
    </div>
  )
}

export function TransactionDetailView({
  transaction,
  selfAddress,
  onBack,
  density = 'regular',
}: TransactionDetailViewProps) {
  const { t, i18n } = useTranslation('wallet')
  const [retrying, setRetrying] = useState(false)
  const [retryError, setRetryError] = useState<string | null>(null)
  const isLocked = useWalletStore((state) => state.isLocked)
  const sessionRevision = useWalletStore((state) => state.sessionRevision)
  const [decrypted, setDecrypted] = useState<{ session: number; key: string; text: string } | null>(null)
  const [decrypting, setDecrypting] = useState(false)
  const [decryptError, setDecryptError] = useState(false)
  const decryption = useRef({ generation: 0 }).current
  const commentKey = JSON.stringify([transaction.id, transaction.encryptedComment])
  const compact = density === 'compact'

  useEffect(() => {
    decryption.generation++
    setDecrypted(null)
    setDecryptError(false)
    setDecrypting(false)
    return () => {
      decryption.generation++
    }
  }, [commentKey, sessionRevision, isLocked, decryption])

  const decryptedText =
    decrypted && !isLocked && decrypted.session === sessionRevision && decrypted.key === commentKey
      ? decrypted.text
      : undefined

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onBack()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onBack])

  const isReceive = transaction.type === 'receive'
  const isX402 = transaction.type === 'x402'
  const hashes = transaction.reserveKeyHashes
  const Icon = hashes ? ShieldCheck : isX402 ? Globe : isReceive ? ArrowDown : ArrowUp
  const amountColor = isReceive ? 'text-success' : 'text-foreground'
  const amountPrefix = isReceive ? '+' : '-'
  const jetton = transaction.jetton
  const nft = transaction.nft
  const title = transaction.dnsAuctionDomain
    ? t(isReceive ? 'history.auctionRefund' : 'history.auction')
    : hashes
      ? t('reserveKeys.activity')
      : nft
        ? t(isReceive ? 'nfts.received' : 'nfts.sent')
        : t(`history.types.${transaction.type}`)
  const from = isReceive ? (nft?.sender ?? jetton?.sender ?? transaction.address) : selfAddress
  const to = isReceive ? selfAddress : transaction.address

  return (
    <section className="min-w-0" aria-label={title}>
      <div
        className={cn('flex flex-col items-center gap-2 text-center', compact ? 'px-1 pb-4 pt-1' : 'px-5 pb-5 pt-2')}
      >
        <div
          className={cn(
            'flex items-center justify-center rounded-full',
            compact ? 'h-10 w-10' : 'h-12 w-12',
            isReceive ? 'bg-success' : 'bg-primary'
          )}
        >
          {transaction.dnsAuctionDomain ? (
            <AuctionIcon className="size-7 text-identity-foreground" />
          ) : (
            <Icon
              className={cn('text-identity-foreground', compact ? 'h-5 w-5' : 'h-6 w-6')}
              strokeWidth={2.5}
              aria-hidden="true"
            />
          )}
        </div>
        <p className="text-[13px] font-medium text-muted-foreground">{title}</p>
        {hashes && transaction.status === 'confirmed' ? (
          <p className="text-center text-sm text-success">{t('reserveKeys.confirmed')}</p>
        ) : nft ? (
          <div className="min-w-0 max-w-full text-center">
            <p className="break-words text-xl font-semibold text-foreground" dir="auto">
              {nft.name ?? nft.address}
            </p>
            {nft.collection && (
              <p className="break-words text-sm text-muted-foreground" dir="auto">
                {nft.collection}
              </p>
            )}
          </div>
        ) : (
          <p
            className={cn(
              'max-w-full break-all font-bold leading-none tabular-nums',
              compact ? 'text-[26px]' : 'text-[32px]',
              amountColor
            )}
          >
            {amountPrefix}
            {jetton && jetton.decimals === undefined ? (
              t('jettons.baseUnits', { balance: jetton.amount })
            ) : (
              <>
                {jetton && jetton.decimals !== undefined
                  ? formatJettonBalance(jetton.amount, jetton.decimals)
                  : formatTonAmount(transaction.amount)}
                <span className={cn('ml-1.5 font-semibold text-muted-foreground', compact ? 'text-base' : 'text-xl')}>
                  {jetton ? (jetton.symbol ?? t('tabs.jettons')) : 'GRAM'}
                </span>
              </>
            )}
          </p>
        )}
      </div>

      <div className="space-y-4">
        <InsetGroup>
          {transaction.dnsAuctionDomain && (
            <DetailRow label={t('history.domain')} compact={compact}>
              <bdi dir="ltr" title={transaction.dnsAuctionDomain}>
                {transaction.dnsAuctionDomain}
              </bdi>
            </DetailRow>
          )}
          <DetailRow label={t('detail.from', { defaultValue: 'From' })} compact={compact}>
            <AddressChip
              address={from}
              startChars={8}
              endChars={6}
              label={t('detail.copyAddress')}
              copiedLabel={t('receive.copied')}
              className="bg-transparent px-0"
            />
          </DetailRow>
          <DetailRow label={t('detail.to', { defaultValue: 'To' })} compact={compact}>
            <AddressChip
              address={to}
              startChars={8}
              endChars={6}
              label={t('detail.copyAddress')}
              copiedLabel={t('receive.copied')}
              className="bg-transparent px-0"
            />
          </DetailRow>
          {hashes &&
            [
              ['ML-DSA-44', hashes.mlHash],
              ['SLH-DSA-SHA2-192s', hashes.slhHash],
            ].map(([name, hash]) => (
              <div key={name} className="space-y-1 border-b border-border-subtle px-4 py-3 text-[13px] last:border-0">
                <p className="text-muted-foreground">{name} (SHA-512)</p>
                <p dir="ltr" className="select-text break-all font-mono">
                  {hash}
                </p>
              </div>
            ))}
          {isX402 && transaction.x402Domain && (
            <DetailRow label={t('detail.site', { defaultValue: 'Site' })} compact={compact}>
              {transaction.x402Domain}
            </DetailRow>
          )}
          {transaction.comment && !transaction.dnsAuctionDomain && (
            <DetailRow label={t('detail.comment', { defaultValue: 'Comment' })} compact={compact}>
              {transaction.comment}
            </DetailRow>
          )}
          {!transaction.comment && transaction.encryptedComment && (
            <DetailRow label={t('detail.comment', { defaultValue: 'Comment' })} compact={compact}>
              {decryptedText !== undefined ? (
                decryptedText
              ) : (
                <button
                  type="button"
                  disabled={isLocked || decrypting}
                  className="text-primary disabled:text-muted-foreground"
                  onClick={async () => {
                    const generation = ++decryption.generation
                    const session = sessionRevision
                    setDecrypting(true)
                    setDecryptError(false)
                    try {
                      const text = await walletClient.decryptComment(transaction.encryptedComment!)
                      const current = useWalletStore.getState()
                      if (
                        generation === decryption.generation &&
                        !current.isLocked &&
                        current.sessionRevision === session
                      )
                        setDecrypted({ session, key: commentKey, text })
                    } catch {
                      if (generation === decryption.generation) setDecryptError(true)
                    } finally {
                      if (generation === decryption.generation) setDecrypting(false)
                    }
                  }}
                >
                  {t(isLocked ? 'detail.unlockToDecrypt' : decrypting ? 'detail.decrypting' : 'detail.decryptComment')}
                </button>
              )}
              {decryptError && (
                <span role="alert" className="ml-2 text-destructive">
                  {t('detail.decryptFailed')}
                </span>
              )}
            </DetailRow>
          )}
          {transaction.commentEncrypted && (
            <DetailRow label={t('detail.privacy', { defaultValue: 'Privacy' })} compact={compact}>
              <span className="inline-flex items-center gap-1">
                <SecureLockIcon className="h-3.5 w-3.5" />
                {t('send.encryptedLabel')}
              </span>
            </DetailRow>
          )}
        </InsetGroup>

        <InsetGroup>
          {transaction.fee && (
            <DetailRow label={t('detail.fee', { defaultValue: 'Network fee' })} compact={compact}>
              {formatTonAmount(transaction.fee)} GRAM
            </DetailRow>
          )}
          <DetailRow label={t('detail.date', { defaultValue: 'Date' })} compact={compact}>
            {new Date(transaction.timestamp).toLocaleString(i18n.language)}
          </DetailRow>
          <DetailRow label={t('detail.status', { defaultValue: 'Status' })} compact={compact}>
            {transaction.operationState
              ? t(
                  `history.operation.${transaction.operationState === 'included' && transaction.execution && transaction.execution !== 'succeeded' ? `included-${transaction.execution}` : transaction.operationState}`,
                  { defaultValue: t(`history.status.${transaction.status}`) }
                )
              : t(`history.status.${transaction.status}`)}
          </DetailRow>
          {transaction.hash && (
            <DetailRow label={t('detail.hash', { defaultValue: 'Hash' })} compact={compact}>
              <AddressChip
                address={transaction.hash}
                startChars={8}
                endChars={8}
                label={t('detail.copyHash', { defaultValue: 'Copy hash' })}
                copiedLabel={t('receive.copied')}
                className="bg-transparent px-0"
              />
            </DetailRow>
          )}
        </InsetGroup>
      </div>
      {transaction.operationId && ['unknown', 'submitted', 'submitting'].includes(transaction.operationState ?? '') && (
        <div className="mt-4 space-y-2">
          <button
            type="button"
            disabled={retrying}
            className="w-full rounded-xl bg-muted px-4 py-3 text-sm disabled:opacity-50"
            onClick={async () => {
              setRetrying(true)
              setRetryError(null)
              try {
                await walletClient.retryOperation(transaction.operationId!)
              } catch {
                setRetryError(t('history.retryFailed'))
              } finally {
                setRetrying(false)
              }
            }}
          >
            {t('history.retrySameMessage')}
          </button>
          {retryError && (
            <p role="alert" className="text-sm text-destructive">
              {retryError}
            </p>
          )}
        </div>
      )}
    </section>
  )
}
