import { Fragment, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, CircleAlert, CircleX, Copy, KeyRound, ListPlus, LoaderCircle, Wallet } from 'lucide-react'
import type { OwnChatIdentity } from '@shared/types'
import type { ChatDomainLink } from '@shared/ipc-contract/chat'
import { cn } from '@/lib/utils'
import { messengerClient } from '../client'
import { isMessengerDomain } from '../domain'

type Notify = (message: string) => void
type IdentityChange = (identity: OwnChatIdentity) => void

function QrIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M4.33006 2.04384C3.32712 2.22635 2.48539 2.93507 2.16415 3.86742C2.01031 4.3139 2.01654 4.21335 2.00436 6.44579C1.99245 8.625 1.99762 8.74918 2.11591 9.13732C2.33592 9.8593 2.95254 10.5925 3.62589 10.9329C3.88713 11.0649 4.03375 11.1143 4.36111 11.1804C4.60544 11.2298 4.7775 11.2339 6.60637 11.2339C7.82463 11.2339 8.65144 11.2227 8.75437 11.205C9.14579 11.1374 9.35697 11.0685 9.66778 10.9072C10.3908 10.5318 10.9079 9.86738 11.1111 9.05233L11.1783 8.78317V6.64412C11.1783 4.51565 11.1779 4.50381 11.1145 4.25356C10.9499 3.60481 10.5218 2.97208 9.96631 2.55684C9.59729 2.28098 9.31432 2.15377 8.84646 2.05333C8.60169 2.00077 8.4747 1.99786 6.56852 2.00077C4.96369 2.00324 4.50471 2.01205 4.33006 2.04384ZM15.1413 2.03896C14.4061 2.17377 13.7945 2.55251 13.3567 3.14399C13.0833 3.51347 12.9473 3.82064 12.8562 4.27438C12.8033 4.53764 12.8001 4.6702 12.8002 6.58343C12.8002 8.65282 12.8023 8.70234 12.907 9.10899C12.9994 9.46796 13.3456 10.0474 13.6495 10.352C14.1223 10.8258 14.6059 11.0868 15.2086 11.1934C15.5475 11.2533 19.2806 11.2516 19.6194 11.1914C20.8473 10.9733 21.7535 10.0533 21.9521 8.82329C22.0165 8.42429 22.0157 4.82107 21.9511 4.45012C21.8211 3.70338 21.4026 3.03367 20.7701 2.55985C20.4037 2.2854 20.0505 2.13042 19.5838 2.03925C19.3184 1.9874 15.4237 1.98715 15.1413 2.03896ZM4.3896 3.76511C4.09403 3.88722 3.88482 4.09926 3.75138 4.41196L3.67536 4.59005L3.66718 6.46863C3.66205 7.64256 3.66961 8.40494 3.68732 8.50113C3.75552 8.87168 4.04162 9.24654 4.39595 9.42962L4.59785 9.53397H6.60355H8.60925L8.77773 9.47022C8.99929 9.38639 9.27512 9.13137 9.39652 8.89814L9.48587 8.72651V6.65828V4.59005L9.38715 4.407C9.2429 4.13952 9.0333 3.92584 8.79377 3.80209L8.59159 3.6976L6.57066 3.69828L4.54976 3.69893L4.3896 3.76511ZM15.2259 3.75044C14.9208 3.87105 14.7091 4.07147 14.5664 4.37459L14.4784 4.56172V6.57329V8.58485L14.572 8.77714C14.6998 9.03963 14.9497 9.30199 15.1957 9.4318L15.3913 9.53507L17.4311 9.52742L19.4709 9.5198L19.6543 9.43141C19.8878 9.31884 20.0889 9.11687 20.2009 8.88233L20.2889 8.69818L20.2965 6.67658L20.3041 4.65496L20.203 4.44378C20.0703 4.16666 19.8144 3.90105 19.5666 3.78333L19.3863 3.69766L17.3696 3.69896C15.5081 3.70015 15.343 3.70412 15.2259 3.75044ZM4.34021 12.8083C4.03993 12.8633 3.84967 12.9268 3.57596 13.0631C2.89777 13.401 2.39738 13.9627 2.1558 14.6572C1.99934 15.1071 1.99307 15.2237 2.00357 17.4952L2.01319 19.5776L2.08576 19.8207C2.20493 20.2199 2.45383 20.677 2.71612 20.9784C3.06311 21.3772 3.59683 21.7401 4.02816 21.8706C4.44556 21.9968 4.50875 22 6.61314 22C8.46782 22 8.64019 21.9959 8.88474 21.9465C9.34941 21.8526 9.66089 21.7163 10.0464 21.4379C10.319 21.2411 10.5194 21.027 10.7192 20.7191C10.9341 20.388 11.0104 20.2133 11.1125 19.8184C11.1734 19.5833 11.1751 19.5305 11.1855 17.5944C11.1926 16.2928 11.1858 15.5214 11.166 15.3501C11.0419 14.2812 10.2503 13.2908 9.22683 12.924C8.79521 12.7693 8.69973 12.7637 6.53831 12.7669C4.99762 12.7693 4.50257 12.7786 4.34021 12.8083ZM14.1712 13.2036C13.4388 13.4056 12.9963 14.0916 13.1077 14.8526C13.1464 15.1169 13.1808 15.2211 13.298 15.4287C13.395 15.6006 13.6508 15.8525 13.8124 15.9354C14.3015 16.186 14.9163 16.1695 15.3856 15.8932C15.6505 15.7373 15.8795 15.4369 15.9785 15.1154C16.044 14.9027 16.0448 14.3655 15.98 14.1574C15.8359 13.6952 15.4453 13.3335 14.9516 13.205C14.7462 13.1515 14.3624 13.1508 14.1712 13.2036ZM19.8158 13.2044C19.5763 13.2702 19.3148 13.4176 19.1574 13.5758C18.9926 13.7413 18.8279 14.037 18.7782 14.2566C18.7338 14.453 18.7415 14.8757 18.7931 15.0692C18.9631 15.7074 19.5148 16.1105 20.2184 16.1105C20.8221 16.1105 21.2852 15.8357 21.5373 15.3278C21.6419 15.1171 21.6851 14.9189 21.6851 14.6503C21.6851 13.9086 21.2917 13.3872 20.5908 13.2003C20.409 13.1518 19.9995 13.154 19.8158 13.2044ZM4.40873 14.5272C4.09383 14.6587 3.85013 14.9149 3.72808 15.2428C3.67894 15.3749 3.67474 15.5103 3.66619 17.2402C3.65598 19.3136 3.65951 19.3667 3.82547 19.6488C3.94865 19.8581 4.21529 20.1164 4.40999 20.2151L4.54976 20.2859L6.57526 20.2935C8.82616 20.302 8.72343 20.3097 9.01418 20.1107C9.18452 19.9941 9.28871 19.8707 9.40461 19.6485L9.48587 19.4926V17.4386V15.3845L9.39161 15.1909C9.26474 14.9302 9.00871 14.6707 8.76258 14.5532L8.5752 14.4637L6.56248 14.466C4.59105 14.4683 4.54685 14.4695 4.40873 14.5272ZM17.0025 15.9494C16.5067 16.0765 16.0998 16.4695 15.9727 16.9443C15.9463 17.0429 15.9276 17.2243 15.9276 17.3819C15.9276 17.8472 16.0457 18.1501 16.343 18.4477C16.618 18.7228 16.9677 18.8589 17.3978 18.8582C17.9854 18.8573 18.4701 18.57 18.7088 18.0813C18.9819 17.5217 18.8901 16.7974 18.4901 16.3582C18.3696 16.2258 18.1342 16.0759 17.9196 15.9948C17.7035 15.9132 17.2346 15.89 17.0025 15.9494ZM14.1682 18.7007C13.8888 18.7777 13.6256 18.9329 13.4437 19.1281C13.2982 19.2842 13.147 19.6301 13.1101 19.8912C13.056 20.2741 13.1177 20.6076 13.3019 20.9285C13.5453 21.3523 14.0186 21.6038 14.5715 21.603C15.2665 21.6021 15.8118 21.2047 15.99 20.5692C16.0465 20.3679 16.0393 19.8482 15.9772 19.6437C15.8427 19.201 15.441 18.8275 14.9579 18.6959C14.7796 18.6473 14.3526 18.65 14.1682 18.7007ZM19.8125 18.7C19.3086 18.8389 18.9195 19.218 18.7938 19.6925C18.7354 19.9129 18.7353 20.3496 18.7935 20.5677C18.8747 20.872 19.0543 21.1378 19.2993 21.3163C19.5774 21.5189 19.8475 21.6028 20.2227 21.6031C20.8026 21.6036 21.2878 21.3224 21.5244 20.8489C21.8159 20.2654 21.7137 19.5159 21.2828 19.0776C21.1141 18.906 20.8683 18.7671 20.612 18.6986C20.4226 18.648 19.9983 18.6487 19.8125 18.7Z"
        fill="currentColor"
      />
    </svg>
  )
}

