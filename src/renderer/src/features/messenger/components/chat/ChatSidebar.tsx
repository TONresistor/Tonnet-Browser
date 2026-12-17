import { type ReactNode, memo, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { isMessengerReference } from '../../domain'
import { messengerClient } from '../../client'
import { Search, SquarePen, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { OwnChatIdentity } from '@shared/types'
import type { FollowedRoom } from './useFollowedRooms'
import type { RoomPreview } from './useRoomPreviews'
import type { DmConversation } from './useDmConversations'
import { avatarColor, formatChatTime, initial, roomLabel } from './util'
import { NewChatModal } from './NewChatModal'
import { GroupsIcon, MessagesIcon, ProfileIcon } from './tabIcons'
import { MessengerSection } from '@/features/messenger/components/MessengerSection'

interface ChatSidebarProps {
  tab: SidebarTab
  setTab: (tab: SidebarTab) => void
  profile: ReactNode
  confirmation: ReactNode
  roomListOnly: boolean
  roomUnread: number
  totalUnread: number
  rooms: FollowedRoom[]
  previews: Record<string, RoomPreview>
  dms: DmConversation[]
  activeRoom: string
  activeDm: string
  onIdentityChange: (id: OwnChatIdentity | null) => void
  onSelect: (room: FollowedRoom) => void
  onRemove: (room: string) => void
  ownKey?: string
  onRecipient: (peerKey: string, domain?: string) => void
  onSelectDm: (address: string) => void
  onRemoveDm: (address: string) => void
  onAdd: (roomKey: string, domain?: string) => void
}

export type SidebarTab = 'room' | 'messages' | 'profile'

const TABS: { id: SidebarTab; label: string; Icon: (props: { className?: string }) => React.JSX.Element }[] = [
  { id: 'room', label: 'newChat.room', Icon: GroupsIcon },
  { id: 'messages', label: 'newChat.messages', Icon: MessagesIcon },
  { id: 'profile', label: 'newChat.profile', Icon: ProfileIcon },
]

const SIDEBAR_MIN = 240
const SIDEBAR_MAX = 460
const SIDEBAR_KEY = 'groupchat.sidebarWidth'

function readSidebarWidth(): number {
  const v = Number(localStorage.getItem(SIDEBAR_KEY))
  return Number.isFinite(v) && v >= SIDEBAR_MIN && v <= SIDEBAR_MAX ? v : 280
}

function UnreadBadge({ count, active, tab = false }: { count: number; active: boolean; tab?: boolean }) {
  const { t } = useTranslation('common')
  if (!count) return null
  return (
    <span
      aria-label={t('chatUI.unread', { count })}
      className={cn(
        'grid shrink-0 place-items-center rounded-full px-1 text-[11px] font-semibold leading-none tabular-nums',
        tab ? 'absolute left-[calc(50%+5px)] top-[7px] h-[17px] min-w-[17px] ring-2' : 'h-[18px] min-w-[18px]',
        active
          ? 'bg-primary-foreground text-primary ring-primary'
          : 'bg-primary text-primary-foreground ring-elevation-1'
      )}
    >
      {count > 99 ? '99+' : count}
    </span>
  )
}
function ChatRow({
  unread,
  item,
  active,
  preview,
  onSelect,
  onRemove,
}: {
  unread: number
  item: FollowedRoom | DmConversation
  active: boolean
  preview?: RoomPreview
  onSelect: () => void
  onRemove: () => void
}): React.JSX.Element {
  const { t } = useTranslation('common')
  const direct = 'peerKey' in item
  const seed = direct ? item.peerKey : item.room
  const label = direct ? item.name : item.name || item.alias || roomLabel(item.room)
  const last = direct ? item.messages.at(-1) : preview
  const time = last ? formatChatTime(last.ts) : ''
  const subtitle = last
    ? 'self' in last && last.self
      ? t('messengerSidebar.you', { text: last.text })
      : last.text
    : direct
      ? t('messengerSidebar.noMessage')
      : (item.alias ?? item.room)
  return (
    <div
      role="option"
      aria-selected={active}
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault()
          onSelect()
        }
      }}
      className={cn(
        'group flex cursor-pointer items-center gap-2.5 rounded-card px-2.5 py-2 transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring',
        active ? 'bg-primary' : 'hover:bg-surface-hover'
      )}
    >
      <span
        className="grid size-11 shrink-0 place-items-center rounded-full text-base font-semibold text-identity-foreground"
        style={{ backgroundColor: avatarColor(seed) }}
      >
        {initial(label)}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span
            className={cn(
              'min-w-0 flex-1 truncate text-[15px] font-semibold leading-5',
              active ? 'text-primary-foreground' : 'text-foreground',
              direct && !item.domain && label.startsWith('#') && 'font-mono'
            )}
          >
            {label}
          </span>
          {time && (
            <span
              className={cn(
                'shrink-0 text-xs tabular-nums group-focus-visible:hidden group-has-focus-visible:hidden group-hover:hidden',
                active ? 'text-primary-foreground' : 'text-muted-foreground'
              )}
            >
              {time}
            </span>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              onRemove()
            }}
            aria-label={t(direct ? 'messengerSidebar.deleteConversation' : 'messengerSidebar.unfollow', {
              name: label,
            })}
            className={cn(
              '-my-0.5 hidden size-6 shrink-0 place-items-center rounded-full transition-colors group-focus-visible:grid focus-visible:grid group-hover:grid focus-visible:outline-2 focus-visible:outline-current',
              active
                ? 'text-identity-foreground/80 hover:bg-identity-foreground/20 hover:text-identity-foreground'
                : 'text-muted-foreground hover:bg-destructive/10 hover:text-destructive'
            )}
          >
            <X className="h-4 w-4" strokeWidth={2.5} />
          </button>
        </div>
        <div className="mt-0.5 flex items-center gap-2">
          <span
            className={cn(
              'min-w-0 flex-1 truncate text-[13px] leading-[18px]',
              active ? 'text-primary-foreground' : 'text-muted-foreground'
            )}
          >
            {subtitle}
          </span>
          <UnreadBadge count={unread} active={active} />
        </div>
      </div>
    </div>
  )
}

