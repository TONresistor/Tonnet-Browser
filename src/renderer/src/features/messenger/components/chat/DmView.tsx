import { memo, useEffect, useCallback, useRef, useState } from 'react'
import { ArrowLeft, Check, CircleAlert, Copy } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/utils'
import { IdentityBadge } from './IdentityBadge'
import { ChatComposer } from './ChatComposer'
import { ChatTimeline, MessageBubble } from './ChatTimeline'
import { useDmConversations } from './useDmConversations'
import { avatarColor, initial } from './util'
import type { DmConversation, DmMessage } from './useDmConversations'

interface DmViewProps {
  conversation: DmConversation
  connected: boolean
  input: string
  onInput: (v: string) => void
  onSend: () => void
  onRetry: (message: DmMessage) => void
  onProfile: () => void
  onBack: () => void
}

function DmView({
  conversation,
  connected,
  input,
  onInput,
  onSend,
  onRetry,
  onProfile,
  onBack,
}: DmViewProps): React.JSX.Element {
  const { t } = useTranslation('common')
  const listRef = useRef<HTMLDivElement>(null)
  const last = conversation.messages.at(-1)
  const lastKey = last?.localId ?? last?.id

  const markRead = useDmConversations((s) => s.markRead)
  const onRead = useCallback(() => markRead(conversation.peerKey), [conversation.peerKey, markRead])
  const [copyState, setCopyState] = useState<'copied' | 'copyFailed' | null>(null)
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(
    () => () => {
      if (copyTimer.current) clearTimeout(copyTimer.current)
    },
    []
  )
  const unread = conversation.unread ?? 0
  let remaining = unread
  let firstUnread = -1
  for (let i = conversation.messages.length - 1; i >= 0 && remaining > 0; i--) {
    if (!conversation.messages[i].self) {
      firstUnread = i
      remaining--
    }
  }
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(conversation.peerKey)
      setCopyState('copied')
    } catch {
      setCopyState('copyFailed')
    }
    if (copyTimer.current) clearTimeout(copyTimer.current)
    copyTimer.current = setTimeout(() => setCopyState(null), 1700)
  }
  return (
    <div className="relative flex min-w-0 flex-1 flex-col">
      <div className="m-3 mb-0 flex items-center gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-2.5 rounded-full border border-border-subtle bg-elevation-1 px-3 py-1.5 shadow-panel">
          <button
            type="button"
            onClick={onBack}
            aria-label={t('chatUI.back')}
            title={t('chatUI.back')}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-surface hover:text-foreground"
          >
            <ArrowLeft className="h-[18px] w-[18px]" />
          </button>
          <button
            type="button"
            onClick={onProfile}
            aria-label={t('chatUI.openContact')}
            className="flex min-w-0 flex-1 items-center gap-2.5 text-left hover:[&_strong]:underline"
          >
            <span
              className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-[14px] font-semibold text-identity-foreground"
              style={{ backgroundColor: avatarColor(conversation.peerKey) }}
            >
              {initial(conversation.name)}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1">
                <strong
                  className={cn(
                    'min-w-0 truncate text-[15px] font-semibold leading-tight text-heading',
                    conversation.domain ? 'lowercase' : 'font-mono'
                  )}
                >
                  {conversation.name}
                </strong>
                <IdentityBadge identity={{ tier: conversation.domain ? 'domain' : 'identity' }} />
              </div>
              <div
                className="truncate font-mono text-[12px] leading-tight text-muted-foreground"
                title={conversation.peerKey}
              >
                {conversation.peerKey.slice(0, 10)}…{conversation.peerKey.slice(-7)}
              </div>
            </div>
          </button>
          <button
            type="button"
            aria-label={t('messengerProfile.copyKey')}
            title={t('messengerProfile.copyKey')}
            onClick={() => void copy()}
            className="grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-surface hover:text-foreground"
          >
            {copyState === 'copied' ? <Check className="size-[18px] text-success" /> : <Copy className="size-[18px]" />}
          </button>
        </div>
      </div>
      {copyState && (
        <span role="status" className={cn(copyState === 'copied' ? 'sr-only' : 'mx-auto text-xs text-destructive')}>
          {t('messengerProfile.' + copyState)}
        </span>
      )}
      <ChatTimeline
        listRef={listRef}
        conversation={conversation.peerKey}
        lastId={lastKey}
        own={last?.self}
        unread={unread}
        onRead={onRead}
      >
        {conversation.messages.length === 0 && (
          <div className="mt-10 text-center text-sm text-muted-foreground">{t('chatUI.emptyDm')}</div>
        )}
        {conversation.messages.map((m, i) => (
          <MessageBubble
            key={m.localId ?? m.id}
            text={m.text}
            ts={m.ts}
            self={m.self}
            sending={m.status === 'sending'}
            unconfirmed={!!m.status}
            firstUnread={i === firstUnread}
            actions={
              m.status === 'failed' ? (
                <button
                  type="button"
                  className="flex items-center gap-1 rounded text-xs font-medium text-destructive hover:underline"
                  disabled={!connected}
                  onClick={() => onRetry(m)}
                >
                  <CircleAlert className="size-3" aria-hidden="true" />
                  {t('buttons.retry')}
                </button>
              ) : m.status === 'uncertain' ? (
                <span role="status" className="text-xs">
                  {t('dm.uncertain')}
                </span>
              ) : null
            }
          />
        ))}
      </ChatTimeline>
      <ChatComposer
        value={input}
        onChange={onInput}
        onSend={onSend}
        disabled={!connected}
        placeholder={t(connected ? 'chatUI.placeholder' : 'chatUI.join')}
      />
    </div>
  )
}
export default memo(DmView)
