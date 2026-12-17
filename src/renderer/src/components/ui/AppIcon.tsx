import type { ComponentType } from 'react'
import { ArrowLeft, ArrowRight, RotateCw, Settings, X } from 'lucide-react'
import homeIcon from '@/assets/home.svg'
import walletIcon from '@/assets/wallet.svg'
import storageIcon from '@/assets/storage.svg'
import storageFilterAllIcon from '@/assets/storage-filter-all.svg'
import storageFilterDownloadIcon from '@/assets/storage-filter-download.svg'
import storageFilterCompleteIcon from '@/assets/storage-filter-complete.svg'
import messengerIcon from '@/assets/messenger.svg'
import messengerAdminIcon from '@/assets/messenger-admin.svg'
import cocoonIcon from '@/assets/cocoon.png'
import appearanceIcon from '@/assets/appearance.svg'
import privacyIcon from '@/assets/privacy.svg'
import networkIcon from '@/assets/network.svg'
import historyIcon from '@/assets/history.svg'
import dnsIcon from '@/assets/dns.svg'
import bookmarkIcon from '@/assets/bookmark.svg'
import keyboardIcon from '@/assets/keyboard.svg'
import messengerDeviceIcon from '@/assets/messenger-device.svg'
import messengerResetIcon from '@/assets/messenger-reset.svg'
import anonAvatarIcon from '@/assets/anon-avatar.svg'
import tonIcon from '@/assets/ton.svg'
import gramIcon from '@/assets/gram.svg'
import swapSettingsIcon from '@/assets/swap-settings.svg'
import { cn } from '@/lib/utils'

export function AuctionIcon({ className }: { className?: string }) {
  return (
    <svg
      width="28"
      height="28"
      viewBox="0 0 28 28"
      fill="currentColor"
      aria-hidden="true"
      className={cn('shrink-0', className)}
    >
      <path d="M5.31191 22.2454C4.58763 22.2454 4 22.8623 4 23.6227C4 24.3831 4.58763 25 5.31191 25V22.2454ZM13.1834 25C13.9077 25 14.4953 24.3831 14.4953 23.6227C14.4953 22.8623 13.9077 22.2454 13.1834 22.2454V25ZM5.31191 25H13.1834V22.2454H5.31191V25Z" />
      <path d="M14.3364 5.94469L19.2834 11.1383L14.8489 15.7947L9.90104 10.6011L14.3364 5.94469Z" />
      <path d="M15.5202 3.40351C15.0078 3.94062 15.0078 4.81308 15.5202 5.35109L19.8489 9.89546C20.3613 10.4335 21.1924 10.4335 21.704 9.89546C22.2165 9.35835 22.2165 8.48588 21.704 7.94787L17.3754 3.40351C16.8629 2.8655 16.0318 2.8655 15.5202 3.40351Z" />
      <path d="M7.4805 11.8439C6.96803 12.381 6.96803 13.2535 7.4805 13.7915L11.8091 18.3359C12.3216 18.8739 13.1526 18.8739 13.6651 18.3359C14.1767 17.7988 14.1767 16.9263 13.6651 16.3883L9.33562 11.8439C8.82316 11.3059 7.99296 11.3059 7.4805 11.8439Z" />
      <path d="M19.1775 13.0867L24.4875 18.6605C25.1708 19.3778 25.1708 20.5408 24.4875 21.2582C23.8042 21.9755 22.6965 21.9755 22.0132 21.2582L16.704 15.6835L19.1775 13.0867Z" />
    </svg>
  )
}

const VECTOR_ICONS = {
  back: ArrowLeft,
  forward: ArrowRight,
  reload: RotateCw,
  stop: X,
  settings: Settings,
} as const satisfies Record<string, ComponentType<{ className?: string; 'aria-hidden'?: boolean }>>

const MASK_ICONS = {
  home: homeIcon,
  wallet: walletIcon,
  storage: storageIcon,
  storageFilterAll: storageFilterAllIcon,
  storageFilterDownload: storageFilterDownloadIcon,
  storageFilterComplete: storageFilterCompleteIcon,
  messenger: messengerIcon,
  messengerAdmin: messengerAdminIcon,
  cocoon: cocoonIcon,
  appearance: appearanceIcon,
  privacy: privacyIcon,
  network: networkIcon,
  history: historyIcon,
  dns: dnsIcon,
  bookmark: bookmarkIcon,
  keyboard: keyboardIcon,
  messengerDevice: messengerDeviceIcon,
  messengerReset: messengerResetIcon,
  anonAvatar: anonAvatarIcon,
  ton: tonIcon,
  gram: gramIcon,
  swapSettings: swapSettingsIcon,
} as const

export type AppIconName = keyof typeof VECTOR_ICONS | keyof typeof MASK_ICONS

interface AppIconProps {
  name: AppIconName
  className?: string
}

export function AppIcon({ name, className }: AppIconProps): React.JSX.Element {
  if (name in VECTOR_ICONS) {
    const Icon = VECTOR_ICONS[name as keyof typeof VECTOR_ICONS]
    return <Icon className={className} aria-hidden />
  }

  const source = MASK_ICONS[name as keyof typeof MASK_ICONS]
  return (
    <span
      aria-hidden="true"
      data-app-icon={name}
      className={cn('inline-block shrink-0', className)}
      style={{
        backgroundColor: 'currentColor',
        maskImage: `url("${source}")`,
        WebkitMaskImage: `url("${source}")`,
        maskPosition: 'center',
        WebkitMaskPosition: 'center',
        maskRepeat: 'no-repeat',
        WebkitMaskRepeat: 'no-repeat',
        maskSize: 'contain',
        WebkitMaskSize: 'contain',
      }}
    />
  )
}
