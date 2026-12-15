import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import { useFocusTrap } from '@/hooks/useFocusTrap'
import { ActionButton } from '@/components/ui/ios/ActionButton'
import { isMessengerReference } from '@/features/messenger/domain'
import { messengerClient } from '@/features/messenger/client'

interface NewChatModalProps {
  ownKey?: string
  onClose: () => void
  onOpen: (type: 'room' | 'messages', key: string, domain?: string) => void
}

type Choice = { roomKey: string; peerKey: string; domain?: string }

export function NewChatModal({ ownKey, onClose, onOpen }: NewChatModalProps): React.JSX.Element {
  const { t } = useTranslation('common')
  const [reference, setReference] = useState('')
  const [choice, setChoice] = useState<Choice | null>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const request = useRef<symbol | null>(null)
  const ref = useRef<HTMLFormElement>(null)
  useFocusTrap(ref, true)
  useEffect(
    () => () => {
      request.current = null
    },
    []
  )

  const openMessage = (key: string, domain?: string) => {
    if (key === ownKey) setError(t('dmSearch.self'))
    else onOpen('messages', key, domain)
  }
  const submit = async () => {
    if (request.current || choice) return
    const value = reference.trim()
    if (!isMessengerReference(value)) {
      setError(t('newChat.invalidReference'))
      return
    }
    const token = Symbol()
    request.current = token
    setError('')
    setPending(true)
    try {
      const { roomKey, peerKey, domain } = await messengerClient.resolveChat(value)
      if (request.current !== token) return
      if (roomKey && peerKey) setChoice({ roomKey, peerKey, domain })
      else if (roomKey) onOpen('room', roomKey, domain)
      else if (peerKey) openMessage(peerKey, domain)
      else setError(t('newChat.missing'))
    } catch (cause) {
      if (request.current !== token) return
      const invalid = cause && typeof cause === 'object' && 'code' in cause && cause.code === 'INVALID_RECIPIENT'
      setError(t(invalid ? 'newChat.invalid' : 'newChat.failed'))
    } finally {
      if (request.current === token) {
        request.current = null
        setPending(false)
      }
    }
  }
  const close = () => {
    request.current = null
    onClose()
  }
  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-scrim/60 p-4"
      onClick={close}
      onKeyDown={(e) => {
        if (e.key === 'Escape') close()
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-chat-title"
    >
      <form
        ref={ref}
        className="relative w-full max-w-md rounded-panel border border-border-subtle bg-elevation-1 p-5 shadow-panel"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <h3 id="new-chat-title" className="mb-4 pr-8 text-[17px] font-semibold text-heading">
          {t('newChat.title')}
        </h3>
        <label
          htmlFor="new-chat-reference"
          className="mb-2 block text-xs font-medium uppercase tracking-wider text-muted-foreground"
        >
          {t('newChat.label')}
        </label>
        <input
          id="new-chat-reference"
          value={reference}
          onChange={(e) => {
            request.current = null
            setPending(false)
            setChoice(null)
            setError('')
            setReference(e.target.value)
          }}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          placeholder={t('newChat.placeholder')}
          className="w-full rounded-card bg-surface px-3 py-2.5 text-sm text-foreground placeholder:text-muted-foreground/50 focus:outline-none focus:ring-2 focus:ring-ring"
        />
        {choice && (
          <p className="mt-3 text-sm text-muted-foreground" role="status">
            {t(choice.domain ? 'newChat.both' : 'newChat.keyChoice')}
          </p>
        )}
        {error && (
          <p className="mt-3 text-sm text-destructive" role="alert">
            {error}
          </p>
        )}
        <div className="mt-4 flex gap-3">
          {choice ? (
            <>
              <ActionButton
                variant="tinted"
                className="flex-1"
                onClick={() => onOpen('room', choice.roomKey, choice.domain)}
              >
                {t('newChat.room')}
              </ActionButton>
              <ActionButton
                variant="filled"
                className="flex-1"
                onClick={() => openMessage(choice.peerKey, choice.domain)}
              >
                {t('newChat.message')}
              </ActionButton>
            </>
          ) : (
            <>
              <ActionButton variant="gray" onClick={close} className="flex-1">
                {t('buttons.cancel')}
              </ActionButton>
              <ActionButton type="submit" variant="filled" disabled={pending || !reference.trim()} className="flex-1">
                {t(pending ? 'newChat.loading' : 'newChat.submit')}
              </ActionButton>
            </>
          )}
        </div>
        <button
          type="button"
          onClick={close}
          aria-label={t('buttons.close')}
          className="absolute right-3 top-3 flex h-7 w-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-surface hover:text-foreground"
        >
          <X className="h-4 w-4" />
        </button>
      </form>
    </div>,
    document.body
  )
}
