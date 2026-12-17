import { useEffect, useRef } from 'react'
import { ChevronRight, LogOut, ShieldCheck, SquarePen, Users } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { ChatRoomState } from '@shared/ipc-contract/chat'
import { CopyField } from '../DomainLink'
import { ProfileHeader, useProfileNotice } from '../MessengerSection'
import { IdentityBadge } from './IdentityBadge'
import { avatarColor, initial, roomLabel } from './util'
import type { DmConversation } from './useDmConversations'

type ProfileTarget =
  | { contact: DmConversation }
  | { room: ChatRoomState; online: number | null; busy: boolean; onLeave: () => void }

export function ChatProfile({ target, onBack }: { target: ProfileTarget; onBack: () => void }) {
  const { t } = useTranslation('common', { keyPrefix: 'chatUI' })
  const { notify, toast } = useProfileNotice()
  const container = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const previous = document.activeElement
    container.current?.querySelector<HTMLButtonElement>('header button')?.focus({ preventScroll: true })
    return () => {
      if (previous instanceof HTMLElement && document.activeElement === document.body)
        previous.focus({ preventScroll: true })
    }
  }, [])
  const isRoom = 'room' in target
  const publicKey = isRoom ? target.room.roomId : target.contact.peerKey
  const name = isRoom ? target.room.name || roomLabel(publicKey) : target.contact.name
  const verified = !isRoom && !!target.contact.domain
  return (
    <div
      className="messenger-profile flex min-h-0 flex-1 flex-col"
      ref={container}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation()
          onBack()
        }
      }}
    >
      <ProfileHeader title={t(isRoom ? 'roomProfile' : 'contact')} onBack={onBack} />
      <div className="messenger-profile-scroll">
        <div className="flex min-h-full flex-col items-center pt-4">
          <span
            aria-hidden="true"
            className="grid size-20 shrink-0 place-items-center rounded-full text-[31px] font-semibold text-identity-foreground"
            style={{ backgroundColor: avatarColor(publicKey) }}
          >
            {initial(name)}
          </span>
          <h3
            dir="auto"
            className="relative mt-2.5 max-w-[calc(100%-40px)] text-center text-[19px] font-semibold leading-6 tracking-[-0.45px] text-heading [overflow-wrap:anywhere]"
          >
            {name}
            {verified && (
              <span className="absolute left-full top-1/2 ml-[5px] -translate-y-1/2 [&_svg]:size-[17px] [&_svg]:text-tonsite">
                <IdentityBadge identity={{ tier: 'domain' }} />
              </span>
            )}
          </h3>
          {isRoom && target.online !== null && (
            <span className="mt-[3px] flex items-center gap-1.5 text-xs leading-[18px] text-foreground-secondary">
              <span className="size-1.5 rounded-full bg-success" />
              {t('online', { count: target.online })}
            </span>
          )}
          {isRoom && target.room.description.trim() ? (
            <p className="mx-2 mb-3 mt-2.5 whitespace-pre-wrap text-balance text-center text-[13px] leading-[18px] text-foreground-secondary [overflow-wrap:anywhere]">
              {target.room.description}
            </p>
          ) : (
            <div className="h-[18px] shrink-0" />
          )}
          <CopyField kind="publicKey" value={publicKey} notify={notify} />
          {isRoom && (
            <>
              <div className="mb-1.5 mt-[7px] w-full divide-y divide-border-subtle rounded-[13px] border border-border-subtle bg-elevation-2 px-3 text-[13px] font-medium">
                <div className="flex min-h-[38px] items-center gap-[9px]">
                  <SquarePen className="size-4 shrink-0 text-muted-foreground" />
                  {t('who')}
                  <span className="ml-auto text-right font-normal text-foreground-secondary">
                    {t(target.room.writePolicy === 'admins' ? 'adminsOnly' : 'everyone')}
                  </span>
                </div>
                {(['admins', 'moderators'] as const).map((role) => {
                  const keys = target.room[role]
                  const Icon = role === 'admins' ? ShieldCheck : Users
                  return (
                    <details
                      key={role}
                      className="group open:pb-1.5"
                      onToggle={(e) => {
                        if (e.currentTarget.open) e.currentTarget.scrollIntoView?.({ block: 'nearest' })
                      }}
                    >
                      <summary className="flex min-h-[38px] cursor-pointer list-none items-center gap-[9px] hover:text-tonsite">
                        <Icon className="size-4 text-muted-foreground" />
                        {t(role)}
                        <span className="ml-auto font-normal text-foreground-secondary">{keys.length}</span>
                        <ChevronRight className="-ml-1 size-[15px] text-muted-foreground group-open:rotate-90" />
                      </summary>
                      {keys.length === 0 && (
                        <p className="pl-[25px] text-xs font-normal text-muted-foreground">{t('none')}</p>
                      )}
                      {keys.map((k) => (
                        <CopyField key={k} kind="member" value={k} notify={notify} />
                      ))}
                    </details>
                  )
                })}
              </div>
              <button
                className="mt-auto flex min-h-[38px] items-center gap-[9px] rounded-full px-3.5 text-[13px] font-medium text-destructive hover:bg-destructive/10 disabled:opacity-50"
                type="button"
                disabled={target.busy}
                onClick={target.onLeave}
              >
                <LogOut className="size-4" />
                {t('leave')}
              </button>
            </>
          )}
        </div>
      </div>
      {toast}
    </div>
  )
}
