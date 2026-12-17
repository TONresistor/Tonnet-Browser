import { memo, useCallback, useEffect, useId, useRef, useState } from 'react'
import { ArrowLeft, ChevronRight, LoaderCircle, RotateCcw } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { createLogger } from '@/logger'
import { useFocusTrap } from '@/hooks/useFocusTrap'
import { cn } from '@/lib/utils'
import type { OwnChatIdentity } from '@shared/types'
import type { ChatDomainLink } from '@shared/ipc-contract/chat'
import { avatarColor, initial } from './chat/util'
import { IdentityBadge } from './chat/IdentityBadge'
import { messengerClient } from '../client'
import { CopyField, DomainLink, NameForm } from './DomainLink'

const log = createLogger('messenger-settings')

interface MessengerSectionProps {
  visit: number
  onIdentityChange?: (id: OwnChatIdentity | null) => void
}

type Page = 'home' | 'name' | ChatDomainLink
type Confirmation = 'reset' | 'unlink'

function TonMark({ large = false }: { large?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'grid shrink-0 place-items-center rounded-full bg-tonsite text-identity-foreground',
        large ? 'size-20' : 'size-[34px]'
      )}
    >
      <svg
        className={large ? 'size-11' : 'size-[18px]'}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M4.35 4h15.3a1.76 1.76 0 0 1 1.52 2.63L12 22 2.83 6.63A1.76 1.76 0 0 1 4.35 4ZM12 4v17" />
      </svg>
    </span>
  )
}

export function ProfileHeader({ onBack, title }: { onBack?: () => void; title?: string }) {
  const { t } = useTranslation('common')
  return (
    <header className="grid h-14 shrink-0 grid-cols-[1fr_auto_1fr] items-center px-3 shadow-[inset_0_-1px_var(--color-border-subtle)]">
      {onBack && (
        <button
          type="button"
          className="col-start-1 row-start-1 flex h-9 items-center gap-1 justify-self-start rounded-sm text-sm text-foreground-secondary hover:text-foreground focus-visible:outline-ring"
          onClick={onBack}
        >
          <ArrowLeft className="size-[18px]" aria-hidden="true" />
          {t('messengerProfile.back')}
        </button>
      )}
      <h2 className="col-start-2 row-start-1 text-[17px] font-semibold leading-6 tracking-[-0.35px] text-heading">
        {title ?? t('newChat.profile')}
      </h2>
    </header>
  )
}

export function ConfirmationSheet({
  heading,
  description,
  confirmLabel,
  failedLabel,
  onCancel,
  onConfirm,
  disabled = false,
}: {
  heading: string
  description: string
  confirmLabel: string
  failedLabel: string
  onCancel: () => void
  onConfirm: () => Promise<void>
  disabled?: boolean
}) {
  const { t } = useTranslation('common')
  const title = useId()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const previous = document.activeElement
    return () => {
      if (previous instanceof HTMLElement) previous.focus({ preventScroll: true })
    }
  }, [])
  useFocusTrap(panel, true)
  const confirm = async () => {
    if (busy || disabled) return
    setBusy(true)
    setFailed(false)
    try {
      await onConfirm()
      if (panel.current) onCancel()
    } catch {
      setFailed(true)
      setBusy(false)
    }
  }
  return (
    <div
      className="absolute inset-0 z-30 flex items-end bg-scrim/65"
      onClick={(e) => {
        if (!busy && e.target === e.currentTarget) onCancel()
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation()
          if (!busy) onCancel()
        }
      }}
    >
      <div
        ref={panel}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={title}
        aria-describedby={title + '-desc'}
        className="max-h-full w-full overflow-y-auto rounded-t-container border border-border-medium bg-card px-4 pb-2.5 pt-[22px] shadow-panel"
      >
        <h3 id={title} className="text-lg font-semibold leading-tight tracking-tight">
          {heading}
        </h3>
        <p
          id={title + '-desc'}
          className="mb-[18px] mt-2 break-words text-[13px] leading-[1.5] text-foreground-secondary"
        >
          {description}
        </p>
        {failed && (
          <p role="alert" className="mb-3 text-[13px] text-destructive">
            {failedLabel}
          </p>
        )}
        <div className="flex flex-col-reverse gap-1">
          <button
            type="button"
            className="min-h-[42px] rounded-full text-sm font-medium"
            disabled={busy}
            onClick={onCancel}
          >
            {t('buttons.cancel')}
          </button>
          <button
            type="button"
            className="messenger-profile-action bg-destructive text-destructive-foreground"
            disabled={busy || disabled}
            onClick={() => void confirm()}
          >
            {busy && <LoaderCircle className="size-4 animate-spin" />}
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}

