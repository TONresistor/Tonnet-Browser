import { memo, useEffect, useRef, useState } from 'react'
import { ArrowLeft, Check, CircleAlert, Clock3, Copy } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/utils'
import { IdentityBadge } from './IdentityBadge'
import { SendIcon } from './SendIcon'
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

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight })
  }, [conversation.peerKey, lastKey])

  const [copyState, setCopyState] = useState<'copied' | 'copyFailed' | null>(null)
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(
    () => () => {
      if (copyTimer.current) clearTimeout(copyTimer.current)
    },
    []
  )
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
      <div ref={listRef} className="flex-1 space-y-2 overflow-y-auto px-4 py-4">
        {conversation.messages.length === 0 && (
          <div className="mt-10 text-center text-sm text-muted-foreground">End-to-end encrypted. No message yet.</div>
        )}
        {conversation.messages.map((m) => (
          <div key={m.localId ?? m.id} className={cn('flex flex-col', m.self ? 'items-end' : 'items-start')}>
            <div
              className={cn(
                'max-w-[75%] rounded-2xl px-3 py-2 text-sm',
                m.self
                  ? 'bg-primary text-primary-foreground'
                  : 'border border-border-subtle bg-elevation-2 text-foreground'
              )}
            >
              <div className="whitespace-pre-wrap break-words">{m.text}</div>
            </div>
            <div className="mt-0.5 flex items-center gap-1 text-[10px] text-muted-foreground">
              {new Date(m.ts).toLocaleTimeString()}
              {m.self &&
                (m.status === 'sending' ? (
                  <Clock3 className="size-3" role="img" aria-label={t('dm.sending')} />
                ) : m.status === 'failed' ? (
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
                ) : (
                  <Check className="size-3.5 text-primary" role="img" aria-label={t('dm.sent')} />
                ))}
            </div>
          </div>
        ))}
      </div>

      <div className="m-3 mt-0 flex items-center gap-2 rounded-full border border-border-subtle bg-elevation-1 px-3 py-1.5 shadow-panel">
        <input
          value={input}
          onChange={(e) => onInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              onSend()
            }
          }}
          disabled={!connected}
          className="min-w-0 flex-1 bg-transparent px-1.5 py-1 text-sm text-foreground outline-none placeholder:text-muted-foreground/50 disabled:opacity-50"
          placeholder={connected ? 'Message…' : 'Join a room to send…'}
          aria-label="message"
        />
        <button
          type="button"
          onClick={onSend}
          disabled={!connected || !input.trim()}
          aria-label="Send"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary text-identity-foreground transition-opacity hover:bg-primary/90 disabled:opacity-40"
        >
          <SendIcon className="h-[18px] w-[18px]" />
        </button>
      </div>
    </div>
  )
}
export default memo(DmView)
