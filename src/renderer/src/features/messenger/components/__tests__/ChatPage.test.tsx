// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '@/i18n'
import ChatPage from '../ChatPage'
import { useMessengerRuntime } from '../../useMessengerRuntime'
import { useDirectMessageStore } from '../../direct-message-store'

const qr = vi.hoisted(() => ({ toDataURL: vi.fn().mockResolvedValue('data:image/png;base64,cXI=') }))
vi.mock('qrcode', () => ({ default: qr }))

vi.mock('electron-log/renderer', () => ({
  default: {
    scope: () => ({
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      debug: vi.fn(),
    }),
  },
}))

const listeners = new Map<string, Set<(...args: any[]) => void>>()
const ROOM = 'Q'.repeat(43)
const ROOM_STATE = {
  roomId: ROOM,
  name: 'Community',
  description: 'Persistent room',
  writePolicy: 'everyone',
  admins: [],
  moderators: [],
  pinnedMessages: [],
  banned: [],
  revisionSeqno: 0,
  latestSeqno: 0,
}
const ROOM_CONNECTION = { nodeRole: 'sequencer' as const }
const ROOM_PRESENCE = { roomId: ROOM, onlineUsers: 1 }
const PENDING = {
  room: ROOM,
  eventId: 'P'.repeat(43),
  status: 'uncertain' as const,
  ts: 1_788_553_280_000,
  kind: 'message' as const,
  summary: 'original pending message',
  text: 'original pending message',
}
const RECOVERED = {
  room: ROOM,
  eventId: PENDING.eventId,
  seqno: 1,
  ts: 1_788_553_280_000,
  actorKey: 'a'.repeat(43),
  kind: 'message' as const,
  messageId: '1',
  nick: 'Alice',
  text: 'original pending message',
  self: true,
  identity: { tier: 'identity' as const, name: 'Alice' },
}

const mockElectron = {
  chat: {
    connect: vi.fn().mockResolvedValue({
      connected: true,
      room: ROOM,
      via: 'dht',
      state: ROOM_STATE,
      connection: ROOM_CONNECTION,
      presence: ROOM_PRESENCE,
      timeline: { items: [], hasMore: false },
      pending: null,
    }),
    send: vi.fn(),
    resolve: vi.fn(),
    dmResolve: vi.fn(),
    dmSend: vi.fn(),
    mutate: vi.fn(),
    pending: vi.fn().mockResolvedValue({ pending: null }),
    retryPending: vi.fn().mockResolvedValue({ item: RECOVERED }),
    discardPending: vi.fn().mockResolvedValue({ discarded: true }),
    timelineBefore: vi.fn().mockResolvedValue({ items: [], hasMore: false }),
    disconnect: vi.fn().mockResolvedValue({ disconnected: true }),
    leave: vi.fn().mockResolvedValue({ left: true }),
    identity: vi.fn().mockResolvedValue({
      identityKey: 'a'.repeat(43),
      name: '',
    }),
    linkIdentity: vi.fn(),
    claimDomain: vi.fn(),
    prepareDomainLink: vi.fn(),
    openDomainLink: vi.fn().mockResolvedValue({ opened: true }),
    clearDomain: vi.fn(),
    detectDomains: vi.fn(),
    resetIdentity: vi.fn(),
  },
  on: vi.fn((channel: string, callback: (...args: any[]) => void) => {
    const set = listeners.get(channel) ?? new Set()
    set.add(callback)
    listeners.set(channel, set)
    return () => {
      set.delete(callback)
    }
  }),
}

function Application({ showChat = true }: { showChat?: boolean }) {
  useMessengerRuntime()
  return showChat ? <ChatPage /> : null
}

