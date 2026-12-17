import { useState, useEffect, useRef, useCallback, useMemo, memo } from 'react'
import type { OwnChatIdentity } from '@shared/types'
import type { ChatPendingOperation, ChatRoomPresence, ChatRoomState } from '@shared/ipc-contract/chat'
import { useTranslation } from 'react-i18next'
import { ChatProfile } from './chat/ChatProfile'
import { ConfirmationSheet } from './MessengerSection'
import { unreadTotal } from '../direct-message-store'
import ChatSidebar, { type SidebarTab } from './chat/ChatSidebar'
import ChatRoomView from './chat/ChatRoomView'
import DmView from './chat/DmView'
import { useFollowedRooms, type FollowedRoom } from './chat/useFollowedRooms'
import { useRoomPreviews } from './chat/useRoomPreviews'
import { useDmConversations } from './chat/useDmConversations'
import {
  roomLabel,
  formatTimelineItem,
  mergeTimelineItems,
  timelineIdentityLabels,
  type ChatStatus,
  type ChatTimelineItem,
  type ChatTimelineMessage,
} from './chat/util'
import { messengerClient } from '../client'

function ChatPage(): React.JSX.Element {
  const { t } = useTranslation('common', { keyPrefix: 'chatUI' })
  const [tab, setTab] = useState<SidebarTab>('room')
  const [profile, setProfile] = useState<'room' | 'contact' | null>(null)
  const [confirmation, setConfirmation] = useState<{
    kind: 'dm' | 'leave' | 'unfollow'
    id: string
    name: string
  } | null>(null)
  const [readSeq, setReadSeq] = useState<number | null>(null)
  const [sending, setSending] = useState<{ room: string; ts: number; text: string; after: number } | null>(null)
  const totalUnread = useDmConversations(unreadTotal)
  const { rooms, remove, canonicalize, updateName } = useFollowedRooms()
  const { previews, update: updatePreview } = useRoomPreviews()
  const {
    conversations,
    inboxRequested,
    consumeInbox,
    beginSend,
    finishSend,
    open: openDm,
    remove: removeDm,
  } = useDmConversations()

  const [room, setRoom] = useState<string>('')
  const [roomListOnly, setRoomListOnly] = useState(false)
  const [node, setNode] = useState<string>('')
  const [joinAttempt, setJoinAttempt] = useState(0)

  const [timeline, setTimeline] = useState<ChatTimelineItem[]>([])
  const [hasOlder, setHasOlder] = useState(true)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [input, setInput] = useState('')
  const [status, setStatus] = useState<ChatStatus>('idle')
  const [error, setError] = useState<string | null>(null)
  const [identity, setIdentity] = useState<OwnChatIdentity | null>(null)
  const [roomState, setRoomState] = useState<ChatRoomState | null>(null)
  const [presence, setPresence] = useState<ChatRoomPresence | null>(null)
  const [pendingOperation, setPendingOperation] = useState<ChatPendingOperation | null>(null)
  const [pendingBusy, setPendingBusy] = useState(false)
  const [canonicalBusy, setCanonicalBusy] = useState(false)

  const [activeDm, setActiveDm] = useState<string>('')
  const [dmInput, setDmInput] = useState('')

  const roomRef = useRef(room)
  roomRef.current = room
  const identityRef = useRef(identity)
  identityRef.current = identity
  const connectedKeyRef = useRef<string | null>(null)
  const timelineRef = useRef(timeline)
  timelineRef.current = timeline
  const pendingOperationRef = useRef(pendingOperation)
  pendingOperationRef.current = pendingOperation
  const canonicalNonceRef = useRef(0)
  const canonicalOperationsRef = useRef(new Map<string, number>())
  const pendingTimelineRef = useRef(new Map<string, ChatTimelineItem[]>())

  const beginCanonical = useCallback((targetRoom: string): number | null => {
    if (canonicalOperationsRef.current.has(targetRoom)) return null
    const token = ++canonicalNonceRef.current
    canonicalOperationsRef.current.set(targetRoom, token)
    if (roomRef.current === targetRoom) setCanonicalBusy(true)
    return token
  }, [])

  const finishCanonical = useCallback((targetRoom: string, token: number): void => {
    if (canonicalOperationsRef.current.get(targetRoom) !== token) return
    canonicalOperationsRef.current.delete(targetRoom)
    if (roomRef.current === targetRoom) setCanonicalBusy(false)
  }, [])

  const refreshIdentity = useCallback(() => {
    messengerClient
      .getIdentity()
      .then(setIdentity)
      .catch(() => {})
  }, [])

  useEffect(() => {
    refreshIdentity()
  }, [refreshIdentity])

  useEffect(() => messengerClient.onIdentityChanged(setIdentity), [])

  useEffect(
    () => () => {
      connectedKeyRef.current = null
      messengerClient.disconnect().catch(() => {})
    },
    []
  )

  useEffect(() => {
    let cancelled = false
    const key = `${room} ${node}`
    if (connectedKeyRef.current === key) return
    connectedKeyRef.current = null
    pendingTimelineRef.current.clear()
    setTimeline([])
    setReadSeq(null)
    setSending(null)
    setInput('')
    setHasOlder(true)
    setLoadingOlder(false)
    setRoomState(null)
    setPresence(null)
    setPendingOperation(null)
    setPendingBusy(false)
    setCanonicalBusy(canonicalOperationsRef.current.has(room))
    setError(null)
    if (!room) {
      setStatus('idle')
      messengerClient.disconnect().catch(() => {})
      return () => {
        cancelled = true
      }
    }
    setStatus('connecting')
    messengerClient
      .connect(room, node || undefined)
      .then((res) => {
        if (!cancelled) {
          connectedKeyRef.current = `${res.room} ${node}`
          roomRef.current = res.room
          setRoomState(res.state)
          setReadSeq(res.timeline.items.at(-1)?.seqno ?? 0)
          setPresence(res.presence)
          setTimeline(mergeTimelineItems(res.timeline.items, pendingTimelineRef.current.get(res.room) ?? []))
          setPendingOperation(res.pending)
          pendingTimelineRef.current.clear()
          setHasOlder(res.timeline.hasMore)
          if (res.room !== room) {
            canonicalize(room, res.room, res.state.name)
            setRoom(res.room)
          } else {
            updateName(res.room, res.state.name)
          }
          setStatus('connected')
        }
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setStatus('error')
          setError(e instanceof Error ? e.message : String(e))
        }
      })
    return () => {
      cancelled = true
    }
  }, [room, node, joinAttempt, canonicalize, updateName])

  useEffect(() => {
    const off = messengerClient.onTimeline((item) => {
      if (connectedKeyRef.current === null) {
        const buffers = pendingTimelineRef.current
        if (buffers.size < 16 || buffers.has(item.room)) {
          buffers.set(item.room, mergeTimelineItems(buffers.get(item.room) ?? [], item))
        }
      }
      if (item.room !== roomRef.current) return
      setTimeline((current) => mergeTimelineItems(current, item, Number.POSITIVE_INFINITY))
      setPendingOperation((current) =>
        current?.room === item.room && current.eventId === item.eventId ? { ...current, status: 'committed' } : current
      )
    })
    return () => off()
  }, [])

  const timelineLabels = useMemo(() => timelineIdentityLabels(timeline), [timeline])

  useEffect(() => {
    const latest = timeline[timeline.length - 1]
    if (room && latest) updatePreview(room, formatTimelineItem(latest, timelineLabels), latest.ts)
  }, [room, timeline, timelineLabels, updatePreview])

  useEffect(() => {
    const off = messengerClient.onConnection((event) => {
      if (event.room !== roomRef.current && event.reference !== roomRef.current) return
      if (event.status === 'reconnecting') {
        setStatus('reconnecting')
        setPresence(null)
        setError(null)
      } else if (event.status === 'connected') {
        connectedKeyRef.current = `${event.room} ${node}`
        if (event.room !== roomRef.current) {
          canonicalize(roomRef.current, event.room, event.state.name)
          roomRef.current = event.room
          setRoom(event.room)
        }
        setRoomState(event.state)
        setReadSeq((seq) => seq ?? event.timeline.items.at(-1)?.seqno ?? 0)
        setPresence(event.presence)
        const first = timelineRef.current[0]
        const incomingFirst = event.timeline.items[0]
        setTimeline((current) => mergeTimelineItems(current, event.timeline.items, Number.POSITIVE_INFINITY))
        setPendingOperation(event.pending)
        if (!first || !incomingFirst || first.seqno >= incomingFirst.seqno) setHasOlder(event.timeline.hasMore)
        updateName(event.room, event.state.name)
        setStatus('connected')
        setError(null)
      } else {
        setStatus('error')
        setPresence(null)
        setError(event.message)
      }
    })
    return () => off()
  }, [node, canonicalize, updateName])

  useEffect(() => {
    const off = messengerClient.onRoomPresence((next) => {
      if (next.roomId === roomRef.current) setPresence(next)
    })
    return () => off()
  }, [])

  useEffect(() => {
    const off = messengerClient.onRoomState((next) => {
      if (next.roomId === roomRef.current) {
        setRoomState(next)
        updateName(next.roomId, next.name)
      }
    })
    return () => off()
  }, [updateName])

  const refreshPending = useCallback(async (targetRoom: string) => {
    const result = await messengerClient.getPending(targetRoom)
    if (roomRef.current === targetRoom) setPendingOperation(result.pending)
    return result.pending
  }, [])

  const openRoom = useCallback(
    (r: FollowedRoom) => {
      if (r.room === room && (r.node || '') === node && status === 'error') {
        connectedKeyRef.current = null
        setJoinAttempt((attempt) => attempt + 1)
      }
      setRoomListOnly(false)
      setRoom(r.room)
      setNode(r.node || '')
      setActiveDm('')
      setProfile(null)
      setTab('room')
    },
    [room, node, status]
  )

  const handleOpenDm = useCallback(
    (message: ChatTimelineMessage) => {
      if (message.self) return
      const peerKey = openDm(message.identity, message.actorKey)
      setActiveDm(peerKey)
      setProfile(null)
      setTab('messages')
    },
    [openDm]
  )

  const handleRemoveDm = useCallback(
    (peerKey: string) => {
      removeDm(peerKey)
      setActiveDm((cur) => (cur === peerKey ? '' : cur))
    },
    [removeDm]
  )

  const sendDm = async (text: string, retryId?: string) => {
    if (!identity?.identityKey) return
    const localId = beginSend(activeDm, text, retryId)
    if (!localId) return
    if (!retryId) setDmInput('')
    try {
      const res = await messengerClient.sendDirectMessage(activeDm, text)
      if (res.identity && res.identity.identityKey === identityRef.current?.identityKey) setIdentity(res.identity)
      finishSend(activeDm, localId, !res.sent ? 'failed' : res.id ? { id: res.id, ts: res.ts } : 'uncertain')
    } catch (e) {
      const code = e && typeof e === 'object' && 'code' in e ? e.code : null
      finishSend(activeDm, localId, code === 'CHAT_TIMEOUT' || code === 'CHAT_SEND_UNCERTAIN' ? 'uncertain' : 'failed')
    }
  }

  useEffect(() => {
    setDmInput('')
  }, [activeDm, identity?.identityKey])

  const dmList = useMemo(() => {
    const last = (c: { messages: { ts: number }[] }): number => c.messages[c.messages.length - 1]?.ts ?? 0
    return Object.values(conversations).sort((a, b) => last(b) - last(a))
  }, [conversations])

  const [inboxVisit, setInboxVisit] = useState(0)
  useEffect(() => {
    if (!inboxRequested) return
    consumeInbox()
    setConfirmation(null)
    setTab('messages')
    setProfile(null)
    const next = dmList.find((dm) => dm.unread)
    if (next) {
      setActiveDm(next.peerKey)
      setInboxVisit((n) => n + 1)
    }
  }, [inboxRequested, consumeInbox, dmList])
  useEffect(() => {
    setConfirmation(null)
    setProfile(null)
  }, [identity?.identityKey])

  const leaveRoom = useCallback(async () => {
    const targetRoom = roomRef.current
    if (pendingOperationRef.current !== null) {
      setError(t('pendingLeave'))
      return
    }
    const token = beginCanonical(targetRoom)
    if (token === null) return
    try {
      if (/^[A-Za-z0-9_-]{43}$/.test(targetRoom)) await messengerClient.leave(targetRoom)
      else await messengerClient.disconnect()
      if (roomRef.current !== targetRoom) return
      setProfile(null)
      setRoom('')
      setNode('')
    } catch (cause) {
      if (roomRef.current === targetRoom) {
        await refreshPending(targetRoom).catch(() => {})
        if (roomRef.current === targetRoom) setError(cause instanceof Error ? cause.message : String(cause))
      }
      throw cause
    } finally {
      finishCanonical(targetRoom, token)
    }
  }, [beginCanonical, finishCanonical, refreshPending, t])

  const handleAdd = useCallback(
    (roomKey: string, domain?: string) => {
      const existing = rooms.find((entry) => entry.room === roomKey)
      canonicalize(domain ?? roomKey, roomKey)
      openRoom({ room: roomKey, node: existing?.node })
    },
    [canonicalize, openRoom, rooms]
  )

  const handleRemove = useCallback(
    async (r: string) => {
      if (r === roomRef.current && pendingOperationRef.current !== null) {
        setError(t('pendingUnfollow'))
        return
      }
      const token = beginCanonical(r)
      if (token === null) return
      try {
        if (/^[A-Za-z0-9_-]{43}$/.test(r)) await messengerClient.leave(r)
        else if (r === roomRef.current) await messengerClient.disconnect()
        remove(r)
        if (r === roomRef.current) {
          setRoom('')
          setNode('')
        }
      } finally {
        finishCanonical(r, token)
      }
    },
    [beginCanonical, finishCanonical, remove, t]
  )

  const send = useCallback(async () => {
    const targetRoom = roomRef.current
    const text = input.trim()
    if (!text || status !== 'connected' || pendingOperation !== null) return
    const ownKey = identityRef.current?.identityKey
    if (
      roomState?.writePolicy === 'admins' &&
      (!ownKey || (ownKey !== roomState.roomId && !roomState.admins.includes(ownKey)))
    ) {
      setError(t('readOnly'))
      return
    }
    const token = beginCanonical(targetRoom)
    if (token === null) return
    const outgoing = { room: targetRoom, text, ts: Date.now(), after: timelineRef.current.at(-1)?.seqno ?? 0 }
    setSending(outgoing)
    setInput('')
    setError(null)
    try {
      const res = await messengerClient.send(targetRoom, text)
      if (roomRef.current !== targetRoom) return
      if (res.identity) setIdentity(res.identity)
      if (!res.sent) {
        setInput((current) => (current.trim() ? current : text))
        setError(t('notSent'))
        return
      }
      setTimeline((current) => mergeTimelineItems(current, res.item, Number.POSITIVE_INFINITY))
    } catch (e) {
      if (roomRef.current !== targetRoom) return
      setInput((current) => (current.trim() ? current : text))
      await refreshPending(targetRoom).catch(() => {})
      if (roomRef.current === targetRoom) setError(e instanceof Error ? e.message : String(e))
    } finally {
      setSending((current) => (current === outgoing ? null : current))
      finishCanonical(targetRoom, token)
    }
  }, [beginCanonical, finishCanonical, input, pendingOperation, refreshPending, status, roomState, t])

  const mutateRoom = useCallback(
    async (mutation: Parameters<typeof messengerClient.mutate>[1]) => {
      const targetRoom = roomRef.current
      if (pendingOperationRef.current !== null) return false
      const token = beginCanonical(targetRoom)
      if (token === null) return false
      setError(null)
      try {
        const result = await messengerClient.mutate(targetRoom, mutation)
        if (roomRef.current !== targetRoom) return false
        setTimeline((current) => mergeTimelineItems(current, result.item, Number.POSITIVE_INFINITY))
        return true
      } catch (cause) {
        if (roomRef.current !== targetRoom) return false
        await refreshPending(targetRoom).catch(() => {})
        if (roomRef.current === targetRoom) setError(cause instanceof Error ? cause.message : String(cause))
        return false
      } finally {
        finishCanonical(targetRoom, token)
      }
    },
    [beginCanonical, finishCanonical, refreshPending]
  )

  const resolvePending = async (action: 'retry' | 'discard') => {
    const operation = pendingOperationRef.current
    const targetRoom = roomRef.current
    if (!operation || operation.room !== targetRoom || pendingBusy) return
    if (action === 'retry' && status !== 'connected') return

    const stillSelected = () =>
      roomRef.current === targetRoom && pendingOperationRef.current?.eventId === operation.eventId
    setPendingBusy(true)
    setError(null)
    try {
      if (action === 'retry') {
        const result = await messengerClient.retryPending(targetRoom, operation.eventId)
        if (!stillSelected()) return
        setTimeline((current) => mergeTimelineItems(current, result.item, Number.POSITIVE_INFINITY))
      } else {
        await messengerClient.discardPending(targetRoom, operation.eventId)
        if (!stillSelected()) return
      }
      setPendingOperation(null)
    } catch (cause) {
      if (!stillSelected()) return
      await refreshPending(targetRoom).catch(() => {})
      if (roomRef.current === targetRoom) setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      if (roomRef.current === targetRoom) setPendingBusy(false)
    }
  }

  const loadOlder = useCallback(async () => {
    const targetRoom = roomRef.current
    const first = timeline[0]
    if (!first || loadingOlder || !hasOlder) return
    setLoadingOlder(true)
    try {
      const page = await messengerClient.timelineBefore(targetRoom, first.seqno, 100)
      if (roomRef.current !== targetRoom) return
      setHasOlder(page.hasMore)
      setTimeline((current) => mergeTimelineItems(current, page.items, Number.POSITIVE_INFINITY))
    } catch (cause) {
      if (roomRef.current !== targetRoom) return
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      if (roomRef.current === targetRoom) setLoadingOlder(false)
    }
  }, [timeline, loadingOlder, hasOlder])

  const roomUnread = useMemo(() => {
    if (readSeq === null) return 0
    let count = 0
    for (let i = timeline.length - 1; i >= 0 && timeline[i].seqno > readSeq; i--) {
      const item = timeline[i]
      if (item.kind === 'message' && !item.self) count++
    }
    return count
  }, [timeline, readSeq])
  const markRoomRead = useCallback(() => setReadSeq(timelineRef.current.at(-1)?.seqno ?? 0), [])
  const optimistic =
    sending &&
    sending.room === room &&
    !timeline.some(
      (item) => item.seqno > sending.after && item.kind === 'message' && item.self && item.text === sending.text
    )
      ? sending
      : undefined
  const ownKey = identity?.identityKey
  const canAdmin = Boolean(ownKey && (ownKey === roomState?.roomId || roomState?.admins.includes(ownKey)))
  const canModerate = Boolean(canAdmin || (ownKey && roomState?.moderators.includes(ownKey)))
  const canWrite = Boolean(roomState?.writePolicy !== 'admins' || canAdmin)
  const followedRoom = rooms.find((entry) => entry.room === room)
  const pendingRoomName = followedRoom?.alias || followedRoom?.name

  const online = presence?.roomId === room ? presence.onlineUsers : null
  const busy = !!pendingOperation || pendingBusy || canonicalBusy
  const contact = conversations[activeDm]
  const displayedRoom = roomState?.roomId === room ? roomState : null
  const requestLeave = () =>
    setConfirmation({ kind: 'leave', id: room, name: displayedRoom?.name || pendingRoomName || roomLabel(room) })
  const target =
    profile === 'contact' && contact
      ? { contact }
      : profile === 'room' && displayedRoom && !contact
        ? { room: displayedRoom, online, busy, onLeave: requestLeave }
        : null
  const isDelete = confirmation?.kind === 'dm'

  return (
    <div
      className="flex h-full w-full bg-background-secondary text-foreground"
      style={{ fontFamily: 'Inter, sans-serif' }}
    >
      <ChatSidebar
        tab={tab}
        setTab={(next) => {
          setTab(next)
          setProfile(null)
        }}
        profile={target && <ChatProfile key={activeDm || room} target={target} onBack={() => setProfile(null)} />}
        confirmation={
          confirmation && (
            <ConfirmationSheet
              heading={t(isDelete ? 'deleteTitle' : confirmation.kind === 'leave' ? 'leaveTitle' : 'unfollowTitle')}
              description={t(isDelete ? 'deleteHint' : confirmation.kind === 'leave' ? 'leaveHint' : 'unfollowHint', {
                name: confirmation.name,
              })}
              confirmLabel={t(isDelete ? 'delete' : confirmation.kind === 'leave' ? 'leaveLabel' : 'unfollow')}
              failedLabel={t('failed')}
              disabled={!isDelete && confirmation.id === room && busy}
              onCancel={() => setConfirmation(null)}
              onConfirm={async () => {
                if (confirmation.kind === 'dm') handleRemoveDm(confirmation.id)
                else if (confirmation.kind === 'leave') {
                  if (confirmation.id !== roomRef.current) return
                  await leaveRoom()
                } else await handleRemove(confirmation.id)
              }}
            />
          )
        }
        roomUnread={roomUnread}
        totalUnread={totalUnread}
        rooms={rooms}
        previews={previews}
        dms={dmList}
        activeRoom={room}
        roomListOnly={roomListOnly}
        activeDm={activeDm}
        onIdentityChange={setIdentity}
        onSelect={openRoom}
        onRemove={(id) => {
          if (id === room && pendingOperation) {
            setRoomListOnly(false)
            setActiveDm('')
            setError(t('pendingUnfollow'))
            return
          }
          if (id === room && busy) return
          const entry = rooms.find((r) => r.room === id)
          setConfirmation({ kind: 'unfollow', id, name: entry?.name || entry?.alias || roomLabel(id) })
        }}
        ownKey={ownKey}
        onRecipient={(peerKey, domain) => {
          if (domain || !conversations[peerKey]) {
            const fingerprint = peerKey.slice(0, 10)
            openDm(
              { tier: domain ? 'domain' : 'identity', name: domain ?? '#' + fingerprint, domain, fingerprint },
              peerKey
            )
          }
          setActiveDm(peerKey)
        }}
        onSelectDm={setActiveDm}
        onRemoveDm={(id) => setConfirmation({ kind: 'dm', id, name: conversations[id].name })}
        onAdd={handleAdd}
      />

      {activeDm && conversations[activeDm] ? (
        <DmView
          key={activeDm + ':' + inboxVisit}
          onProfile={() => {
            setTab('messages')
            setProfile('contact')
          }}
          conversation={conversations[activeDm]}
          connected={Boolean(identity?.identityKey)}
          input={dmInput}
          onInput={setDmInput}
          onSend={() => void sendDm(dmInput.trim())}
          onRetry={(message) => void sendDm(message.text, message.id)}
          onBack={() => {
            if (profile) {
              setProfile(null)
              return
            }
            setActiveDm('')
            if (room && !roomListOnly) setTab('room')
          }}
        />
      ) : (
        <ChatRoomView
          room={roomListOnly ? '' : room}
          onBack={() => {
            setTab('room')
            if (profile) setProfile(null)
            else setRoomListOnly(true)
          }}
          pendingRoomName={pendingRoomName}
          roomState={roomState}
          onlineUsers={online}
          sending={optimistic}
          unread={roomUnread}
          onRead={markRoomRead}
          onProfile={() => {
            setTab('room')
            setProfile('room')
          }}
          canAdmin={canAdmin}
          canModerate={canModerate}
          canWrite={canWrite}
          hasOlder={hasOlder && timeline.length > 0}
          loadingOlder={loadingOlder}
          status={status}
          error={error}
          pending={pendingOperation}
          pendingBusy={pendingBusy || canonicalBusy}
          timeline={timeline}
          input={input}
          onInput={setInput}
          onSend={send}
          onRetryPending={() => void resolvePending('retry')}
          onDiscardPending={() => void resolvePending('discard')}
          onLeave={requestLeave}
          onOpenDm={handleOpenDm}
          onMutate={mutateRoom}
          onLoadOlder={loadOlder}
        />
      )}
    </div>
  )
}

export default memo(ChatPage)