export function useProfileNotice() {
  const [notice, setNotice] = useState('')
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const notify = useCallback((message: string) => {
    setNotice(message)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => setNotice(''), 2000)
  }, [])
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    []
  )
  return {
    notify,
    toast: notice && (
      <div
        className="absolute bottom-[76px] left-1/2 z-10 w-max max-h-[calc(100%-155px)] max-w-[95%] overflow-auto -translate-x-1/2 break-all rounded-group border border-border-medium bg-background-secondary px-3.5 py-2 text-center text-[13px] shadow-panel"
        role="status"
      >
        {notice}
      </div>
    ),
  }
}

interface ProfileProps {
  identity: OwnChatIdentity
  onIdentityChange: (identity: OwnChatIdentity) => void
}

function Profile({ identity, onIdentityChange }: ProfileProps) {
  const { t } = useTranslation('common', { keyPrefix: 'messengerProfile' })
  const [page, setPage] = useState<Page>('home')
  const [name, setName] = useState('')
  const [dialog, setDialog] = useState<Confirmation | null>(null)
  const { notify, toast } = useProfileNotice()
  const linkButton = useRef<HTMLButtonElement>(null)
  const returning = useRef(false)
  const home = page === 'home'
  const linked = Boolean(home && identity.domain)
  const title = home
    ? identity.domain || identity.name || '#' + identity.identityKey.slice(0, 10)
    : page === 'name'
      ? t('link')
      : page.domain
  useEffect(() => {
    if (home && returning.current) {
      linkButton.current?.focus({ preventScroll: true })
      returning.current = false
    }
  }, [home])
  const back = () => {
    notify('')
    returning.current = page === 'name'
    setPage(page === 'name' ? 'home' : 'name')
  }
  return (
    <div
      className="messenger-profile flex min-h-0 flex-1 flex-col"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !home && !event.nativeEvent.isComposing) {
          event.stopPropagation()
          back()
        }
      }}
    >
      <ProfileHeader onBack={home ? undefined : back} />
      <div className="grid h-[148px] shrink-0 grid-cols-[minmax(0,1fr)] grid-rows-[16px_80px_10px_24px_18px] place-items-center px-3">
        <div className="row-start-2 size-20">
          {home ? (
            <span
              className="grid size-20 place-items-center rounded-full text-[31px] font-semibold leading-none text-identity-foreground"
              aria-hidden="true"
              style={{ backgroundColor: avatarColor(identity.identityKey) }}
            >
              {initial(title)}
            </span>
          ) : (
            <TonMark large />
          )}
        </div>
        <h3
          className={cn(
            'relative row-start-4 min-w-0 max-w-full text-center text-[19px] font-semibold leading-6 tracking-[-0.45px] text-heading',
            (linked || typeof page === 'object') && 'max-w-[calc(100%-48px)]'
          )}
        >
          {title.length > 16 ? (
            <button
              type="button"
              className="block max-w-full cursor-help truncate hover:underline"
              dir="auto"
              title={title}
              onClick={() => notify(title)}
            >
              {title}
            </button>
          ) : (
            <span dir="auto">{title}</span>
          )}
          {linked && (
            <span className="absolute left-full top-1/2 ml-[5px] -translate-y-1/2 [&_svg]:size-[17px] [&_svg]:text-tonsite">
              <IdentityBadge identity={{ tier: 'domain' }} />
            </span>
          )}
        </h3>
      </div>
      {home ? (
        <>
          <div className="messenger-profile-scroll">
            <CopyField kind="publicKey" value={identity.identityKey} notify={notify} />
            <button
              ref={linkButton}
              aria-label={t(linked ? 'linkedDomain' : 'link')}
              type="button"
              onClick={() => {
                if (linked) setDialog('unlink')
                else {
                  notify('')
                  setPage('name')
                }
              }}
              className="messenger-profile-picker mt-1.5 flex min-h-[60px] w-full items-center gap-[11px] rounded-[13px] border border-border-subtle bg-elevation-2 px-3 py-[11px] text-left hover:bg-surface-hover"
            >
              <TonMark />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold leading-5">{t(linked ? 'linkedDomain' : 'link')}</span>
                <span className="mt-0.5 block text-xs leading-[17px] text-foreground-secondary">
                  {t(linked ? 'unlinkHint' : 'linkHint')}
                </span>
              </span>
              <ChevronRight className="size-[17px] shrink-0 text-muted-foreground" aria-hidden="true" />
            </button>
          </div>
          <button
            type="button"
            className="mx-auto mb-3 mt-1.5 flex min-h-10 shrink-0 items-center gap-[7px] rounded-full px-2 text-[13px] font-medium text-muted-foreground hover:text-destructive"
            onClick={() => setDialog('reset')}
          >
            <RotateCcw className="size-[15px]" aria-hidden="true" />
            {t('reset')}
          </button>
        </>
      ) : page === 'name' ? (
        <NameForm
          identity={identity}
          name={name}
          setName={setName}
          onPrepared={setPage}
          onIdentityChange={onIdentityChange}
        />
      ) : (
        <DomainLink link={page} onIdentityChange={onIdentityChange} notify={notify} />
      )}
      {toast}
      {dialog && (
        <ConfirmationSheet
          heading={t(dialog === 'reset' ? 'resetTitle' : 'removeTitle')}
          description={dialog === 'reset' ? t('resetDescription') : t('removeDescription', { name: identity.domain })}
          confirmLabel={t(dialog === 'reset' ? 'reset' : 'remove')}
          failedLabel={t(dialog === 'reset' ? 'resetFailed' : 'removeFailed')}
          onCancel={() => setDialog(null)}
          onConfirm={async () =>
            onIdentityChange(
              await (dialog === 'reset' ? messengerClient.resetIdentity() : messengerClient.clearDomain())
            )
          }
        />
      )}
    </div>
  )
}

