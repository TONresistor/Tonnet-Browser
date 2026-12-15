import { memo, useEffect, useRef, useState } from 'react'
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

type SidebarTab = 'room' | 'messages' | 'profile'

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

function RoomRow({
  room,
  active,
  preview,
  onSelect,
  onRemove,
}: {
  room: FollowedRoom
  active: boolean
  preview?: RoomPreview
  onSelect: (room: FollowedRoom) => void
  onRemove: (room: string) => void
}): React.JSX.Element {
  const label = room.name || room.alias || roomLabel(room.room)
  const time = preview ? formatChatTime(preview.ts) : ''
  const subtitle = preview?.text ?? room.alias ?? room.room
  return (
    <div
      role="option"
      aria-selected={active}
      tabIndex={0}
      onClick={() => onSelect(room)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onSelect(room)
        }
      }}
      className={cn(
        'group flex cursor-pointer items-center gap-3 rounded-xl px-2.5 py-2 transition-colors',
        active ? 'bg-primary' : 'hover:bg-surface-hover'
      )}
    >
      <span
        className="grid h-12 w-12 shrink-0 place-items-center rounded-full text-[17px] font-semibold text-identity-foreground"
        style={{ backgroundColor: avatarColor(room.room) }}
      >
        {initial(label)}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span
            className={cn(
              'min-w-0 flex-1 truncate text-[15px] font-semibold',
              active ? 'text-primary-foreground' : 'text-foreground'
            )}
          >
            {label}
          </span>
          {time && (
            <span
              className={cn(
                'shrink-0 text-[11px] tabular-nums group-hover:hidden',
                active ? 'text-primary-foreground/70' : 'text-muted-foreground'
              )}
            >
              {time}
            </span>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              onRemove(room.room)
            }}
            aria-label={`Unfollow ${label}`}
            className={cn(
              'hidden shrink-0 rounded-full p-1 transition-colors group-hover:block',
              active
                ? 'text-identity-foreground/80 hover:bg-identity-foreground/20 hover:text-identity-foreground'
                : 'text-muted-foreground hover:bg-destructive/10 hover:text-destructive'
            )}
          >
            <X className="h-4 w-4" strokeWidth={2.5} />
          </button>
        </div>
        <div className={cn('truncate text-[13px]', active ? 'text-primary-foreground/75' : 'text-muted-foreground')}>
          {subtitle}
        </div>
      </div>
    </div>
  )
}

function DmRow({
  dm,
  active,
  onSelect,
  onRemove,
}: {
  dm: DmConversation
  active: boolean
  onSelect: (address: string) => void
  onRemove: (address: string) => void
}): React.JSX.Element {
  const last = dm.messages[dm.messages.length - 1]
  const time = last ? formatChatTime(last.ts) : ''
  const subtitle = last ? (last.self ? `You: ${last.text}` : last.text) : 'No message yet'
  return (
    <div
      role="option"
      aria-selected={active}
      tabIndex={0}
      onClick={() => onSelect(dm.peerKey)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onSelect(dm.peerKey)
        }
      }}
      className={cn(
        'group flex cursor-pointer items-center gap-3 rounded-xl px-2.5 py-2 transition-colors',
        active ? 'bg-primary' : 'hover:bg-surface-hover'
      )}
    >
      <span
        className="grid h-12 w-12 shrink-0 place-items-center rounded-full text-[17px] font-semibold text-identity-foreground"
        style={{ backgroundColor: avatarColor(dm.peerKey) }}
      >
        {initial(dm.name)}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span
            className={cn(
              'min-w-0 flex-1 truncate text-[15px] font-semibold',
              active ? 'text-primary-foreground' : 'text-foreground',
              dm.domain ? 'lowercase' : 'font-mono'
            )}
          >
            {dm.name}
          </span>
          {time && (
            <span
              className={cn(
                'shrink-0 text-[11px] tabular-nums group-hover:hidden',
                active ? 'text-primary-foreground/70' : 'text-muted-foreground'
              )}
            >
              {time}
            </span>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              onRemove(dm.peerKey)
            }}
            aria-label={`Delete conversation with ${dm.name}`}
            className={cn(
              'hidden shrink-0 rounded-full p-1 transition-colors group-hover:block',
              active
                ? 'text-identity-foreground/80 hover:bg-identity-foreground/20 hover:text-identity-foreground'
                : 'text-muted-foreground hover:bg-destructive/10 hover:text-destructive'
            )}
          >
            <X className="h-4 w-4" strokeWidth={2.5} />
          </button>
        </div>
        <div className={cn('truncate text-[13px]', active ? 'text-primary-foreground/75' : 'text-muted-foreground')}>
          {subtitle}
        </div>
      </div>
    </div>
  )
}