function TransactionQR({ url }: { url: string }) {
  const { t } = useTranslation('common', { keyPrefix: 'messengerProfile' })
  const [image, setImage] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    void import('qrcode')
      .then(({ default: QRCode }) => QRCode.toDataURL(url, { width: 516, margin: 4, errorCorrectionLevel: 'M' }))
      .then((value) => active && setImage(value))
      .catch(() => active && setFailed(true))
    return () => {
      active = false
    }
  }, [url])

  if (failed)
    return (
      <p role="alert" className="text-center text-[13px] text-foreground-secondary">
        {t('qrFailed')}
      </p>
    )
  return (
    <>
      <div className="messenger-profile-qr">
        {image ? (
          <img src={image} className="size-full" alt={t('scan')} />
        ) : (
          <LoaderCircle className="size-5 animate-spin text-muted-foreground" aria-label={t('loadingQr')} />
        )}
      </div>
      <p className="text-balance text-center text-[13px] leading-[19px] text-foreground-secondary">
        {t('scanInstructions')}
      </p>
    </>
  )
}

function KeyGrid({ value }: { value: string }) {
  return (
    <code dir="ltr" className="messenger-profile-key">
      {[value.slice(0, 22), value.slice(22)].map((line, row) => (
        <Fragment key={row}>
          <span>{line.slice(0, 4)}</span>
          <span>{line.slice(4, 8)}</span>
          <span>{line.slice(8, -8)}</span>
          <span>{line.slice(-8, -4)}</span>
          <span>{line.slice(-4)}</span>
        </Fragment>
      ))}
    </code>
  )
}