export const MessengerSection = memo(function MessengerSection({ visit, onIdentityChange }: MessengerSectionProps) {
  const { t } = useTranslation('common')
  const [identity, setIdentity] = useState<OwnChatIdentity | null>(null)
  const [loading, setLoading] = useState(true)
  const applyIdentity = useCallback(
    (value: OwnChatIdentity) => {
      setIdentity(value)
      onIdentityChange?.(value)
    },
    [onIdentityChange]
  )

  useEffect(() => {
    let current = true
    const off = messengerClient.onIdentityChanged((value) => {
      current = false
      setLoading(false)
      applyIdentity(value)
    })
    void messengerClient
      .getIdentity()
      .then((id) => {
        if (current) applyIdentity(id)
      })
      .catch((error) => log.error('Failed to load messenger identity:', error))
      .finally(() => current && setLoading(false))
    return () => {
      current = false
      off()
    }
  }, [applyIdentity])

  if (identity)
    return (
      <Profile
        key={identity.identityKey + ':' + (identity.domain ?? '') + ':' + visit}
        identity={identity}
        onIdentityChange={applyIdentity}
      />
    )
  return (
    <>
      <ProfileHeader />
      <div className="flex flex-1 justify-center px-3 py-12 text-sm text-muted-foreground">
        {loading ? (
          <LoaderCircle className="size-6 animate-spin" />
        ) : (
          <p role="alert">{t('messengerProfile.unavailable')}</p>
        )}
      </div>
    </>
  )
})
