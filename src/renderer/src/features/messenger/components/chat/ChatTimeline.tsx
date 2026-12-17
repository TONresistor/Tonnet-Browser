import { useCallback, useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react'
import { ArrowDown, Check, Clock3 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/utils'

interface TimelineProps {
  listRef: RefObject<HTMLDivElement | null>
  conversation: string
  lastId?: string
  own?: boolean
  unread: number
  onRead: () => void
  filtered?: boolean
  children: ReactNode
}

export function ChatTimeline({
  listRef,
  conversation,
  lastId,
  own,
  unread,
  onRead,
  filtered,
  children,
}: TimelineProps) {
  const { t } = useTranslation('common', { keyPrefix: 'chatUI' })
  const previous = useRef<{
    conversation: string
    lastId?: string
    first?: HTMLElement | null
    top: number
    filtered?: boolean
  } | null>(null)
  const following = useRef(true)
  const sync = useCallback(() => {
    const el = listRef.current
    if (!el || !el.clientHeight || filtered) return
    following.current = el.scrollHeight - el.clientHeight - el.scrollTop < 24
    if (following.current && unread && document.visibilityState !== 'hidden' && document.hasFocus()) onRead()
  }, [listRef, onRead, unread, filtered])

  const bottom = () => {
    const el = listRef.current
    if (!el) return
    el.scrollTop = el.scrollHeight
    following.current = true
    sync()
  }

  useLayoutEffect(() => {
    const el = listRef.current
    if (!el) return
    const old = previous.current
    const first = el.querySelector<HTMLElement>('[data-event]')
    if (!filtered) {
      if (!old || old.conversation !== conversation || old.filtered || !old.lastId) {
        const divider = el.querySelector<HTMLElement>('[data-unread]')
        el.scrollTop = divider ? Math.max(0, divider.offsetTop - 12) : el.scrollHeight
      } else if (old.first && el.contains(old.first) && old.first !== first) {
        el.scrollTop += old.first.offsetTop - old.top
      } else if (lastId !== old.lastId && (own || following.current)) {
        el.scrollTop = el.scrollHeight
      }
    }
    previous.current = { conversation, lastId, first, top: first?.offsetTop ?? 0, filtered }
    sync()
  })

  useLayoutEffect(() => {
    const el = listRef.current
    if (!el) return
    window.addEventListener('focus', sync)
    document.addEventListener('visibilitychange', sync)
    const observer =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(() => {
            if (following.current && !filtered) el.scrollTop = el.scrollHeight
            sync()
          })
    observer?.observe(el)
    return () => {
      window.removeEventListener('focus', sync)
      document.removeEventListener('visibilitychange', sync)
      observer?.disconnect()
    }
  }, [listRef, sync, filtered])
  return (
    <div className="messenger-timeline relative flex min-h-0 flex-1 flex-col">
      <div
        ref={listRef}
        onScroll={sync}
        className="relative min-h-0 flex-1 space-y-2 overflow-y-auto px-4 py-4 [overflow-anchor:none]"
      >
        {children}
      </div>
      {!filtered && unread > 0 && (
        <button
          type="button"
          onClick={bottom}
          className="absolute bottom-3.5 left-1/2 flex min-h-9 -translate-x-1/2 items-center gap-[7px] whitespace-nowrap rounded-full border border-border-medium bg-elevation-4 px-[15px] py-2 text-[13px] font-medium shadow-panel"
        >
          <ArrowDown className="size-4 text-tonsite" />
          {t('newMessages', { count: unread })}
        </button>
      )}
    </div>
  )
}

function UnreadDivider() {
  const { t } = useTranslation('common')
  return (
    <div
      data-unread
      className="flex items-center gap-3 py-1.5 text-xs text-tonsite before:h-px before:flex-1 before:bg-tonsite/30 after:h-px after:flex-1 after:bg-tonsite/30"
    >
      {t('chatUI.unreadDivider')}
    </div>
  )
}

export function MessageBubble({
  text,
  self,
  ts,
  author,
  actions,
  sending,
  unconfirmed,
  firstUnread,
  messageId,
}: {
  text: string
  self: boolean
  ts: number
  author?: ReactNode
  actions?: ReactNode
  sending?: boolean
  unconfirmed?: boolean
  firstUnread?: boolean
  messageId?: string
}) {
  const { t } = useTranslation('common')
  return (
    <div data-event="" data-message-id={messageId}>
      {firstUnread && <UnreadDivider />}
      <div className={cn('flex flex-col', self ? 'items-end' : 'items-start')}>
        <div
          className={cn(
            'max-w-[75%] rounded-2xl px-3 py-2 text-sm leading-5',
            self ? 'bg-primary text-primary-foreground' : 'border border-border-subtle bg-elevation-2 text-foreground'
          )}
        >
          {author}
          <div className="whitespace-pre-wrap break-words">{text}</div>
        </div>
        <div className="mt-0.5 flex items-center gap-1 text-[10px] leading-[14px] text-muted-foreground">
          <span>{new Date(ts).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}</span>
          {self &&
            (sending ? (
              <Clock3 className="size-3" role="img" aria-label={t('dm.sending')} />
            ) : !unconfirmed ? (
              <Check
                className="size-3.5 text-tonsite"
                role="img"
                aria-label={t(messageId ? 'chatUI.confirmed' : 'dm.sent')}
              />
            ) : null)}
          {actions}
        </div>
      </div>
    </div>
  )
}