const copyLabels = {
  member: 'copyKey',
  publicKey: 'copyKey',
  category: 'copyCategory',
  value: 'copyValue',
  link: 'copyLink',
} as const

export function CopyField({ kind, value, notify }: { kind: keyof typeof copyLabels; value: string; notify: Notify }) {
  const { t } = useTranslation('common', { keyPrefix: 'messengerProfile' })
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    []
  )
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      notify(t('copied'))
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(() => setCopied(false), 1500)
    } catch {
      notify(t('copyFailed'))
    }
  }
  const label = t(copyLabels[kind])
  const icon = copied ? <Check className="size-4 text-success" /> : <Copy className="size-4" />
  if (kind === 'member')
    return (
      <button
        type="button"
        className="flex h-8 w-full items-center justify-between gap-2 pl-[25px] text-xs text-foreground-secondary hover:text-foreground"
        title={value}
        aria-label={label + ' ' + value}
        onClick={() => void copy()}
      >
        <code className="truncate">
          {value.slice(0, 8)}…{value.slice(-7)}
        </code>
        {icon}
      </button>
    )
  return (
    <button
      type="button"
      aria-label={label}
      title={copied ? t('copied') : label}
      onClick={() => void copy()}
      className={cn(
        kind === 'link'
          ? 'grid size-[43px] shrink-0 place-items-center rounded-full bg-surface-active text-foreground-secondary hover:text-foreground'
          : 'messenger-profile-copy',
        kind === 'publicKey' && 'public-key'
      )}
    >
      {kind === 'link' ? (
        icon
      ) : (
        <>
          <span className="flex w-full items-center gap-[7px] text-[13px] font-medium leading-[18px] text-foreground-secondary">
            {kind === 'publicKey' && <KeyRound className="size-4" aria-hidden="true" />}
            <span className="flex-1">{t(kind)}</span>
            {kind === 'category' && <code className="mr-[3px] font-mono leading-5 text-foreground">{value}</code>}
            {icon}
          </span>
          {kind !== 'category' && <KeyGrid value={value} />}
        </>
      )}
    </button>
  )
}

interface NameFormProps {
  identity: OwnChatIdentity
  name: string
  setName: (name: string) => void
  onIdentityChange: IdentityChange
  onPrepared: (value: ChatDomainLink) => void
}
type NameError = 'invalid' | 'offline' | 'other' | 'prepareFailed' | 'verifyFailed' | 'identityChanged'