function ChatSidebar({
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
  const [tab, setTab] = useState<SidebarTab>('room')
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
      <div className="relative flex items-center justify-center px-4 pb-2 pt-4">
        <h2 className="text-lg font-semibold tracking-tight text-heading">
          {tab === 'profile' ? 'Profile' : 'Messenger'}
        </h2>
        {tab !== 'profile' && (
          <button
            type="button"
            onClick={() => {
              resetLookup()
              setComposing(true)
            }}
            aria-label={t('newChat.title')}
            title={t('newChat.title')}
            className="absolute right-3 flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground"
          >
            <SquarePen className="h-[18px] w-[18px]" />
          </button>
        )}
      </div>

      {tab !== 'profile' && (
        <div className="px-2.5 pb-2">
          <div className="flex items-center gap-2 rounded-full bg-elevation-2 px-3.5 py-2">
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
              placeholder={tab === 'messages' ? t('dmSearch.placeholder') : 'Search'}
              aria-label="Search chats"
              className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground/50"
            />
          </div>
          {canResolve && (
            <button
              type="button"
              disabled={lookingUp || !ownKey}
              onClick={() => void resolve()}
              className="mt-2 flex w-full items-center gap-2 rounded-card px-3 py-2 text-sm font-medium text-primary hover:bg-surface-hover disabled:opacity-60"
            >
              <SquarePen className="size-4" />
              {lookingUp ? t('dmSearch.pending') : t('dmSearch.open')}
            </button>
          )}
          {lookupError && (
            <div role="alert" className="px-3 py-2 text-xs text-destructive">
              {lookupError}
            </div>
          )}
        </div>
      )}

      <div className="min-w-0 flex-1 overflow-x-hidden overflow-y-auto px-2.5">
        {tab === 'room' &&
          (filteredRooms.length === 0 ? (
            <div className="px-3 py-8 text-center text-[13px] text-muted-foreground">
              {rooms.length === 0 ? t('newChat.empty') : 'No matches.'}
            </div>
          ) : (
            <div role="listbox" aria-label={t('newChat.room')} className="space-y-0.5 py-1">
              {filteredRooms.map((r) => (
                <RoomRow
                  key={r.room}
                  room={r}
                  active={!activeDm && r.room === activeRoom}
                  preview={previews[r.room]}
                  onSelect={onSelect}
                  onRemove={onRemove}
                />
              ))}
            </div>
          ))}

        {tab === 'messages' &&
          (filteredDms.length === 0 ? (
            canResolve ? null : (
              <div className="px-3 py-8 text-center text-[13px] text-muted-foreground">
                {dms.length === 0 ? t('dmSearch.empty') : 'No matches.'}
              </div>
            )
          ) : (
            <div role="listbox" aria-label="Direct messages" className="space-y-0.5 py-1">
              {filteredDms.map((d) => (
                <DmRow
                  key={d.peerKey}
                  dm={d}
                  active={d.peerKey === activeDm}
                  onSelect={(key) => {
                    resetLookup()
                    onSelectDm(key)
                  }}
                  onRemove={onRemoveDm}
                />
              ))}
            </div>
          ))}

        {tab === 'profile' && (
          <div className="py-1">
            <MessengerSection onIdentityChange={onIdentityChange} />
          </div>
        )}
      </div>

      <nav className="flex border-t border-border-subtle" aria-label="Messenger sections">
        {TABS.map(({ id, label, Icon }) => {
          const active = tab === id
          return (
            <button
              key={id}
              type="button"
              onClick={() => {
                resetLookup()
                setTab(id)
              }}
              aria-current={active}
              className={cn(
                'flex flex-1 flex-col items-center gap-1 py-2.5 text-[10px] font-medium transition-colors',
                active ? 'text-primary' : 'text-muted-foreground hover:text-foreground'
              )}
            >
              <Icon className="h-[18px] w-[18px]" />
              {t(label)}
            </button>
          )
        })}
      </nav>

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
        aria-label="Resize sidebar"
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
