import { useRef, useState } from 'react'
import { X } from 'lucide-react'
import { useFocusTrap } from '@/hooks/useFocusTrap'
import { ActionButton } from '@/components/ui/ios/ActionButton'
import { dnsClient } from '@/features/dns/client'
import { messengerIdentityKey, msgIdentityKey } from '@/features/messenger/domain'
import { isTonDomain } from '@shared/utils/ton'

interface NewMessageModalProps {
  isOpen: boolean
  ownKey?: string
  onClose: () => void
  onOpen: (peerKey: string, domain?: string) => void
}

interface Recipient {
  key: string
  domain?: string
}

export function NewMessageModal({ isOpen, ownKey, onClose, onOpen }: NewMessageModalProps): React.JSX.Element | null {
  const [value, setValue] = useState('')
  const [recipient, setRecipient] = useState<Recipient | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const requestId = useRef(0)
  const ref = useRef<HTMLDivElement>(null)
  useFocusTrap(ref, isOpen)

  const close = (): void => {
    requestId.current++
    setValue('')
    setRecipient(null)
    setError(null)
    setBusy(false)
    onClose()
  }

  // The core refuses a DM to its own identity, so stop here instead of opening a conversation that cannot send.
  const accept = (found: Recipient): void => {
    if (found.key === ownKey) setError('This is your own Messenger ID.')
    else setRecipient(found)
  }

  // Same references as the core's dm.send recipient: a canonical identity key, or a name resolved through msg_id.
  const lookup = async (): Promise<void> => {
    const current = ++requestId.current
    setError(null)
    const key = messengerIdentityKey(value)
    if (key) {
      accept({ key })
      return
    }
    const domain = value.trim().toLowerCase()
    if (!isTonDomain(domain)) {
      setError('Enter a Messenger ID (43 characters) or a .ton name.')
      return
    }
    setBusy(true)
    try {
      const resolved = msgIdentityKey(await dnsClient.resolve(domain))
      if (current !== requestId.current) return
      if (resolved) accept({ key: resolved, domain })
      else setError(`${domain} has no Messenger ID record`)
    } catch (cause) {
      if (current === requestId.current) setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      if (current === requestId.current) setBusy(false)
    }
  }

  const submit = (): void => {
    if (busy || !value.trim()) return
    if (!recipient) {
      void lookup()
      return
    }
    onOpen(recipient.key, recipient.domain)
    close()
  }

  if (!isOpen) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-scrim/60"
      onClick={close}
      onKeyDown={(e) => {
        if (e.key === 'Escape') close()
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-message-title"
    >
      <div
        ref={ref}
        className="relative w-full max-w-md overflow-hidden rounded-panel border border-border-subtle bg-elevation-1 p-5 shadow-panel"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={close}
          aria-label="Cancel"
          className="absolute right-3 top-3 flex h-7 w-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-surface hover:text-foreground"
        >
          <X className="h-4 w-4" />
        </button>

        <h3 id="new-message-title" className="mb-4 pr-8 text-[17px] font-semibold text-heading">
          New message
        </h3>

        <label
          htmlFor="new-message-recipient"
          className="mb-2 block text-xs font-medium uppercase tracking-wider text-muted-foreground"
        >
          Messenger ID or .ton name
        </label>
        <input
          id="new-message-recipient"
          aria-label="Messenger ID or .ton name"
          value={value}
          onChange={(e) => {
            requestId.current++
            setValue(e.target.value.slice(0, 253))
            setRecipient(null)
            setError(null)
            setBusy(false)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submit()
          }}
          placeholder="43-character Messenger ID or alice.ton"
          autoCapitalize="none"
          spellCheck={false}
          className="mb-3 w-full rounded-card bg-surface px-3 py-2.5 text-sm text-foreground placeholder:text-muted-foreground/50 focus:outline-none focus:ring-2 focus:ring-ring"
          autoFocus
        />

        {recipient && (
          <p className="mb-3 text-[13px] text-muted-foreground">
            {recipient.domain && <span className="text-foreground">{recipient.domain} · </span>}
            <span className="font-mono text-foreground" title={recipient.key}>
              #{recipient.key.slice(0, 10)}
            </span>
          </p>
        )}
        {error && (
          <p role="alert" className="mb-3 break-words text-xs text-destructive">
            {error}
          </p>
        )}

        <div className="flex gap-3">
          <ActionButton variant="gray" onClick={close} className="flex-1">
            Cancel
          </ActionButton>
          <ActionButton variant="filled" onClick={submit} disabled={busy || !value.trim()} className="flex-1">
            {recipient ? 'Message' : busy ? 'Looking up…' : 'Continue'}
          </ActionButton>
        </div>
      </div>
    </div>
  )
}