async function changeInput(input: HTMLInputElement | HTMLTextAreaElement, value: string): Promise<void> {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')?.set?.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

describe('ChatPage', () => {
  let container: HTMLDivElement
  let root: Root | null

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    useDirectMessageStore.setState({ conversations: {}, identityKey: null })
    vi.clearAllMocks()
    mockElectron.chat.resolve.mockReset()
    mockElectron.chat.claimDomain.mockReset()
    listeners.clear()
    localStorage.clear()
    localStorage.setItem('groupchat.rooms', JSON.stringify([{ room: ROOM }]))
    Object.defineProperty(window, 'electron', {
      configurable: true,
      value: mockElectron,
    })
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    if (root) {
      act(() => {
        root?.unmount()
      })
      root = null
    }
    container.remove()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('disconnects the active chat session when unmounted', async () => {
    await act(async () => {
      root?.render(<ChatPage />)
    })

    const row = container.querySelector('[role="option"]') as HTMLElement
    expect(row).toBeTruthy()

    await act(async () => {
      row.click()
    })

    expect(mockElectron.chat.connect).toHaveBeenCalledWith(ROOM, undefined)
    expect(container.textContent).toContain('connected')
    mockElectron.chat.disconnect.mockClear()

    await act(async () => {
      root?.unmount()
    })
    root = null

    expect(mockElectron.chat.disconnect).toHaveBeenCalledTimes(1)
    expect(mockElectron.chat.leave).not.toHaveBeenCalled()
  })

  it('shows a connection error when chat.connect rejects', async () => {
    mockElectron.chat.connect.mockRejectedValueOnce(new Error('Bridge not connected'))

    await act(async () => {
      root?.render(<ChatPage />)
    })

    const row = container.querySelector('[role="option"]') as HTMLElement
    await act(async () => {
      row.click()
    })

    expect(container.textContent).toContain('Bridge not connected')
    expect(container.textContent).not.toContain('Connecting to the room')
  })

  describe('Messenger profile', () => {
    const txUrl = `ton://transfer/${'E'.repeat(48)}?bin=abc&amount=20000000`
    const button = (label: string) =>
      Array.from(container.querySelectorAll('button')).find(
        (element) => (element.getAttribute('aria-label') ?? element.textContent) === label
      )!
    const submitName = () =>
      act(async () => {
        container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
      })
    beforeEach(() => {
      mockElectron.chat.resolve.mockImplementation(async (domain: string) => ({ domain }))
      mockElectron.chat.prepareDomainLink.mockReset().mockImplementation(async (domain: string) => ({
        domain,
        category: 'msg_id',
        key: 'a'.repeat(43),
        owner: 'owner',
        txUrl,
      }))
    })

    it('checks an existing record without preparing a transaction', async () => {
      const domain = 'alice.ton'
      const identity = { identityKey: 'a'.repeat(43), name: '', domain }
      mockElectron.chat.resolve
        .mockResolvedValueOnce({ domain, peerKey: 'b'.repeat(43) })
        .mockResolvedValueOnce({ domain, peerKey: identity.identityKey })
      mockElectron.chat.claimDomain.mockResolvedValueOnce({ ok: true, identity })
      await act(async () => root?.render(<ChatPage />))
      await act(async () => button('Profile').click())
      await act(async () => button('Link a TON name').click())
      await changeInput(container.querySelector('[aria-label="TON name"]')!, domain)
      await submitName()
      expect(container.querySelector('[role="alert"]')?.textContent).toContain('different Messenger key')
      expect(mockElectron.chat.claimDomain).not.toHaveBeenCalled()
      await submitName()
      expect(mockElectron.chat.prepareDomainLink).not.toHaveBeenCalled()
      await act(async () => button('Linked name').click())
      expect(container.querySelector('[role="alertdialog"]')?.textContent).toContain(domain)
      await act(async () => button('Cancel').click())
      expect(mockElectron.chat.clearDomain).not.toHaveBeenCalled()
    })

    it('shows manual DNS instructions only on request and copies category and value separately', async () => {
      const writeText = vi.fn().mockResolvedValue(undefined)
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
      await act(async () => root?.render(<ChatPage />))
      await act(async () => button('Profile').click())
      const copy = container.querySelector<HTMLButtonElement>('[aria-label="Copy public key"]')!
      expect(Array.from(copy.querySelectorAll('code span'), (part) => part.textContent?.length)).toEqual([
        4, 4, 6, 4, 4, 4, 4, 5, 4, 4,
      ])
      await act(async () => copy.click())
      expect(writeText).toHaveBeenLastCalledWith('a'.repeat(43))
      expect(container.querySelector('[aria-label="TON name"]')).toBeNull()
      await act(async () => button('Link a TON name').click())
      await changeInput(container.querySelector('[aria-label="TON name"]')!, 'alice.ton')
      await submitName()
      expect(button('Copy DNS value').closest('[role="tabpanel"]')?.hasAttribute('hidden')).toBe(true)
      await act(async () => button('Manual').click())
      expect(button('Copy DNS value').closest('[role="tabpanel"]')?.hasAttribute('hidden')).toBe(false)
      expect(container.querySelector('a[href="https://t.me/resistancetoolsbot"]')).toBeNull()
      expect(container.textContent).toContain('Add a new text record.')
      const category = container.querySelector('[aria-label="Copy DNS category"]') as HTMLButtonElement
      const value = container.querySelector('[aria-label="Copy DNS value"]') as HTMLButtonElement
      await act(async () => category.click())
      expect(writeText).toHaveBeenLastCalledWith('msg_id')
      await act(async () => value.click())
      expect(writeText).toHaveBeenLastCalledWith('a'.repeat(43))
      expect(value.title).toBe('Copied')
    })

    it.each(['alice.ton', 'team_member.t.me'])(
      'keeps the %s transaction available until DNS verification succeeds',
      async (domain) => {
        const identity = { identityKey: 'a'.repeat(43), name: '' }
        let resolveVerification!: (value: unknown) => void
        mockElectron.chat.claimDomain.mockReturnValueOnce(
          new Promise((resolve) => {
            resolveVerification = resolve
          })
        )
        mockElectron.chat.claimDomain.mockResolvedValueOnce({ ok: true, identity: { ...identity, domain } })
        const writeText = vi.fn().mockResolvedValue(undefined)
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
        await act(async () => root?.render(<ChatPage />))
        await act(async () => button('Profile').click())
        await act(async () => button('Link a TON name').click())
        await changeInput(container.querySelector('[aria-label="TON name"]')!, ` ${domain.toUpperCase()} `)
        vi.useFakeTimers()
        const verificationStart = Date.now()
        await submitName()
        expect(mockElectron.chat.prepareDomainLink).toHaveBeenCalledWith(domain)
        await vi.waitFor(() => expect(qr.toDataURL).toHaveBeenCalledWith(txUrl, expect.any(Object)))
        expect(mockElectron.chat.claimDomain).not.toHaveBeenCalled()
        expect(container.textContent).not.toContain('Linked')
        await act(async () => button('Copy link').click())
        expect(writeText).toHaveBeenCalledWith(txUrl)
        await act(async () => button('Open in wallet').click())
        expect(mockElectron.chat.openDomainLink).toHaveBeenCalledWith(txUrl)
        await act(async () => button('Manual').click())
        await act(async () => button('QR code').click())
        await act(async () => vi.advanceTimersByTimeAsync(4999 - (Date.now() - verificationStart)))
        expect(mockElectron.chat.claimDomain).not.toHaveBeenCalled()
        await act(async () => vi.advanceTimersByTimeAsync(1))
        expect(mockElectron.chat.claimDomain).toHaveBeenCalledTimes(1)
        await act(async () => vi.advanceTimersByTimeAsync(20_000))
        expect(mockElectron.chat.claimDomain).toHaveBeenCalledTimes(1)
        await act(async () =>
          resolveVerification({ ok: false, reason: 'identity domain does not resolve to this identity', identity })
        )
        expect(container.textContent).toContain('Waiting for confirmation')
        expect(container.querySelector('[role="alert"]')).toBeNull()
        expect(container.querySelector('img[alt="Scan to update the domain DNS record"]')).not.toBeNull()
        await act(async () => vi.advanceTimersByTimeAsync(5000))
        expect(mockElectron.chat.claimDomain).toHaveBeenLastCalledWith(domain)
        expect(button('Linked name')).toBeDefined()
        expect(container.textContent).toContain(domain)
        expect(container.querySelector('img[alt="Scan to update the domain DNS record"]')).toBeNull()
        await act(async () => vi.advanceTimersByTimeAsync(15_000))
        expect(mockElectron.chat.claimDomain).toHaveBeenCalledTimes(2)
      }
    )

    it('bounds manual verification to ten minutes and stops when leaving the flow', async () => {
      mockElectron.chat.claimDomain.mockResolvedValue({
        ok: false,
        reason: 'identity domain does not resolve to this identity',
        identity: { identityKey: 'a'.repeat(43), name: '' },
      })
      await act(async () => root?.render(<ChatPage />))
      await act(async () => button('Profile').click())
      await act(async () => button('Link a TON name').click())
      vi.useFakeTimers()
      await changeInput(container.querySelector('[aria-label="TON name"]')!, 'alice.ton')
      await submitName()
      await act(async () => button('Manual').click())
      await act(async () => vi.advanceTimersByTimeAsync(10 * 60 * 1000))
      expect(button('Retry verification')).toBeDefined()
      const attempts = mockElectron.chat.claimDomain.mock.calls.length
      await act(async () => vi.advanceTimersByTimeAsync(15_000))
      expect(mockElectron.chat.claimDomain).toHaveBeenCalledTimes(attempts)
      await act(async () => button('Retry verification').click())
      await act(async () => vi.advanceTimersByTimeAsync(5000))
      expect(mockElectron.chat.claimDomain).toHaveBeenCalledTimes(attempts + 1)
      await act(async () => button('Back').click())
      expect(container.querySelector<HTMLInputElement>('[aria-label="TON name"]')?.value).toBe('alice.ton')
      await act(async () => button('Profile').click())
      expect(button('Copy public key')).toBeDefined()
      await act(async () => vi.advanceTimersByTimeAsync(15_000))
      expect(mockElectron.chat.claimDomain).toHaveBeenCalledTimes(attempts + 1)
    })

    it('ignores a prepared transaction returned after an identity reset', async () => {
      let resolve!: (value: unknown) => void
      mockElectron.chat.prepareDomainLink.mockReturnValueOnce(
        new Promise((done) => {
          resolve = done
        })
      )
      await act(async () => root?.render(<ChatPage />))
      await act(async () =>
        Array.from(container.querySelectorAll('button'))
          .find((element) => element.textContent === 'Profile')!
          .click()
      )
      await act(async () => button('Link a TON name').click())
      await changeInput(container.querySelector('[aria-label="TON name"]')!, 'alice.ton')
      await submitName()
      await act(async () => {
        for (const listener of listeners.get('chat:identity-changed') ?? [])
          listener({ identityKey: 'b'.repeat(43), name: '' })
      })
      await act(async () => resolve({ domain: 'alice.ton', key: 'a'.repeat(43), txUrl: 'stale transaction' }))
      expect(qr.toDataURL).not.toHaveBeenCalled()
      await act(async () => button('Link a TON name').click())
      expect(container.querySelector('[aria-label="TON name"]')).not.toBeNull()
    })
  })

  it('keeps the TON DNS alias visible while resolving the canonical room', async () => {
    localStorage.setItem('groupchat.rooms', JSON.stringify([{ room: ROOM, alias: 'groupchat.ton' }]))
    let resolveConnect!: (value: Awaited<ReturnType<typeof mockElectron.chat.connect>>) => void
    mockElectron.chat.connect.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveConnect = resolve
      })
    )

    await act(async () => {
      root?.render(<ChatPage />)
    })

    const row = container.querySelector('[role="option"]') as HTMLElement
    await act(async () => {
      row.click()
    })

    expect(container.querySelector('[title="groupchat.ton"]')).toBeTruthy()
    expect(container.querySelector(`[title="${ROOM}"]`)).toBeNull()

    await act(async () => {
      resolveConnect({
        connected: true,
        room: ROOM,
        via: 'dht',
        state: ROOM_STATE,
        connection: ROOM_CONNECTION,
        presence: ROOM_PRESENCE,
        timeline: { items: [], hasMore: false },
        pending: null,
      })
    })

    expect(container.querySelector('[title="Community"]')).toBeTruthy()
    expect(mockElectron.chat.connect).toHaveBeenCalledOnce()
  })

  it('does not rejoin after canonicalizing a DNS-only favorite', async () => {
    localStorage.setItem('groupchat.rooms', JSON.stringify([{ room: 'community.ton' }]))
    await act(async () => {
      root?.render(<ChatPage />)
    })
    await act(async () => {
      ;(container.querySelector('[role="option"]') as HTMLElement).click()
    })
    expect(mockElectron.chat.connect).toHaveBeenCalledOnce()
    expect(mockElectron.chat.connect).toHaveBeenCalledWith('community.ton', undefined)
    expect(container.textContent).toContain('connected')
    expect(JSON.parse(localStorage.getItem('messenger.rooms.v1')!)).toEqual([
      expect.objectContaining({ room: ROOM, alias: 'community.ton' }),
    ])
  })

  it('ignores a late join after switching to another room', async () => {
    const other = 'R'.repeat(43)
    localStorage.setItem('groupchat.rooms', JSON.stringify([{ room: ROOM }, { room: other }]))
    let completeFirst!: (value: unknown) => void
    mockElectron.chat.connect.mockReturnValueOnce(
      new Promise((resolve) => {
        completeFirst = resolve
      })
    )
    mockElectron.chat.connect.mockResolvedValueOnce({
      connected: true,
      room: other,
      via: 'dht',
      state: { ...ROOM_STATE, roomId: other, name: 'Second room' },
      connection: ROOM_CONNECTION,
      presence: { ...ROOM_PRESENCE, roomId: other },
      timeline: { items: [], hasMore: false },
      pending: null,
    })
    await act(async () => {
      root?.render(<ChatPage />)
    })
    const rows = container.querySelectorAll('[role="option"]')
    await act(async () => {
      ;(rows[0] as HTMLElement).click()
    })
    await act(async () => {
      ;(rows[1] as HTMLElement).click()
    })
    await act(async () => {
      completeFirst({
        connected: true,
        room: ROOM,
        via: 'dht',
        state: ROOM_STATE,
        connection: ROOM_CONNECTION,
        presence: ROOM_PRESENCE,
        timeline: { items: [], hasMore: false },
        pending: null,
      })
    })
    expect(container.querySelector('[role="option"][aria-selected="true"]')?.textContent).toContain('Second room')
    expect(mockElectron.chat.connect).toHaveBeenCalledTimes(2)
    expect(mockElectron.chat.leave).not.toHaveBeenCalled()
  })

  it('opens live room details for regular members and confirms leaving', async () => {
    const click = async (selector: string) => act(async () => container.querySelector<HTMLElement>(selector)!.click())
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    await act(async () => root?.render(<ChatPage />))
    await click('[role=option]')
    await click('[aria-label="Back to rooms"]')
    expect(container.textContent).toContain('No room open')
    await click('[role=option]')
    expect(mockElectron.chat.connect).toHaveBeenCalledTimes(1)
    await click('[aria-label="Open room profile"]')
    expect(container.textContent).toContain(ROOM_STATE.description)
    await click('[aria-label="Copy public key"]')
    expect(writeText).toHaveBeenCalledWith(ROOM)
    await act(async () => {
      for (const listener of listeners.get('chat:room-state') ?? [])
        listener({ ...ROOM_STATE, writePolicy: 'admins', moderators: ['x'.repeat(43)] })
    })
    expect(container.textContent).toContain('Admins only')
    await click('details:last-child summary')
    await click('details:last-child button')
    expect(writeText).toHaveBeenLastCalledWith('x'.repeat(43))
    await click('.messenger-profile button:last-child.text-destructive')
    await click('[role=alertdialog] button')
    expect(mockElectron.chat.leave).not.toHaveBeenCalled()
    await click('[aria-label="Leave room"]')
    await click('[role=alertdialog] button.bg-destructive')
    expect(mockElectron.chat.leave).toHaveBeenCalledExactlyOnceWith(ROOM)
  })

  it('updates node-local presence independently from room state', async () => {
    await act(async () => {
      root?.render(<ChatPage />)
    })
    const row = container.querySelector('[role="option"]') as HTMLElement
    await act(async () => {
      row.click()
    })
    expect(container.textContent).toContain('1 online')

    await act(async () => {
      for (const listener of listeners.get('chat:room-presence') ?? []) {
        listener({ roomId: ROOM, onlineUsers: 4 })
      }
    })
    expect(container.textContent).toContain('4 online')
  })

  it.each(['Search messages', 'Close search', 'Room administration', 'Back to rooms', 'Open pinned messages'])(
    'restores the room timeline after closing search via %s',
    async (closeLabel) => {
      const item = (id: string, text: string) => ({
        ...RECOVERED,
        eventId: id.repeat(43),
        seqno: Number(id),
        messageId: id,
        text,
      })
      mockElectron.chat.connect.mockResolvedValueOnce({
        connected: true,
        room: ROOM,
        via: 'dht',
        state: { ...ROOM_STATE, admins: [RECOVERED.actorKey], pinnedMessages: ['2'] },
        connection: ROOM_CONNECTION,
        presence: ROOM_PRESENCE,
        timeline: {
          items: [item('1', 'Find this message'), item('2', 'Another message')],
          hasMore: false,
        },
        pending: null,
      })

      const click = (selector: string) => act(async () => container.querySelector<HTMLElement>(selector)!.click())
      const search = () => container.querySelector<HTMLInputElement>('input[aria-label="Search messages"]')
      const visibleMessages = () =>
        Array.from(container.querySelectorAll<HTMLElement>('[data-message-id]'), (node) => node.dataset.messageId)

      await act(async () => root?.render(<ChatPage />))
      await click('[role="option"]')
      expect(visibleMessages()).toEqual(['1', '2'])
      await click('button[aria-label="Search messages"]')
      await changeInput(search()!, 'find')
      expect(visibleMessages()).toEqual(['1'])

      await click(`button[aria-label="${closeLabel}"]`)
      expect(search()).toBeNull()
      expect(visibleMessages()).toEqual(['1', '2'])
      await click('button[aria-label="Search messages"]')
      expect(search()?.value).toBe('')
      expect(visibleMessages()).toEqual(['1', '2'])
    }
  )

  it.each([
    { draft: 'Next message', rejectSend: true },
    { draft: '', rejectSend: false },
  ])(
    'shows outgoing DMs immediately and retries in place without replacing the draft ($draft)',
    async ({ draft, rejectSend }) => {
      const peerKey = 'B'.repeat(43)
      useDirectMessageStore.getState().open({ tier: 'identity', name: 'Bob' }, peerKey)
      let failSend!: () => void
      mockElectron.chat.dmSend.mockReturnValueOnce(
        new Promise((resolve, reject) => {
          failSend = () => (rejectSend ? reject(new Error('Relay unavailable')) : resolve({ sent: false }))
        })
      )
      await act(async () => root?.render(<ChatPage />))
      await act(async () =>
        Array.from(container.querySelectorAll('button'))
          .find((b) => b.textContent === 'Messages')!
          .click()
      )
      await act(async () => container.querySelector<HTMLElement>('[role="option"]')!.click())
      const input = container.querySelector<HTMLTextAreaElement>('[aria-label="message"]')!
      await changeInput(input, 'First message')
      await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Send"]')!.click())
      expect(mockElectron.chat.dmSend).toHaveBeenCalledWith(peerKey, 'First message')
      expect(input.value).toBe('')
      expect(container.querySelector('[aria-label="Sending"]')).toBeTruthy()
      expect(container.querySelector('.whitespace-pre-wrap')?.textContent).toBe('First message')
      if (draft) await changeInput(input, draft)
      await act(async () => failSend())
      expect(input.value).toBe(draft)
      const retry = Array.from(container.querySelectorAll('button')).find((button) => button.textContent === 'Retry')
      mockElectron.chat.dmSend.mockResolvedValueOnce({ sent: true, id: 'D'.repeat(43), ts: Date.now() })
      await act(async () => retry!.click())
      expect(mockElectron.chat.dmSend).toHaveBeenCalledTimes(2)
      expect(mockElectron.chat.dmSend).toHaveBeenLastCalledWith(peerKey, 'First message')
      expect(container.querySelector('[aria-label="Sent to relay"]')).toBeTruthy()
      expect(container.querySelectorAll('.whitespace-pre-wrap')).toHaveLength(1)
      expect(input.value).toBe(draft)
    }
  )

  const compose = async (value: string) => {
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="New Chat"]')!.click())
    const input = document.querySelector<HTMLInputElement>('[role="dialog"] input')!
    await changeInput(input, value)
    return input
  }
  const submitChat = () =>
    act(async () => {
      document
        .querySelector<HTMLFormElement>('[role="dialog"] form')!
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
  const activeTab = () => container.querySelector('nav [aria-current="true"]')?.textContent

  it('opens the resolved chat across tabs without an extra lookup or message', async () => {
    localStorage.clear()
    await act(async () => root?.render(<ChatPage />))
    expect(activeTab()).toBe('Room')
    const peerKey = 'c'.repeat(43)
    await compose('alice.t.me')
    expect(mockElectron.chat.resolve).not.toHaveBeenCalled()
    mockElectron.chat.resolve.mockResolvedValueOnce({ domain: 'alice.t.me', peerKey })
    await submitChat()
    expect(activeTab()).toBe('Messages')
    expect(useDirectMessageStore.getState().conversations[peerKey].domain).toBe('alice.t.me')
    expect(mockElectron.chat.connect).not.toHaveBeenCalled()
    await compose('team.ton')
    mockElectron.chat.resolve.mockResolvedValueOnce({ domain: 'team.ton', roomKey: ROOM })
    await submitChat()
    expect(activeTab()).toBe('Room')
    expect(mockElectron.chat.connect).toHaveBeenCalledExactlyOnceWith(ROOM, undefined)
    expect(JSON.parse(localStorage.getItem('messenger.rooms.v1')!)).toMatchObject([{ room: ROOM, alias: 'team.ton' }])
    expect(mockElectron.chat.dmSend).not.toHaveBeenCalled()
  })

  it.each(['dual.ton', ROOM])('waits for an explicit choice when %s can identify both targets', async (value) => {
    localStorage.clear()
    await act(async () => root?.render(<ChatPage />))
    const peerKey = value === ROOM ? ROOM : 'c'.repeat(43)
    await compose(value)
    mockElectron.chat.resolve.mockResolvedValueOnce({
      domain: value === ROOM ? undefined : value,
      roomKey: ROOM,
      peerKey,
    })
    await submitChat()
    expect(mockElectron.chat.connect).not.toHaveBeenCalled()
    expect(useDirectMessageStore.getState().conversations).toEqual({})
    const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'))
    await act(async () => buttons.find((b) => b.textContent === (value === ROOM ? 'Room' : 'Message'))!.click())
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    if (value === ROOM) expect(mockElectron.chat.connect).toHaveBeenCalledWith(ROOM, undefined)
    else expect(useDirectMessageStore.getState().conversations[peerKey].domain).toBe(value)
    expect(mockElectron.chat.resolve).toHaveBeenCalledTimes(1)
  })

  it('keeps missing names in the dialog and ignores stale answers', async () => {
    localStorage.clear()
    await act(async () => root?.render(<ChatPage />))
    const input = await compose('old.ton')
    let finish!: (result: unknown) => void
    mockElectron.chat.resolve.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    await submitChat()
    await changeInput(input, 'empty.ton')
    await act(async () => finish({ roomKey: ROOM }))
    mockElectron.chat.resolve.mockResolvedValueOnce({ domain: 'empty.ton' })
    await submitChat()
    expect(document.querySelector('[role="dialog"] [role="alert"]')?.textContent).toContain('No room or user')
    expect(mockElectron.chat.connect).not.toHaveBeenCalled()
    expect(useDirectMessageStore.getState().conversations).toEqual({})
  })

  it('opens a DM only on explicit lookup, ignores stale replies and separates reassigned names', async () => {
    localStorage.clear()
    await act(async () => root?.render(<ChatPage />))
    await act(async () =>
      Array.from(container.querySelectorAll('button'))
        .find((b) => b.textContent === 'Messages')!
        .click()
    )
    const search = container.querySelector<HTMLInputElement>('[aria-label="Search chats"]')!
    const submit = () =>
      act(async () => {
        search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      })
    let late!: (value: unknown) => void
    mockElectron.chat.dmResolve.mockReturnValueOnce(
      new Promise((resolve) => {
        late = resolve
      })
    )
    await changeInput(search, 'old.ton')
    expect(mockElectron.chat.dmResolve).not.toHaveBeenCalled()
    await submit()
    await changeInput(search, 'alice.ton')
    await act(async () => late({ peerKey: ROOM, domain: 'old.ton' }))
    expect(useDirectMessageStore.getState().conversations).toEqual({})
    const open = async (domain: string, peerKey: string) => {
      await changeInput(search, domain)
      mockElectron.chat.dmResolve.mockResolvedValueOnce({ peerKey, domain })
      await submit()
    }
    await open('alice.t.me', ROOM)
    await open('alice.ton', ROOM)
    expect(Object.keys(useDirectMessageStore.getState().conversations)).toEqual([ROOM])
    const other = 'c'.repeat(43)
    await open('alice.ton', other)
    expect(useDirectMessageStore.getState().conversations[ROOM].domain).toBeUndefined()
    expect(useDirectMessageStore.getState().conversations[other].domain).toBe('alice.ton')
    expect(mockElectron.chat.dmSend).not.toHaveBeenCalled()
  })

  it('preserves received DMs when the Messenger view is unmounted', async () => {
    await act(async () => {
      root?.render(<Application />)
    })
    await act(async () => {
      Array.from(container.querySelectorAll('button'))
        .find((button) => button.textContent?.endsWith('Messages'))!
        .click()
    })
    await act(async () => {
      for (const listener of listeners.get('chat:dm') ?? [])
        listener({
          id: 'D'.repeat(43),
          peerKey: 'B'.repeat(43),
          text: 'private message',
          ts: 1_788_553_280_000,
          direction: 'received',
          identity: { tier: 'identity', name: 'Bob' },
        })
    })
    expect(container.textContent).toContain('Bob')
    await act(async () => {
      root?.render(<Application showChat={false} />)
    })
    expect(listeners.get('chat:dm')?.size).toBe(1)
    await act(async () => {
      for (const listener of listeners.get('chat:dm') ?? [])
        listener({
          id: 'E'.repeat(43),
          peerKey: 'B'.repeat(43),
          text: 'received while browsing',
          ts: 1_788_553_281_000,
          direction: 'received',
          identity: { tier: 'identity', name: 'Bob' },
        })
    })
    await act(async () => {
      root?.render(<Application />)
    })
    await act(async () => {
      Array.from(container.querySelectorAll('button'))
        .find((button) => button.textContent?.endsWith('Messages'))!
        .click()
    })
    expect(container.textContent).toContain('Bob')
    expect(useDirectMessageStore.getState().conversations['B'.repeat(43)].unread).toBe(2)
    expect(
      useDirectMessageStore.getState().conversations['B'.repeat(43)].messages.map((message) => message.text)
    ).toEqual(['private message', 'received while browsing'])
    await act(async () => {
      root?.render(null)
    })
    expect(listeners.get('chat:dm')?.size).toBe(0)
    expect(mockElectron.chat.identity).toHaveBeenCalledTimes(2)
  })

  it('counts each incoming DM once and opens it from the footer without deleting on cancel', async () => {
    await act(async () => root?.render(<Application showChat={false} />))
    const peerKey = 'D'.repeat(43)
    const message = {
      id: 'G'.repeat(43),
      peerKey,
      identity: { tier: 'identity', name: 'Bob' },
      text: 'hello',
      ts: 123,
      direction: 'received',
    }
    await act(async () => {
      for (const listener of listeners.get('chat:dm') ?? []) {
        listener(message)
        listener(message)
      }
      useDirectMessageStore.getState().requestInbox()
      root?.render(<Application />)
    })
    expect(useDirectMessageStore.getState().conversations[peerKey].unread).toBe(1)
    expect(container.querySelector('nav [aria-label="1 unread message"]')).toBeTruthy()
    const click = async (selector: string) => act(async () => container.querySelector<HTMLElement>(selector)!.click())
    await click('[aria-label="Open contact profile"]')
    expect(container.querySelector('.messenger-profile-key')?.textContent).toBe(peerKey)
    await click('.messenger-profile header button')
    await click('[aria-label^="Delete conversation"]')
    await click('[role=alertdialog] button')
    expect(useDirectMessageStore.getState().conversations[peerKey]).toBeDefined()
    await act(async () => useDirectMessageStore.getState().markRead(peerKey))
    expect(container.querySelector('nav [aria-label="1 unread message"]')).toBeNull()
    await click('[aria-label^="Delete conversation"]')
    await click('[role=alertdialog] button.bg-destructive')
    expect(useDirectMessageStore.getState().conversations[peerKey]).toBeUndefined()
  })

  it('receives DMs before opening Messenger and scopes them to the client identity', async () => {
    await act(async () => {
      root?.render(<Application showChat={false} />)
    })
    expect(mockElectron.chat.identity).not.toHaveBeenCalled()
    const changeIdentity = (key: string) => {
      for (const listener of listeners.get('chat:identity-changed') ?? []) listener({ identityKey: key, name: 'Alice' })
    }
    await act(async () => {
      changeIdentity('A'.repeat(43))
      for (const listener of listeners.get('chat:dm') ?? [])
        listener({
          id: 'D'.repeat(43),
          peerKey: 'B'.repeat(43),
          text: 'arrived before opening',
          ts: 1_788_553_280_000,
          direction: 'received',
          identity: { tier: 'identity', name: 'Bob' },
        })
      changeIdentity('A'.repeat(43))
    })
    expect(useDirectMessageStore.getState().conversations['B'.repeat(43)].messages).toHaveLength(1)
    await act(async () => {
      changeIdentity('C'.repeat(43))
    })
    expect(useDirectMessageStore.getState().conversations).toEqual({})
  })

  it('accepts canonical recovery after an alias join fails', async () => {
    localStorage.setItem('groupchat.rooms', JSON.stringify([{ room: 'community.ton' }]))
    mockElectron.chat.connect.mockRejectedValueOnce(new Error('Temporary node failure'))
    await act(async () => {
      root?.render(<ChatPage />)
    })
    await act(async () => {
      ;(container.querySelector('[role="option"]') as HTMLElement).click()
    })
    await act(async () => {
      for (const listener of listeners.get('chat:connection') ?? [])
        listener({
          room: ROOM,
          reference: 'another.ton',
          status: 'connected',
          state: ROOM_STATE,
          connection: ROOM_CONNECTION,
          presence: ROOM_PRESENCE,
          timeline: { items: [], hasMore: false },
          pending: null,
        })
    })
    expect(container.textContent).toContain('Temporary node failure')
    await act(async () => {
      for (const listener of listeners.get('chat:connection') ?? [])
        listener({
          room: ROOM,
          reference: 'community.ton',
          status: 'connected',
          state: ROOM_STATE,
          connection: ROOM_CONNECTION,
          presence: ROOM_PRESENCE,
          timeline: { items: [], hasMore: false },
          pending: null,
        })
    })
    expect(container.textContent).not.toContain('Temporary node failure')
    expect(container.querySelector('[role="option"][aria-selected="true"]')?.textContent).toContain('Community')
    expect(mockElectron.chat.connect).toHaveBeenCalledOnce()
  })

  it('retries an unchanged room selection after resolution fails', async () => {
    mockElectron.chat.connect.mockRejectedValueOnce(new Error('Temporary DNS failure'))
    await act(async () => {
      root?.render(<ChatPage />)
    })
    await act(async () => {
      ;(container.querySelector('[role="option"]') as HTMLElement).click()
    })
    await act(async () => {
      ;(container.querySelector('[role="option"]') as HTMLElement).click()
    })
    expect(mockElectron.chat.connect).toHaveBeenCalledTimes(2)
    expect(container.textContent).not.toContain('Temporary DNS failure')
  })

  it('keeps fully paginated history when a live message arrives', async () => {
    const item = (seqno: number) => ({
      room: ROOM,
      eventId: `event-${seqno}`,
      seqno,
      ts: 1_788_553_280_000,
      actorKey: 'B'.repeat(43),
      kind: 'message',
      messageId: String(seqno),
      nick: 'Bob',
      text: `history-message-${seqno}-end`,
      self: false,
      identity: { tier: 'identity', name: 'Bob' },
    })
    mockElectron.chat.connect.mockResolvedValueOnce({
      connected: true,
      room: ROOM,
      via: 'dht',
      state: ROOM_STATE,
      connection: ROOM_CONNECTION,
      presence: ROOM_PRESENCE,
      timeline: { items: Array.from({ length: 100 }, (_, index) => item(index + 501)), hasMore: true },
      pending: null,
    })
    for (let page = 4; page >= 0; page--)
      mockElectron.chat.timelineBefore.mockResolvedValueOnce({
        items: Array.from({ length: 100 }, (_, index) => item(page * 100 + index + 1)),
        hasMore: page > 0,
      })
    await act(async () => {
      root?.render(<ChatPage />)
    })
    await act(async () => {
      ;(container.querySelector('[role="option"]') as HTMLElement).click()
    })
    for (let page = 0; page < 5; page++) {
      const load = Array.from(container.querySelectorAll('button')).find((button) =>
        button.textContent?.includes('Load older')
      )
      expect(load).toBeTruthy()
      await act(async () => {
        load!.click()
      })
    }
    expect(container.textContent).toContain('history-message-1-end')
    await act(async () => {
      for (const listener of listeners.get('chat:timeline') ?? []) listener(item(601))
    })
    expect(container.textContent).toContain('history-message-1-end')
    expect(container.textContent).toContain('history-message-601-end')
  })

  it('restores a pending operation and retries it without changing the draft', async () => {
    mockElectron.chat.connect.mockResolvedValueOnce({
      connected: true,
      room: ROOM,
      via: 'dht',
      state: ROOM_STATE,
      connection: ROOM_CONNECTION,
      presence: ROOM_PRESENCE,
      timeline: { items: [], hasMore: false },
      pending: PENDING,
    })
    await act(async () => root?.render(<ChatPage />))
    await act(async () => (container.querySelector('[role="option"]') as HTMLElement).click())
    const input = container.querySelector('[aria-label="message"]') as HTMLTextAreaElement
    await changeInput(input, 'new draft')
    expect(container.textContent).toContain('Delivery result unknown')
    expect(container.textContent).toContain(PENDING.summary)

    await act(async () => {
      Array.from(container.querySelectorAll('button'))
        .find((button) => button.textContent?.includes('Retry exact operation'))!
        .click()
    })

    expect(mockElectron.chat.retryPending).toHaveBeenCalledWith(ROOM, PENDING.eventId)
    expect(input.value).toBe('new draft')
    expect(container.textContent).not.toContain('Delivery result unknown')
    expect(container.textContent).toContain(RECOVERED.text)
  })

  it('marks a pending operation committed when its canonical event arrives', async () => {
    mockElectron.chat.connect.mockResolvedValueOnce({
      connected: true,
      room: ROOM,
      via: 'dht',
      state: ROOM_STATE,
      connection: ROOM_CONNECTION,
      presence: ROOM_PRESENCE,
      timeline: { items: [], hasMore: false },
      pending: PENDING,
    })
    await act(async () => root?.render(<ChatPage />))
    await act(async () => (container.querySelector('[role="option"]') as HTMLElement).click())
    await act(async () => {
      for (const listener of listeners.get('chat:timeline') ?? []) listener(RECOVERED)
    })
    expect(container.textContent).toContain('Operation confirmed')
    expect(container.textContent).not.toContain('Delivery result unknown')
  })

  it('does not unfollow the current room while pending recovery exists', async () => {
    mockElectron.chat.connect.mockResolvedValueOnce({
      connected: true,
      room: ROOM,
      via: 'dht',
      state: ROOM_STATE,
      connection: ROOM_CONNECTION,
      presence: ROOM_PRESENCE,
      timeline: { items: [], hasMore: false },
      pending: PENDING,
    })
    await act(async () => root?.render(<ChatPage />))
    await act(async () => (container.querySelector('[role="option"]') as HTMLElement).click())
    await act(async () => {
      ;(container.querySelector('[aria-label^="Unfollow"]') as HTMLElement).click()
    })
    expect(mockElectron.chat.leave).not.toHaveBeenCalled()
    expect(container.textContent).toContain('Resolve the pending operation before unfollowing this room.')
    expect(container.querySelector('[role="option"]')).toBeTruthy()
  })

  it('requires confirmation before discarding pending tracking and preserves the draft', async () => {
    mockElectron.chat.connect.mockResolvedValueOnce({
      connected: true,
      room: ROOM,
      via: 'dht',
      state: ROOM_STATE,
      connection: ROOM_CONNECTION,
      presence: ROOM_PRESENCE,
      timeline: { items: [], hasMore: false },
      pending: PENDING,
    })
    await act(async () => root?.render(<ChatPage />))
    await act(async () => (container.querySelector('[role="option"]') as HTMLElement).click())
    const input = container.querySelector('[aria-label="message"]') as HTMLTextAreaElement
    await changeInput(input, 'draft kept during discard')

    await act(async () => {
      Array.from(container.querySelectorAll('button'))
        .find((button) => button.textContent?.includes('Discard tracking'))!
        .click()
    })
    expect(mockElectron.chat.discardPending).not.toHaveBeenCalled()
    expect(container.textContent).toContain('This does not cancel a possible commit.')

    await act(async () => {
      Array.from(container.querySelectorAll('button'))
        .find((button) => button.textContent?.includes('Confirm discard'))!
        .click()
    })
    expect(mockElectron.chat.discardPending).toHaveBeenCalledWith(ROOM, PENDING.eventId)
    expect(input.value).toBe('draft kept during discard')
    expect(container.textContent).not.toContain('Delivery result unknown')
  })

  it('loads pending recovery after an uncertain send without overwriting newer typing', async () => {
    let rejectSend!: (reason: Error) => void
    mockElectron.chat.send.mockReturnValueOnce(
      new Promise((_, reject) => {
        rejectSend = reject
      })
    )
    mockElectron.chat.pending.mockResolvedValueOnce({ pending: PENDING })
    await act(async () => root?.render(<ChatPage />))
    await act(async () => (container.querySelector('[role="option"]') as HTMLElement).click())
    const input = container.querySelector('[aria-label="message"]') as HTMLTextAreaElement
    await changeInput(input, 'original pending message')
    await act(async () => {
      ;(container.querySelector('[aria-label="Send"]') as HTMLElement).click()
    })
    await changeInput(input, 'newer draft')
    await act(async () => rejectSend(new Error('Delivery outcome is unknown')))

    expect(mockElectron.chat.pending).toHaveBeenCalledWith(ROOM)
    expect(input.value).toBe('newer draft')
    expect(container.textContent).toContain('Delivery result unknown')
  })

  it('does not show a previous room send error after a delayed pending refresh', async () => {
    const otherRoom = 'R'.repeat(43)
    localStorage.setItem('groupchat.rooms', JSON.stringify([{ room: ROOM }, { room: otherRoom }]))
    let resolvePending!: (value: { pending: null }) => void
    mockElectron.chat.pending.mockReturnValueOnce(
      new Promise((resolve) => {
        resolvePending = resolve
      })
    )
    mockElectron.chat.send.mockRejectedValueOnce(new Error('Previous room send failed'))
    await act(async () => root?.render(<ChatPage />))
    await act(async () => (container.querySelectorAll('[role="option"]')[0] as HTMLElement).click())
    await changeInput(container.querySelector('[aria-label="message"]')!, 'hello')
    await act(async () => (container.querySelector('[aria-label="Send"]') as HTMLButtonElement).click())
    expect(mockElectron.chat.pending).toHaveBeenCalledWith(ROOM)
    mockElectron.chat.connect.mockResolvedValueOnce({
      connected: true,
      room: otherRoom,
      via: 'dht',
      state: { ...ROOM_STATE, roomId: otherRoom },
      connection: ROOM_CONNECTION,
      presence: { ...ROOM_PRESENCE, roomId: otherRoom },
      timeline: { items: [], hasMore: false },
      pending: null,
    })
    await act(async () => (container.querySelectorAll('[role="option"]')[1] as HTMLElement).click())
    await act(async () => resolvePending({ pending: null }))
    expect(container.textContent).not.toContain('Previous room send failed')
  })

  it('serializes canonical actions while preserving typing during an in-flight send', async () => {
    let resolveSend!: (value: { sent: true; item: typeof RECOVERED }) => void
    mockElectron.chat.send.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveSend = resolve
      })
    )
    await act(async () => root?.render(<ChatPage />))
    await act(async () => (container.querySelector('[role="option"]') as HTMLElement).click())
    const input = container.querySelector('[aria-label="message"]') as HTMLTextAreaElement
    await changeInput(input, 'first')
    const newline = new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true, cancelable: true })
    input.dispatchEvent(newline)
    expect(newline.defaultPrevented).toBe(false)
    expect(mockElectron.chat.send).not.toHaveBeenCalled()
    await changeInput(input, 'first message')
    await act(async () => {
      ;(container.querySelector('[aria-label="Send"]') as HTMLButtonElement).click()
    })
    expect(container.querySelector('[aria-label="Sending"]')).toBeTruthy()
    expect(container.querySelector('.whitespace-pre-wrap')?.textContent).toBe('first message')
    await changeInput(input, 'newer draft')
    await act(async () => {
      ;(container.querySelector('[aria-label="Send"]') as HTMLButtonElement).click()
      ;(container.querySelector('[aria-label="Leave room"]') as HTMLButtonElement).click()
      ;(container.querySelector('[aria-label^="Unfollow"]') as HTMLButtonElement).click()
    })
    expect(mockElectron.chat.send).toHaveBeenCalledTimes(1)
    expect(mockElectron.chat.leave).not.toHaveBeenCalled()

    const item = { ...RECOVERED, text: 'first message' }
    await act(async () => {
      for (const listener of listeners.get('chat:timeline') ?? []) listener(item)
    })
    expect(container.querySelectorAll('[data-event]')).toHaveLength(1)
    await act(async () => resolveSend({ sent: true, item }))
    expect(container.querySelectorAll('[data-event]')).toHaveLength(1)
    expect(container.querySelector('[aria-label="Sending"]')).toBeNull()
    expect(input.value).toBe('newer draft')
  })
})