function ChatSidebar({
  tab,
  setTab,
  profile,
  confirmation,
  roomListOnly,
  roomUnread,
  totalUnread,
  rooms,
  previews,
  dms,
  activeRoom,
  activeDm,
  onIdentityChange,
  onSelect,
  onRemove,
  ownKey,
  onRecipient,
  onSelectDm,
  onRemoveDm,
  onAdd,
}: ChatSidebarProps): React.JSX.Element {
  const { t } = useTranslation('common')
  const [lookingUp, setLookingUp] = useState(false)
  const [lookupError, setLookupError] = useState('')
  const lookup = useRef<symbol | null>(null)
  const resetLookup = () => {
    lookup.current = null
    setLookupError('')
    setLookingUp(false)
  }
  useEffect(() => {
    setLookingUp(false)
    setLookupError('')
    return () => {
      lookup.current = null
    }
  }, [ownKey])
  const [composing, setComposing] = useState(false)
  const [profileVisit, setProfileVisit] = useState(0)
  const [query, setQuery] = useState('')
  const [width, setWidth] = useState(readSidebarWidth)
  const [resizing, setResizing] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!resizing) return
    let raf: number | null = null
    let pending: number | null = null
    const onMove = (e: MouseEvent): void => {
      const left = rootRef.current?.getBoundingClientRect().left ?? 0
      const w = Math.min(Math.max(e.clientX - left, SIDEBAR_MIN), SIDEBAR_MAX)
      pending = w
      if (raf === null) {
        raf = requestAnimationFrame(() => {
          raf = null
          if (pending !== null) setWidth(pending)
        })
      }
    }
    const onUp = (): void => {
      setResizing(false)
      if (raf !== null) cancelAnimationFrame(raf)
      if (pending !== null) {
        setWidth(pending)
        localStorage.setItem(SIDEBAR_KEY, String(pending))
      }
    }
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
    document.body.style.cursor = 'ew-resize'
    document.body.style.userSelect = 'none'
    return () => {
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup', onUp)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      if (raf !== null) cancelAnimationFrame(raf)
    }
  }, [resizing])

  const viewingProfile = Boolean(profile)
  useEffect(() => {
    lookup.current = null
    setLookingUp(false)
    setLookupError('')
    setQuery('')
  }, [tab, viewingProfile])
  const q = query.trim().toLowerCase()
  const canResolve = tab === 'messages' && isMessengerReference(query)
  const resolve = async () => {
    if (!canResolve || lookingUp || !ownKey) return
    const token = Symbol()
    lookup.current = token
    setLookingUp(true)
    setLookupError('')
    try {
      const { peerKey, domain } = await messengerClient.resolveRecipient(query.trim())
      if (token !== lookup.current) return
      if (peerKey === ownKey) {
        setLookupError(t('dmSearch.self'))
        return
      }
      onRecipient(peerKey, domain)
      setQuery('')
    } catch (error) {
      if (token !== lookup.current) return
      const code = error && typeof error === 'object' && 'code' in error ? error.code : null
      setLookupError(
        code === 'CHAT_NO_IDENTITY'
          ? t('dmSearch.missing')
          : code === 'INVALID_RECIPIENT'
            ? t('dmSearch.invalid')
            : t('dmSearch.failed')
      )
    } finally {
      if (token === lookup.current) setLookingUp(false)
    }
  }
  const filteredRooms = q
    ? rooms.filter((room) =>
        `${room.name ?? ''} ${room.alias ?? ''} ${roomLabel(room.room)} ${room.room}`.toLowerCase().includes(q)
      )
    : rooms
  const filteredDms = q
    ? dms.filter((d) => (d.name + ' ' + d.peerKey + ' ' + (d.domain ?? '')).toLowerCase().includes(q))
    : dms

  return (
    <div
      ref={rootRef}
      style={{ width }}
      className="relative m-3 flex shrink-0 flex-col overflow-hidden rounded-panel border border-border-subtle bg-elevation-1 shadow-panel"
    >
      {profile ??
        (tab === 'profile' ? (
          <MessengerSection visit={profileVisit} onIdentityChange={onIdentityChange} />
        ) : (
          <>
            <div className="relative flex h-14 shrink-0 items-center justify-center px-4">
              <h2 className="text-lg font-semibold tracking-tight text-heading">{t('messengerSidebar.title')}</h2>
              <button
                type="button"
                onClick={() => {
                  resetLookup()
                  setComposing(true)
                }}
                aria-label={t('newChat.title')}
                title={t('newChat.title')}
                className="absolute right-2 flex size-9 items-center justify-center rounded-full text-foreground-secondary transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
              >
                <SquarePen className="h-[18px] w-[18px]" />
              </button>
            </div>
            <div className="px-3 pb-2">
              <div className="flex h-9 items-center gap-2 rounded-full border border-border-subtle bg-elevation-2 px-3 focus-within:border-ring focus-within:ring-1 focus-within:ring-ring">
                <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
                <input
                  value={query}
                  onChange={(e) => {
                    resetLookup()
                    setQuery(e.target.value)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing) void resolve()
                  }}
                  placeholder={tab === 'messages' ? t('dmSearch.placeholder') : t('messengerSidebar.search')}
                  aria-label={t('messengerSidebar.searchChats')}
                  className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
                />
              </div>
              {canResolve && (
                <button
                  type="button"
                  disabled={lookingUp || !ownKey}
                  onClick={() => void resolve()}
                  className="mt-2 flex min-h-9 w-full items-center gap-2 rounded-card px-3 py-2 text-left text-sm font-medium text-foreground hover:bg-surface-hover focus-visible:outline-ring disabled:opacity-60"
                >
                  <SquarePen className="size-4 shrink-0 text-primary" />
                  {lookingUp ? t('dmSearch.pending') : t('dmSearch.open')}
                </button>
              )}
              {lookupError && (
                <div role="alert" className="px-3 py-2 text-[13px] leading-5 text-destructive">
                  {lookupError}
                </div>
              )}
            </div>
            <div className="min-w-0 flex-1 overflow-x-hidden overflow-y-auto px-3">
              {tab === 'room' &&
                (filteredRooms.length === 0 ? (
                  <div className="px-2 py-8 text-pretty text-center text-sm leading-5 text-muted-foreground">
                    {rooms.length === 0 ? t('newChat.empty') : t('messengerSidebar.noMatches')}
                  </div>
                ) : (
                  <div role="listbox" aria-label={t('newChat.room')} className="space-y-0.5 py-1">
                    {filteredRooms.map((r) => (
                      <ChatRow
                        key={r.room}
                        item={r}
                        unread={r.room === activeRoom ? roomUnread : 0}
                        active={!roomListOnly && !activeDm && r.room === activeRoom}
                        preview={previews[r.room]}
                        onSelect={() => onSelect(r)}
                        onRemove={() => onRemove(r.room)}
                      />
                    ))}
                  </div>
                ))}

              {tab === 'messages' &&
                (filteredDms.length === 0 ? (
                  canResolve ? null : (
                    <div className="px-2 py-8 text-pretty text-center text-sm leading-5 text-muted-foreground">
                      {dms.length === 0 ? t('dmSearch.empty') : t('messengerSidebar.noMatches')}
                    </div>
                  )
                ) : (
                  <div role="listbox" aria-label={t('messengerSidebar.direct')} className="space-y-0.5 py-1">
                    {filteredDms.map((d) => (
                      <ChatRow
                        key={d.peerKey}
                        item={d}
                        unread={d.unread ?? 0}
                        active={d.peerKey === activeDm}
                        onSelect={() => {
                          resetLookup()
                          onSelectDm(d.peerKey)
                        }}
                        onRemove={() => onRemoveDm(d.peerKey)}
                      />
                    ))}
                  </div>
                ))}
            </div>
          </>
        ))}

      <nav className="flex shrink-0 border-t border-border-subtle" aria-label={t('messengerSidebar.sections')}>
        {TABS.map(({ id, label, Icon }) => {
          const active = tab === id
          return (
            <button
              key={id}
              type="button"
              onClick={() => {
                resetLookup()
                if (active && id === 'profile') setProfileVisit((n) => n + 1)
                setTab(id)
              }}
              aria-current={active}
              className={cn(
                'relative isolate flex h-16 min-w-0 flex-1 flex-col items-center justify-center text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring',
                active ? 'text-primary-foreground' : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {active && <span aria-hidden="true" className="absolute inset-1 -z-10 rounded-full bg-primary" />}
              <span className="grid h-7 w-12 place-items-center">
                <Icon className="size-5" />
              </span>
              {id === 'messages' && <UnreadBadge count={totalUnread} active={active} tab />}
              {t(label)}
            </button>
          )
        })}
      </nav>

      {confirmation}
      {composing && (
        <NewChatModal
          key={ownKey}
          ownKey={ownKey}
          onClose={() => setComposing(false)}
          onOpen={(type, key, domain) => {
            setComposing(false)
            setQuery('')
            setTab(type)
            if (type === 'room') onAdd(key, domain)
            else onRecipient(key, domain)
          }}
        />
      )}

      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={t('messengerSidebar.resize')}
        onMouseDown={(e) => {
          e.preventDefault()
          setResizing(true)
        }}
        className="absolute inset-y-0 right-0 z-20 w-1.5 cursor-ew-resize transition-colors hover:bg-primary/40"
      >
        <div className="absolute inset-y-0 -left-1.5 right-0" />
      </div>
    </div>
  )
}

export default memo(ChatSidebar)