export function NameForm({ identity, name, setName, onPrepared, onIdentityChange }: NameFormProps) {
  const { t } = useTranslation('common', { keyPrefix: 'messengerProfile' })
  const help = useId()
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<NameError | null>(null)
  const update = (value: string) => {
    setName(value)
    setError(null)
  }

  async function checkName() {
    const domain = name.trim().toLowerCase()
    if (busy || !domain) return
    update(domain)
    if (!isMessengerDomain(domain)) {
      setError('invalid')
      input.current?.focus()
      return
    }
    setBusy(true)
    let failure: NameError = 'offline'
    try {
      const result = await messengerClient.resolveChat(domain)
      if (!input.current) return
      if (result.domain !== domain) {
        setError('verifyFailed')
        return
      }
      if (result.peerKey) {
        if (result.peerKey !== identity.identityKey) {
          setError('other')
          return
        }
        failure = 'verifyFailed'
        const linked = await messengerClient.claimDomain(domain)
        if (!input.current) return
        if (linked.ok && linked.identity.identityKey === identity.identityKey && linked.identity.domain === domain)
          onIdentityChange(linked.identity)
        else setError('verifyFailed')
        return
      }
      failure = 'prepareFailed'
      const link = await messengerClient.prepareDomainLink(domain)
      if (!input.current) return
      if (link.key !== identity.identityKey || link.domain !== domain) {
        setError('identityChanged')
        return
      }
      onPrepared(link)
    } catch (cause) {
      if (input.current)
        setError(
          cause && typeof cause === 'object' && 'code' in cause && cause.code === 'INVALID_RECIPIENT'
            ? 'verifyFailed'
            : failure
        )
    } finally {
      if (input.current) setBusy(false)
    }
  }

  return (
    <div className="messenger-profile-scroll">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void checkName()
        }}
        aria-busy={busy}
      >
        <div
          className={cn(
            'flex h-11 items-center gap-1.5 rounded-[13px] border bg-elevation-2 pl-[13px] pr-[7px] focus-within:ring-1',
            error === 'invalid'
              ? 'border-destructive focus-within:ring-destructive'
              : 'border-border-medium focus-within:border-ring focus-within:ring-ring'
          )}
        >
          <input
            ref={input}
            autoFocus
            dir="ltr"
            value={name}
            onChange={(e) => update(e.target.value)}
            maxLength={126}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            aria-label={t('domain')}
            aria-describedby={help}
            aria-invalid={error === 'invalid'}
            readOnly={busy}
            placeholder={t('placeholder')}
            className="h-full min-w-0 flex-1 bg-transparent text-[15px] font-medium tracking-[-0.2px] outline-none placeholder:text-sm placeholder:font-normal placeholder:text-muted-foreground"
          />
          {name && !busy && (
            <button
              type="button"
              aria-label={t('clear')}
              className="grid h-8 w-[30px] shrink-0 place-items-center rounded-field text-muted-foreground hover:text-foreground"
              onClick={() => {
                update('')
                input.current?.focus()
              }}
            >
              <CircleX className="size-4" />
            </button>
          )}
        </div>
        {error ? (
          <p
            role="alert"
            id={help}
            className="mx-[3px] mt-2.5 flex items-start gap-1.5 text-[13px] leading-[18px] text-destructive"
          >
            <CircleAlert className="mt-0.5 size-[15px] shrink-0" />
            {t(error)}
          </p>
        ) : (
          <p id={help} className="mx-1 mt-2 text-pretty text-[13px] leading-[19px] text-foreground-secondary">
            {t('hint')}
          </p>
        )}
        <button
          type="submit"
          disabled={busy || !name.trim()}
          className="messenger-profile-action mt-3 bg-primary text-primary-foreground"
        >
          {busy && <LoaderCircle className="size-4 animate-spin" />}
          {t(busy ? 'checking' : error === 'offline' ? 'tryAgain' : 'check')}
        </button>
      </form>
    </div>
  )
}

function useVerification(link: ChatDomainLink, onIdentityChange: IdentityChange) {
  const [stopped, setStopped] = useState(false)
  const [retry, setRetry] = useState(0)
  const verificationFlight = useRef<Promise<void> | null>(null)
  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setTimeout>
    const stop = () => {
      active = false
      clearTimeout(timer)
      clearTimeout(deadline)
      setStopped(true)
    }
    const deadline = setTimeout(stop, 10 * 60 * 1000)
    const check = async () => {
      await verificationFlight.current
      if (!active) return
      const flight = (async () => {
        try {
          const result = await messengerClient.claimDomain(link.domain)
          if (!active) return
          if (result.identity.identityKey !== link.key) {
            stop()
            return
          }
          if (result.ok && result.identity.domain === link.domain) {
            active = false
            clearTimeout(deadline)
            onIdentityChange(result.identity)
          }
        } catch (cause) {
          if (active && cause && typeof cause === 'object' && 'code' in cause && cause.code === 'CHAT_PROTOCOL_INVALID')
            stop()
        }
      })()
      verificationFlight.current = flight
      await flight
      if (verificationFlight.current === flight) verificationFlight.current = null
      if (active) timer = setTimeout(() => void check(), 5000)
    }
    timer = setTimeout(() => void check(), 5000)
    return () => {
      active = false
      clearTimeout(timer)
      clearTimeout(deadline)
    }
  }, [link, onIdentityChange, retry])
  return {
    stopped,
    restart: () => {
      setStopped(false)
      setRetry((n) => n + 1)
    },
  }
}

