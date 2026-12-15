import type {
  ChatIdentityInfo,
  OwnChatIdentity,
  AppSettings,
  ProxyStatus,
  WalletState,
  WalletSnapshot,
  WalletTransaction,
  PaymentNotificationData,
  StorageBag,
} from './types'
import type { CocoonState, CocoonLogEvent, WithdrawDriverEvent, RecoveryDriverEvent } from './cocoon-types'
import type { ChatTimelineItem, ChatConnectionEvent, ChatRoomState, ChatRoomPresence } from './ipc-contract/chat'
import type { BrowserShortcutCommand } from './ipc-contract/browsing'

export interface ProxyStatusEvent extends Partial<ProxyStatus> {
  status?: string
  anonymousMode?: boolean
  circuitRelays?: string[]
}

export interface PageNavigateEvent {
  tabId: string
  url: string
  canGoBack: boolean
  canGoForward: boolean
  nativeIndex?: number
  newVisit?: boolean
}

export interface SettingsChangedEvent {
  reset?: boolean
  category?: string
  values?: object
  settings?: AppSettings
}

export interface IpcEventMap {
  'page:loading': [loading: boolean, tabId: string]
  'page:navigate': [event: PageNavigateEvent]
  'page:title': [title: string, tabId: string]
  'page:favicon': [favicon: string, tabId: string]
  'page:zoom': [zoom: number, tabId: string]
  'browser:shortcut': [command: BrowserShortcutCommand]
  'proxy:status': [status: ProxyStatusEvent]
  'proxy:progress': [progress: { step: number; message: string }]
  'proxy:auto-connect': []
  'storage:bags-updated': [bags: StorageBag[]]
  'storage:status': [status: { running: boolean }]
  'context:open-link': [url: string]
  'settings:changed': [change: SettingsChangedEvent]
  'tab:history-reset': [tabId: string, url: string]
  'wallet:balance-updated': [balance: string]
  'wallet:state-changed': [state: WalletState]
  'wallet:snapshot-changed': [snapshot: WalletSnapshot]
  'wallet:new-transaction': [tx: WalletTransaction]
  'wallet:payment-req': [notification: PaymentNotificationData]
  'wallet:payment-made': [notification: PaymentNotificationData]
  'wallet:payment-failed': [notification: PaymentNotificationData]
  'overlay:action': [overlayId: string, actionType: string, actionData: unknown]
  'chat:timeline': [item: ChatTimelineItem]
  'chat:dm': [
    msg: {
      id: string
      peerKey: string
      text: string
      ts: number
      identity: ChatIdentityInfo
      direction: 'sent' | 'received'
    },
  ]
  'chat:connection': [event: ChatConnectionEvent]
  'chat:room-state': [state: ChatRoomState]
  'chat:room-presence': [presence: ChatRoomPresence]
  'chat:identity-changed': [identity: OwnChatIdentity]
  'cocoon:state-changed': [state: CocoonState]
  'cocoon:log': [event: CocoonLogEvent]
  'cocoon:withdraw:event': [event: WithdrawDriverEvent]
  'cocoon:recovery:event': [event: RecoveryDriverEvent]
}

export type IpcEventChannel = keyof IpcEventMap
