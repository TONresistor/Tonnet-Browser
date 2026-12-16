import { useId, useLayoutEffect, useRef } from 'react'
import { ArrowLeft, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { WalletNft } from '@shared/ipc-contract/wallet'
import { Button } from '@/components/ui/button'
import { AddressChip } from '@/components/ui/ios/AddressChip'
import { cn } from '@/lib/utils'
import { AssetThumbnail } from './WalletAssetList'
import { useWalletNftDns } from '../useWalletNftDns'
import { NftSendForm } from './SendForm'
import { WalletNftDns } from './WalletNftDns'

export function WalletNftDetail({
  nft,
  onTransferred,
  onBack,
  onClose,
  compact,
}: {
  nft: WalletNft
  onTransferred: () => void
  onBack: () => void
  onClose?: () => void
  compact?: boolean
}) {
  const { t } = useTranslation('wallet')
  const dns = useWalletNftDns(nft.dnsKind ? nft.address : undefined, onTransferred)
  const { transferring, toggleTransfer } = dns
  const back = () => {
    if (transferring) {
      if (!dns.saving) toggleTransfer(false)
    } else onBack()
  }
  const id = useId()
  const backButton = useRef<HTMLButtonElement>(null)
  const chainFields = [
    { label: t('nfts.address'), value: nft.address, copy: t('nfts.copyAddress') },
    { label: t('nfts.owner'), value: nft.ownerAddress, copy: t('nfts.copyOwnerAddress') },
    {
      label: t('nfts.saleStatus'),
      value: nft.onSale === undefined ? undefined : t(nft.onSale ? 'nfts.onSale' : 'nfts.notOnSale'),
    },
  ]
  useLayoutEffect(() => backButton.current?.focus({ preventScroll: true }), [transferring])
  const backControl = (
    <Button
      ref={backButton}
      type="button"
      variant="glass"
      size="sm"
      className="gap-1.5"
      onClick={back}
      disabled={transferring && dns.saving}
    >
      <ArrowLeft className="size-4" aria-hidden="true" />
      {t('send.back')}
    </Button>
  )

  const details = (
    <>
      {Boolean(nft.attributes?.length) && (
        <div>
          <h3 className="mb-1 text-xs font-semibold text-heading">{t('nfts.attributes')}</h3>
          <dl className="grid grid-cols-2 gap-1.5">
            {nft.attributes?.map(({ label, value }, index) => (
              <div
                key={`${label}-${index}`}
                className="min-w-0 rounded-lg border border-border-subtle bg-card px-2 py-1"
              >
                <dt className="break-words text-xs text-muted-foreground" dir="auto">
                  {label}
                </dt>
                <dd className="break-words text-xs font-medium" dir="auto">
                  {value}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      )}
      <dl className="divide-y divide-border-subtle rounded-card border border-border-subtle bg-card">
        {chainFields.map(
          ({ label, value, copy }) =>
            value !== undefined && (
              <div key={label} className="flex min-h-8 items-center justify-between gap-2 px-3 py-1 text-xs">
                <dt className="shrink-0 text-muted-foreground">{label}</dt>
                <dd className="min-w-0 truncate text-right" dir="auto" title={value}>
                  {copy ? (
                    <AddressChip
                      address={value}
                      startChars={5}
                      endChars={4}
                      label={copy}
                      copiedLabel={t('receive.copied')}
                      className="bg-transparent px-0 py-0.5"
                    />
                  ) : (
                    value
                  )}
                </dd>
              </div>
            )
        )}
      </dl>
    </>
  )

  return (
    <section
      aria-labelledby={transferring ? undefined : id}
      aria-label={transferring ? t('nftDns.transfer') : undefined}
      className={cn(
        'absolute inset-0 z-10 flex min-h-0 flex-col overflow-hidden',
        compact ? 'bg-[hsl(var(--elevation-1))]' : 'bg-background-secondary'
      )}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          back()
        }
      }}
    >
      {compact && (
        <header className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-3 py-1.5">
          {backControl}
          {onClose && (
            <Button
              type="button"
              variant="glass"
              size="icon"
              className="size-8"
              onClick={onClose}
              aria-label={t('common:buttons.close')}
            >
              <X className="size-3.5" aria-hidden="true" />
            </Button>
          )}
        </header>
      )}
      {transferring && dns.info && (
        <div className={cn('min-h-0 flex-1 overflow-auto', compact ? 'p-4' : 'p-5')}>
          <div className="mx-auto max-w-md space-y-4">
            {!compact && backControl}
            <NftSendForm
              nft={nft}
              name={dns.info.name}
              disabled={!dns.editable}
              saving={dns.saving}
              onTransfer={(recipient, comment, encrypted) =>
                void dns.submit({ op: 'transfer', recipient, ...(comment && { comment, encrypted }) })
              }
            />
            {dns.status && (
              <div role="status" className="text-xs text-muted-foreground">
                {t('nftDns.' + dns.status)}
              </div>
            )}
          </div>
        </div>
      )}
      <div hidden={transferring} className={cn('min-h-0 flex-1 overflow-auto', compact ? 'p-3' : 'p-4')}>
        <div className="mx-auto max-w-md space-y-4">
          {!compact && !transferring && backControl}
          <div className="space-y-4">
            <div
              className={cn(
                'mx-auto w-full overflow-hidden rounded-card border border-border-subtle',
                compact ? 'max-w-56' : 'max-w-80'
              )}
            >
              <AssetThumbnail src={nft.thumbnail} nft />
            </div>
            <div className="min-w-0 space-y-2 text-center">
              <div>
                <h2
                  id={id}
                  className={cn('break-words font-semibold text-heading', compact ? 'text-lg' : 'text-2xl')}
                  dir="auto"
                >
                  {dns.info?.claimable ? dns.info.name : (nft.name ?? t('tabs.nfts'))}
                </h2>
                {(nft.collection || nft.collectionAddress) && (
                  <div className="flex min-w-0 items-center justify-center gap-1 text-sm text-muted-foreground">
                    <span className="truncate" dir="auto" title={nft.collectionDescription ?? nft.collection}>
                      {nft.collection ?? t('nfts.collection')}
                    </span>
                    {nft.collectionAddress && (
                      <AddressChip
                        address={nft.collectionAddress}
                        displayAddress=""
                        label={t('nfts.copyCollectionAddress')}
                        copiedLabel={t('receive.copied')}
                        className="size-6 shrink-0 justify-center bg-transparent p-0 [&>span:first-child]:hidden"
                      />
                    )}
                  </div>
                )}
              </div>
              {nft.description && (
                <p className="whitespace-pre-line break-words text-sm text-card-foreground" dir="auto">
                  {nft.description}
                </p>
              )}
            </div>
          </div>
          {dns.info?.claimable && (
            <Button
              type="button"
              className="w-full"
              disabled={!dns.claimable}
              onClick={() => void dns.submit({ op: 'claim', name: dns.info!.name })}
            >
              {t(dns.saving ? 'nftDns.saving' : 'nftDns.claim')}
            </Button>
          )}
          {dns.info?.editable && (
            <Button
              type="button"
              variant="secondary"
              className="w-full"
              size="sm"
              disabled={!dns.editable}
              onClick={() => toggleTransfer(true)}
            >
              {t('nftDns.transfer')}
            </Button>
          )}
          {details}
          {nft.dnsKind && <WalletNftDns key={nft.address} dns={dns} />}
        </div>
      </div>
    </section>
  )
}