export function DomainLink({
  link,
  onIdentityChange,
  notify,
}: {
  link: ChatDomainLink
  onIdentityChange: IdentityChange
  notify: Notify
}) {
  const { t } = useTranslation('common', { keyPrefix: 'messengerProfile' })
  const [manual, setManual] = useState(false)
  const [opening, setOpening] = useState(false)
  const { stopped, restart } = useVerification(link, onIdentityChange)
  const id = useId()
  const tabs = useRef<HTMLDivElement>(null)
  const scroll = useRef<HTMLDivElement>(null)

  const openWallet = async () => {
    if (opening) return
    setOpening(true)
    try {
      await messengerClient.openDomainLink(link.txUrl)
    } catch {
      if (tabs.current) notify(t('openFailed'))
    } finally {
      setOpening(false)
    }
  }
  const select = (next: boolean) => {
    setManual(next)
    if (scroll.current) scroll.current.scrollTop = 0
    tabs.current?.querySelectorAll<HTMLButtonElement>('[role=tab]')[next ? 1 : 0]?.focus({ preventScroll: true })
  }
  return (
    <>
      <div className="messenger-profile-scroll" ref={scroll}>
        <div
          role="tablist"
          aria-label={t('methods')}
          ref={tabs}
          className="messenger-profile-tabs"
          onKeyDown={(event) => {
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
            event.preventDefault()
            select(event.key === 'Home' ? false : event.key === 'End' ? true : !manual)
          }}
        >
          <button
            type="button"
            autoFocus
            id={id + '-qr'}
            role="tab"
            aria-selected={!manual}
            aria-controls={id + '-qr-panel'}
            tabIndex={manual ? -1 : 0}
            onClick={() => select(false)}
          >
            <QrIcon />
            {t('qr')}
          </button>
          <button
            type="button"
            id={id + '-manual'}
            role="tab"
            aria-selected={manual}
            aria-controls={id + '-manual-panel'}
            tabIndex={manual ? 0 : -1}
            onClick={() => select(true)}
          >
            <ListPlus className="size-[18px]" />
            {t('manual')}
          </button>
        </div>
        <div
          className="min-h-[208px]"
          role="tabpanel"
          id={id + '-qr-panel'}
          aria-labelledby={id + '-qr'}
          hidden={manual}
        >
          <TransactionQR url={link.txUrl} />
        </div>
        <div role="tabpanel" id={id + '-manual-panel'} aria-labelledby={id + '-manual'} hidden={!manual}>
          <p className="mx-0.5 mb-[9px] text-sm leading-[19px] text-foreground-secondary">{t('addRecord')}</p>
          <div className="messenger-profile-record">
            <CopyField kind="category" value={link.category} notify={notify} />
            <CopyField kind="value" value={link.key} notify={notify} />
          </div>
        </div>
        {stopped ? (
          <button
            type="button"
            className="messenger-profile-action mt-2 bg-primary text-primary-foreground"
            onClick={restart}
          >
            {t('retry')}
          </button>
        ) : (
          <div
            className="mb-1 mt-2 flex min-h-[22px] items-center justify-center gap-[7px] text-center text-xs leading-[18px] text-foreground-secondary"
            role="status"
          >
            <LoaderCircle className="size-4 shrink-0 animate-spin text-tonsite" />
            {t('waiting')}
          </div>
        )}
      </div>
      {!manual && (
        <div className="flex shrink-0 items-center gap-[9px] px-2 pb-3 pt-2">
          <button
            type="button"
            className="messenger-profile-action min-w-0 flex-1 bg-primary text-primary-foreground"
            disabled={opening}
            onClick={() => void openWallet()}
          >
            <Wallet className="size-[17px] shrink-0" />
            {t('openWallet')}
          </button>
          <CopyField kind="link" value={link.txUrl} notify={notify} />
        </div>
      )}
    </>
  )
}
