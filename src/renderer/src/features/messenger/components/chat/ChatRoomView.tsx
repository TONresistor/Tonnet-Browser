import { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { ArrowLeft, AlertTriangle, LogOut, Pin, PinOff, RotateCcw, Search, Settings2, Trash2, X } from 'lucide-react'
import type { ChatPendingOperation, ChatRoomState } from '@shared/ipc-contract/chat'
import { cn } from '@/lib/utils'
import { EmptyState } from '@/components/ui/ios/EmptyState'
import { useConfirmAction } from '@/hooks/useConfirmAction'
import { ChatsIcon } from './ChatsIcon'
import { useTranslation } from 'react-i18next'
import { ChatComposer } from './ChatComposer'
import { ChatTimeline, MessageBubble } from './ChatTimeline'
import { RoomAdminPanel, type RoomMutation } from './RoomAdminPanel'
import './chat-room-view.css'
import { IdentityBadge, displayName } from './IdentityBadge'
import {
  avatarColor,
  formatTimelineItem,
  identitySeed,
  initial,
  roomLabel,
  timelineIdentityLabels,
  type ChatStatus,
  type ChatTimelineItem,
  type ChatTimelineMessage,
} from './util'

interface ChatRoomViewProps {
  room: string
  pendingRoomName?: string
  roomState: ChatRoomState | null
  onlineUsers: number | null
  canAdmin: boolean
  canModerate: boolean
  canWrite: boolean
  hasOlder: boolean
  loadingOlder: boolean
  status: ChatStatus
  error: string | null
  pending: ChatPendingOperation | null
  pendingBusy: boolean
  timeline: ChatTimelineItem[]
  input: string
  onInput: (v: string) => void
  onSend: () => void
  onRetryPending: () => void
  onDiscardPending: () => void
  onBack: () => void
  onProfile: () => void
  unread: number
  onRead: () => void
  sending?: { text: string; ts: number }
  onLeave: () => void
  onOpenDm: (message: ChatTimelineMessage) => void
  onMutate: (mutation: RoomMutation) => Promise<boolean>
  onLoadOlder: () => Promise<void>
}

function ChatRoomView({
  room,
  pendingRoomName,
  roomState,
  onlineUsers,
  canAdmin,
  canModerate,
  canWrite,
  hasOlder,
  loadingOlder,
  status,
  error,
  pending,
  pendingBusy,
  timeline,
  input,
  onInput,
  onSend,
  onRetryPending,
  onDiscardPending,
  onBack,
  onProfile,
  unread,
  onRead,
  sending,
  onLeave,
  onOpenDm,
  onMutate,
  onLoadOlder,
}: ChatRoomViewProps): React.JSX.Element {
  const { t } = useTranslation('common', { keyPrefix: 'chatUI' })
  const listRef = useRef<HTMLDivElement>(null)
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [adminOpen, setAdminOpen] = useState(false)
  const adminButtonRef = useRef<HTMLButtonElement>(null)
  const adminPanelId = useId()
  const closeAdmin = useCallback(() => {
    setAdminOpen(false)
    adminButtonRef.current?.focus()
  }, [])
  const [pinnedRequest, setPinnedRequest] = useState<{ messageId: string; nonce: number } | null>(null)
  const { reset: resetDiscardConfirm, trigger: triggerDiscardConfirm, isArmed: isDiscardArmed } = useConfirmAction()
  const pinnedRequestNonceRef = useRef(0)
  const pinnedLoadCursorRef = useRef<number | null>(null)

  useEffect(() => {
    setAdminOpen(false)
    setSearchOpen(false)
    setSearchQuery('')
    setPinnedRequest(null)
    pinnedRequestNonceRef.current = 0
    pinnedLoadCursorRef.current = null
  }, [room])

  useEffect(() => resetDiscardConfirm(), [pending?.eventId, resetDiscardConfirm])

  const identityLabels = useMemo(() => timelineIdentityLabels(timeline), [timeline])
  const pinnedMessageId = roomState?.pinnedMessages.at(-1)

  useEffect(() => {
    if (!pinnedRequest) return
    const target = Array.from(listRef.current?.querySelectorAll<HTMLElement>('[data-message-id]') ?? []).find(
      (element) => element.dataset.messageId === pinnedRequest.messageId
    )
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'center' })
      setPinnedRequest(null)
      pinnedLoadCursorRef.current = null
      return
    }
    if (!hasOlder) {
      setPinnedRequest(null)
      pinnedLoadCursorRef.current = null
      return
    }
    if (loadingOlder) return
    const cursor = timeline[0]?.seqno
    if (!cursor) {
      setPinnedRequest(null)
      pinnedLoadCursorRef.current = null
      return
    }
    if (pinnedLoadCursorRef.current === cursor) return
    pinnedLoadCursorRef.current = cursor
    void onLoadOlder()
  }, [hasOlder, loadingOlder, onLoadOlder, pinnedRequest, timeline])

  if (!room) {
    return (
      <div className="flex min-w-0 flex-1 items-center justify-center">
        <EmptyState icon={<ChatsIcon className="h-8 w-8" />} title={t('noRoom')} />
      </div>
    )
  }

  const connected = status === 'connected'
  const displayedRoomName = roomState?.name || pendingRoomName || roomLabel(room)
  const q = searchQuery.trim().toLowerCase()
  const visible = q
    ? timeline.filter((item) => {
        const text = formatTimelineItem(item, identityLabels).toLowerCase()
        return text.includes(q) || (item.kind === 'message' && item.identity.name.toLowerCase().includes(q))
      })
    : timeline
  let firstUnread = -1
  let remaining = unread
  for (let i = timeline.length - 1; i >= 0 && remaining > 0; i--) {
    const item = timeline[i]
    if (item.kind === 'message' && !item.self) {
      firstUnread = i
      remaining--
    }
  }
  const latest = timeline.at(-1)
  const pinned = new Set(roomState?.pinnedMessages ?? [])

  const openPinnedMessage = (): void => {
    if (!pinnedMessageId) return
    setAdminOpen(false)
    setSearchOpen(false)
    setSearchQuery('')
    pinnedLoadCursorRef.current = null
    pinnedRequestNonceRef.current += 1
    setPinnedRequest({ messageId: pinnedMessageId, nonce: pinnedRequestNonceRef.current })
  }

  return (
    <div className="messenger-room flex min-h-0 min-w-0 flex-1">
      <div
        className={cn(
          'messenger-room-layout flex min-h-0 min-w-0 flex-1',
          adminOpen && canAdmin && roomState && 'is-admin-open'
        )}
      >
        <div className="messenger-conversation relative flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="m-3 mb-0 flex items-center gap-2">
            <div className="flex min-w-0 flex-1 items-center gap-2.5 rounded-full border border-border-subtle bg-elevation-1 px-3 py-1.5 shadow-panel">
              <button
                type="button"
                aria-label={t('backRooms')}
                title={t('backRooms')}
                className="grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-surface hover:text-foreground"
                onClick={() => {
                  if (adminOpen) closeAdmin()
                  else if (searchOpen) {
                    setSearchOpen(false)
                    setSearchQuery('')
                  } else onBack()
                }}
              >
                <ArrowLeft className="size-[18px]" />
              </button>
              <button
                type="button"
                disabled={!roomState || roomState.roomId !== room}
                className="flex min-w-0 flex-1 items-center gap-2.5 text-left enabled:hover:[&_strong]:underline"
                aria-label={t('openRoom')}
                onClick={onProfile}
              >
                <span
                  className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-[14px] font-semibold text-identity-foreground"
                  style={{ backgroundColor: avatarColor(room) }}
                >
                  {initial(displayedRoomName)}
                </span>
                <div className="min-w-0 flex-1">
                  <strong
                    className="block truncate text-[15px] font-semibold leading-tight text-heading"
                    title={displayedRoomName}
                  >
                    {displayedRoomName}
                  </strong>
                  <div className="flex items-center gap-2 whitespace-nowrap text-[12px] leading-tight text-muted-foreground [&>span]:truncate">
                    <span>{t(status)}</span>
                    {onlineUsers !== null && <span>{t('online', { count: onlineUsers })}</span>}
                  </div>
                </div>
              </button>
              {roomState && roomState.pinnedMessages.length > 0 && (
                <button
                  type="button"
                  onClick={openPinnedMessage}
                  disabled={loadingOlder}
                  aria-label={t('openPins')}
                  title={t('openPins')}
                  className="ml-auto flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-surface hover:text-foreground disabled:opacity-40"
                >
                  <Pin className="h-[17px] w-[17px]" />
                </button>
              )}
              <div className="flex shrink-0 items-center gap-0.5">
                {canAdmin && (
                  <button
                    type="button"
                    ref={adminButtonRef}
                    onClick={() => {
                      setAdminOpen((open) => !open)
                      setSearchOpen(false)
                    }}
                    aria-expanded={adminOpen && Boolean(roomState)}
                    aria-controls={adminPanelId}
                    aria-label={t('admin')}
                    className={cn(
                      'flex h-8 w-8 items-center justify-center rounded-full transition-colors',
                      adminOpen ? 'bg-surface-active text-foreground' : 'text-muted-foreground hover:bg-surface'
                    )}
                  >
                    <Settings2 className="h-[18px] w-[18px]" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setAdminOpen(false)
                    setSearchOpen((o) => !o)
                  }}
                  aria-label={t('search')}
                  title={t('searchHint')}
                  className={cn(
                    'flex h-8 w-8 items-center justify-center rounded-full transition-colors',
                    searchOpen
                      ? 'bg-surface-active text-foreground'
                      : 'text-muted-foreground hover:bg-surface hover:text-foreground'
                  )}
                >
                  <Search className="h-[18px] w-[18px]" />
                </button>
                <button
                  type="button"
                  onClick={onLeave}
                  disabled={pending !== null || pendingBusy}
                  aria-label={t('leaveLabel')}
                  title={pending ? t('resolveLeave') : t('leaveLabel')}
                  className="flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-surface hover:text-foreground disabled:opacity-40"
                >
                  <LogOut className="h-[18px] w-[18px]" />
                </button>
              </div>
            </div>
          </div>
          {searchOpen && (
            <div className="mx-3 mt-2 flex items-center gap-2 rounded-full border border-border-subtle bg-elevation-1 px-3 py-1.5 shadow-panel">
              <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t('search')}
                aria-label={t('search')}
                autoFocus
                className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground/50"
              />
              <button
                type="button"
                onClick={() => {
                  setSearchOpen(false)
                  setSearchQuery('')
                }}
                aria-label={t('closeSearch')}
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-surface hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          {error && (
            <div className="mx-3 mt-2 rounded-card border border-destructive/20 bg-destructive/10 px-4 py-2 text-sm text-destructive">
              {error}
            </div>
          )}

          {pending && (
            <div className="mx-3 mt-2 flex items-start gap-3 rounded-card border border-warning/30 bg-warning/10 px-4 py-3 text-sm">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
              <div className="min-w-0 flex-1">
                <div className="font-medium text-foreground">
                  {pending.status === 'committed' ? t('confirmed') : t('unknown')}
                </div>
                <div className="mt-0.5 whitespace-pre-wrap break-words text-muted-foreground">{pending.summary}</div>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={!connected || pendingBusy}
                    onClick={onRetryPending}
                    className="inline-flex items-center gap-1.5 rounded-full border border-border-subtle px-3 py-1 text-xs font-medium disabled:opacity-40"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    {pending.status === 'committed' ? t('apply') : t('retry')}
                  </button>
                  <button
                    type="button"
                    disabled={pendingBusy}
                    onClick={() => {
                      if (triggerDiscardConfirm(pending.eventId)) onDiscardPending()
                    }}
                    className="inline-flex items-center gap-1.5 rounded-full border border-destructive/30 px-3 py-1 text-xs font-medium text-destructive disabled:opacity-40"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    {isDiscardArmed(pending.eventId) ? t('confirmDiscard') : t('discard')}
                  </button>
                </div>
                {isDiscardArmed(pending.eventId) && (
                  <div className="mt-1.5 text-xs text-destructive">{t('discardHint')}</div>
                )}
              </div>
            </div>
          )}

          <ChatTimeline
            listRef={listRef}
            conversation={room}
            filtered={!!q}
            unread={unread}
            onRead={onRead}
            lastId={sending ? 'sending-' + sending.ts : latest?.eventId}
            own={!!sending || (latest?.kind === 'message' && latest.self)}
          >
            {hasOlder && (
              <div className="flex justify-center pb-1">
                <button
                  type="button"
                  disabled={loadingOlder}
                  onClick={() => void onLoadOlder()}
                  className="rounded-full border border-border-subtle px-3 py-1 text-xs text-muted-foreground disabled:opacity-50"
                >
                  {loadingOlder ? t('loading') : t('loadOlder')}
                </button>
              </div>
            )}
            {visible.length === 0 && (q || status !== 'error') && (
              <div className="mt-10 text-center text-sm text-muted-foreground">
                {q ? t('noMatch') : connected ? t('empty') : t('connectingRoom')}
              </div>
            )}
            {visible.map((item, index) => {
              if (item.kind !== 'message') {
                return (
                  <div key={item.eventId} data-event="" className="flex flex-col items-center px-4 py-1 text-center">
                    <span className="text-xs text-muted-foreground">{formatTimelineItem(item, identityLabels)}</span>
                    <span className="mt-0.5 text-[10px] text-muted-foreground/70">
                      {new Date(item.ts).toLocaleTimeString()}
                    </span>
                  </div>
                )
              }
              const message = item
              return (
                <MessageBubble
                  key={message.eventId}
                  messageId={message.messageId}
                  ts={message.ts}
                  text={message.text}
                  self={message.self}
                  firstUnread={!q && index === firstUnread}
                  author={
                    !message.self && (
                      <div
                        className="mb-0.5 flex items-center gap-1 text-xs font-medium"
                        title={message.identity.domain}
                      >
                        <button
                          type="button"
                          onClick={() => onOpenDm(message)}
                          title={t('sendDirect')}
                          className="min-w-0 truncate cursor-pointer text-left hover:underline"
                          style={{ color: avatarColor(identitySeed(message)) }}
                        >
                          {displayName(message.identity, message.nick)}
                        </button>
                        <IdentityBadge identity={message.identity} />
                      </div>
                    )
                  }
                  actions={
                    <>
                      {pinned.has(message.messageId) && <Pin className="h-3 w-3" aria-label={t('pinned')} />}
                      {canModerate && (
                        <button
                          type="button"
                          disabled={pending !== null || pendingBusy}
                          onClick={() =>
                            void onMutate({
                              action: pinned.has(message.messageId) ? 'unpin' : 'pin',
                              messageId: message.messageId,
                            })
                          }
                          aria-label={pinned.has(message.messageId) ? t('unpin') : t('pin')}
                          className="rounded-full p-0.5 hover:text-foreground disabled:opacity-40"
                        >
                          {pinned.has(message.messageId) ? <PinOff className="h-3 w-3" /> : <Pin className="h-3 w-3" />}
                        </button>
                      )}
                    </>
                  }
                />
              )
            })}
            {sending && !q && <MessageBubble text={sending.text} ts={sending.ts} self sending />}
          </ChatTimeline>
          <ChatComposer
            value={input}
            onChange={onInput}
            onSend={onSend}
            disabled={!connected || !canWrite}
            busy={!!pending || pendingBusy}
            placeholder={t(connected ? (canWrite ? 'placeholder' : 'adminsOnly') : 'connecting')}
          />
        </div>
        {canAdmin && roomState && (
          <RoomAdminPanel
            key={room}
            id={adminPanelId}
            open={adminOpen}
            roomState={roomState}
            disabled={!connected || pending !== null || pendingBusy}
            onClose={closeAdmin}
            onMutate={onMutate}
          />
        )}
      </div>
    </div>
  )
}

export default memo(ChatRoomView)
