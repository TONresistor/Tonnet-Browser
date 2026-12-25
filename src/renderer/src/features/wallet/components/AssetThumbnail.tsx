import { useEffect, useState } from 'react'
import { Coins, ImageIcon } from 'lucide-react'
import type { WalletNft } from '@shared/ipc-contract/wallet'
import { hasLocalDnsArtwork } from '@shared/utils/ton'
import { cn } from '@/lib/utils'
import { walletClient } from '../client'

function TonDnsArtwork({ domain }: { domain: string }) {
  const length = domain.indexOf('.')
  const tier = length <= 4 ? 'super' : length <= 7 ? 'rare' : length <= 10 ? 'medium' : 'normal'
  const advance = 0.6
  const maxWidth = 784
  let size = 92
  let text = domain
  while (size > 40 && text.length * size * advance > maxWidth) size -= 4
  while (text.length * size * advance > maxWidth) {
    const middle = Math.floor(text.length / 2)
    text = text.slice(0, middle - 5) + '...' + text.slice(middle + 5)
  }
  const width = Math.floor(text.length * size * advance)

  return (
    <span className="ton-dns-artwork" data-tier={tier} aria-hidden="true" dir="ltr">
      <span className="ton-dns-plate" style={{ width: `${((width + 120) / 1024) * 100}%` }} />
      <svg viewBox="0 0 1024 1024" className="relative block w-full">
        <path
          fill="currentColor"
          fillRule="evenodd"
          d="M134 64a70 70 0 1 0 0 140a70 70 0 1 0 0-140Z
             M114.5 110h39a9 9 0 0 1 7.8 13.5l-24.5 42a3.25 3.25 0 0 1-5.6 0l-24.5-42a9 9 0 0 1 7.8-13.5Z
             M131 116h-16.5a2.75 2.75 0 0 0-2.4 4.1L131 152Z
             M137 116h16.5a2.75 2.75 0 0 1 2.4 4.1L137 152Z"
        />
        <text
          x="512"
          y={512 + (size * 5) / 18}
          textAnchor="middle"
          fontSize={size}
          textLength={width}
          lengthAdjust="spacingAndGlyphs"
          textRendering="geometricPrecision"
        >
          {text}
        </text>
      </svg>
    </span>
  )
}

export function AssetThumbnail({
  nft,
  thumbnailKey = nft?.thumbnailKey,
  src = nft?.thumbnail,
  name = nft?.name,
}: {
  nft?: WalletNft
  thumbnailKey?: string
  src?: string
  name?: string
}) {
  if (hasLocalDnsArtwork(nft?.dnsKind, name)) return <TonDnsArtwork domain={name} />
  return <ThumbnailImage key={thumbnailKey ?? src} thumbnailKey={thumbnailKey} initial={src} nft={!!nft} />
}

function ThumbnailImage({ thumbnailKey, initial, nft }: { thumbnailKey?: string; initial?: string; nft: boolean }) {
  const [src, setSrc] = useState<string | null | undefined>(initial)
  useEffect(() => {
    if (!thumbnailKey) return
    let current = true
    void walletClient
      .getAssetThumbnail(thumbnailKey)
      .then((result) => {
        if (current) setSrc(result)
      })
      .catch(() => undefined)
    return () => {
      current = false
    }
  }, [thumbnailKey])
  const Icon = nft ? ImageIcon : Coins
  const shape = nft ? 'aspect-square w-full' : 'size-8 shrink-0 rounded-full'
  return src ? (
    <img src={src} alt="" className={cn('object-contain', shape, nft && 'bg-muted')} onError={() => setSrc(null)} />
  ) : (
    <span className={cn('grid place-items-center bg-muted text-muted-foreground', shape)}>
      <Icon className={nft ? 'size-7' : 'size-4'} aria-hidden="true" />
    </span>
  )
}
