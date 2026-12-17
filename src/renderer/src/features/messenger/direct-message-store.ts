import { create } from 'zustand'
import type { ChatIdentityInfo } from '@shared/types'
import type { IpcEventMap } from '@shared/ipc-events'

export interface DmMessage {
  id: string
  localId?: string
  status?: 'sending' | 'failed' | 'uncertain'
  text: string
  ts: number
  self: boolean
}

export interface DmConversation {
  peerKey: string
  name: string
  domain?: string
  unread?: number
  messages: DmMessage[]
}

interface DirectMessageState {
  identityKey: string | null
  conversations: Record<string, DmConversation>
  inboxRequested: boolean
  requestInbox: () => void
  consumeInbox: () => void
  markRead: (peerKey: string) => void
  receive: (message: IpcEventMap['chat:dm'][0]) => void
  beginSend: (peerKey: string, text: string, retryId?: string) => string | null
  finishSend: (peerKey: string, localId: string, result: { id: string; ts?: number } | 'failed' | 'uncertain') => void
  open: (identity: ChatIdentityInfo, peerKey: string) => string
  remove: (peerKey: string) => void
  setIdentity: (identityKey: string) => void
}

function withMessage(conversation: DmConversation, message: DmMessage): DmConversation {
  if (message.id && conversation.messages.some((item) => item.id === message.id)) {
    return conversation
  }
  if (message.self && !message.status) {
    const candidates = conversation.messages.filter(
      (item) => (item.status === 'sending' || item.status === 'uncertain') && item.text === message.text
    )
    if (candidates.length > 1) return conversation
    if (candidates.length === 1) {
      const pending = candidates[0]
      return {
        ...conversation,
        messages: conversation.messages.map((item) =>
          item === pending ? { ...message, localId: pending.localId } : item
        ),
      }
    }
  }
  return { ...conversation, messages: [...conversation.messages, message].slice(-500) }
}

export function unreadTotal(state: DirectMessageState): number {
  return Object.values(state.conversations).reduce((sum, dm) => sum + (dm.unread ?? 0), 0)
}

export const useDirectMessageStore = create<DirectMessageState>()((set, get) => ({
  identityKey: null,
  conversations: {},
  inboxRequested: false,
  requestInbox: () => set({ inboxRequested: true }),
  consumeInbox: () => set({ inboxRequested: false }),
  markRead: (peerKey) =>
    set((state) => {
      const current = state.conversations[peerKey]
      return current?.unread
        ? { conversations: { ...state.conversations, [peerKey]: { ...current, unread: 0 } } }
        : state
    }),
  receive: (message) =>
    set((state) => {
      const peerKey = message.peerKey
      if (!peerKey) return state
      const current = state.conversations[peerKey] ?? { peerKey, name: message.identity.name, messages: [] }
      if (message.id && current.messages.some((item) => item.id === message.id)) return state
      const profile =
        message.direction === 'sent'
          ? current
          : {
              ...current,
              name: message.identity.name,
              domain: message.identity.domain,
              unread: (current.unread ?? 0) + 1,
            }
      const next = withMessage(profile, {
        id: message.id,
        text: message.text,
        ts: message.ts,
        self: message.direction === 'sent',
      })
      return next === current ? state : { conversations: { ...state.conversations, [peerKey]: next } }
    }),
  beginSend: (peerKey, text, retryId) => {
    const { conversations } = get()
    const current = conversations[peerKey]
    if (!current || !text) return null
    const id = retryId ?? crypto.randomUUID()
    const message: DmMessage = { id, localId: id, text, ts: Date.now(), self: true, status: 'sending' }
    let next: DmConversation
    if (retryId) {
      const messages = current.messages.slice()
      const index = messages.findIndex((item) => item.id === retryId && item.status === 'failed' && item.text === text)
      if (index < 0) return null
      messages[index] = { ...messages[index], status: 'sending' }
      next = { ...current, messages }
    } else {
      next = withMessage(current, message)
    }
    set({ conversations: { ...conversations, [peerKey]: next } })
    return id
  },
  finishSend: (peerKey, localId, result) =>
    set((state) => {
      const current = state.conversations[peerKey]
      if (!current) return state
      const index = current.messages.findIndex((item) => item.id === localId && item.status === 'sending')
      if (index < 0) return state
      const messages = current.messages.slice()
      const pending = messages[index]
      if (typeof result === 'string') messages[index] = { ...pending, status: result }
      else if (messages.some((item) => item.id === result.id)) messages.splice(index, 1)
      else messages[index] = { ...pending, id: result.id, ts: result.ts ?? pending.ts, status: undefined }
      return { conversations: { ...state.conversations, [peerKey]: { ...current, messages } } }
    }),
  open: (identity, peerKey) => {
    set((state) => {
      const conversations = { ...state.conversations }
      if (identity.domain) {
        for (const [key, conversation] of Object.entries(conversations)) {
          if (key !== peerKey && conversation.domain === identity.domain) {
            conversations[key] = { ...conversation, name: '#' + key.slice(0, 10), domain: undefined }
          }
        }
      }
      conversations[peerKey] = {
        peerKey,
        name: identity.name,
        domain: identity.domain,
        messages: conversations[peerKey]?.messages ?? [],
        unread: conversations[peerKey]?.unread ?? 0,
      }
      return { conversations }
    })
    return peerKey
  },
  remove: (peerKey) =>
    set((state) => {
      if (!state.conversations[peerKey]) return state
      const conversations = { ...state.conversations }
      delete conversations[peerKey]
      return { conversations }
    }),
  setIdentity: (identityKey) =>
    set((state) => ({
      identityKey,
      conversations: state.identityKey && state.identityKey !== identityKey ? {} : state.conversations,
    })),
}))
