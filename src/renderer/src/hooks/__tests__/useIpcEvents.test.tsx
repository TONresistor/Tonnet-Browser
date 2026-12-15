import { Window } from 'happy-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/i18n', () => ({ default: { t: (key: string) => key } }))

const mocks = vi.hoisted(() => ({
  listeners: new Map<string, (...args: unknown[]) => void>(),
  updateTab: vi.fn(),
  setNavigation: vi.fn(),
  setLoading: vi.fn(),
  setTitle: vi.fn(),
  state: {
    tabs: [
      {
        id: 'tab-1',
        url: 'http://first.ton',
        history: ['http://first.ton'],
        historyIndex: 0,
      },
    ],
    activeTabId: 'tab-1' as string | null,
    updateTab: vi.fn(),
  },
}))

vi.mock('@/stores/browser', () => ({
  useBrowserStore: {
    getState: () => ({
      setNavigation: mocks.setNavigation,
      setLoading: mocks.setLoading,
      setTitle: mocks.setTitle,
    }),
  },
}))

vi.mock('@/stores/tabs', () => ({
  useTabsStore: {
    getState: () => mocks.state,
  },
}))

vi.mock('@/features/browser/client', () => ({
  browserClient: {
    on: vi.fn((channel: string, listener: (...args: unknown[]) => void) => {
      mocks.listeners.set(channel, listener)
      return () => mocks.listeners.delete(channel)
    }),
  },
}))

import { useIpcEvents } from '../useIpcEvents'

let unmount: (() => Promise<void>) | undefined

async function mount() {
  const React = await import('react')
  const { act } = React
  const { createRoot } = await import('react-dom/client')
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  const Harness = () => {
    useIpcEvents(mocks.updateTab as never)
    return null
  }
  await act(async () => root.render(React.createElement(Harness)))
  unmount = async () => {
    await act(async () => root.unmount())
    container.remove()
  }
}

describe('useIpcEvents', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.listeners.clear()
    mocks.state.activeTabId = 'tab-1'
    mocks.state.tabs = [{ id: 'tab-1', url: 'http://first.ton', history: ['http://first.ton'], historyIndex: 0 }]
    const browser = new Window({ url: 'http://localhost' })
    vi.stubGlobal('window', browser)
    vi.stubGlobal('document', browser.document)
    vi.stubGlobal('navigator', browser.navigator)
    vi.stubGlobal('Node', browser.Node)
    vi.stubGlobal('Element', browser.Element)
    vi.stubGlobal('HTMLElement', browser.HTMLElement)
    vi.stubGlobal('Event', browser.Event)
    vi.stubGlobal('MutationObserver', browser.MutationObserver)
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  })

  afterEach(async () => {
    await unmount?.()
    unmount = undefined
    vi.unstubAllGlobals()
  })

  it('keeps the previous page reachable after following a cross-domain link', async () => {
    await mount()
    mocks.listeners.get('tab:history-reset')?.('tab-1', 'http://second.ton/page')

    expect(mocks.state.updateTab).toHaveBeenCalledWith('tab-1', {
      url: 'http://second.ton/page',
      history: ['http://first.ton', 'http://second.ton/page'],
      historyIndex: 1,
      nativeFloor: 0,
      pendingNative: 'visit',
      canGoBack: true,
      canGoForward: false,
      legacyStorageHistory: false,
      nativeCanGoBack: false,
      nativeCanGoForward: false,
    })
    expect(mocks.setNavigation).toHaveBeenCalledWith('http://second.ton/page', true, false)
  })

  it('drops the cross-domain forward entry when a new link branches off after Back', async () => {
    await mount()
    mocks.state.tabs[0].history.push('http://second.ton')
    mocks.listeners.get('page:navigate')?.({
      tabId: 'tab-1',
      url: 'http://first.ton/new',
      canGoBack: true,
      canGoForward: false,
    })
    expect(mocks.updateTab).toHaveBeenCalledWith(
      'tab-1',
      expect.objectContaining({
        history: ['http://first.ton', 'http://first.ton/new'],
        canGoBack: true,
        canGoForward: false,
      })
    )
  })

  it('updates a background tab without changing active chrome', async () => {
    await mount()
    mocks.state.activeTabId = 'tab-2'
    mocks.listeners.get('page:navigate')?.({
      tabId: 'tab-1',
      url: 'http://first.ton/new',
      canGoBack: true,
      canGoForward: false,
    })
    mocks.listeners.get('page:loading')?.(true, 'tab-1')
    mocks.listeners.get('page:title')?.('Background', 'tab-1')
    expect(mocks.updateTab).toHaveBeenCalledTimes(3)
    expect(mocks.setNavigation).not.toHaveBeenCalled()
    expect(mocks.setLoading).not.toHaveBeenCalled()
    expect(mocks.setTitle).not.toHaveBeenCalled()
  })

  it.each(['closed', 'ton://settings', 'ton://storage/browse/bag'])('ignores stale page events for %s', async (url) => {
    await mount()
    if (url === 'closed') mocks.state.tabs = []
    else mocks.state.tabs[0].url = url
    mocks.listeners.get('tab:history-reset')?.('tab-1', 'http://old.ton')
    mocks.listeners.get('page:navigate')?.({
      tabId: 'tab-1',
      url: 'http://old.ton',
      canGoBack: true,
      canGoForward: false,
    })
    mocks.listeners.get('page:loading')?.(true, 'tab-1')
    mocks.listeners.get('page:title')?.('Old', 'tab-1')
    mocks.listeners.get('page:favicon')?.('data:image/png;base64,AAA', 'tab-1')
    expect(mocks.updateTab).not.toHaveBeenCalled()
    expect(mocks.state.updateTab).not.toHaveBeenCalled()
    expect(mocks.setNavigation).not.toHaveBeenCalled()
    expect(mocks.setLoading).not.toHaveBeenCalled()
    expect(mocks.setTitle).not.toHaveBeenCalled()
  })

  it('still publishes active native Storage file loading', async () => {
    await mount()
    mocks.state.tabs[0].url = 'ton://storage/file/bag/file.pdf'
    mocks.listeners.get('page:loading')?.(true, 'tab-1')
    expect(mocks.setLoading).toHaveBeenCalledWith(true)
  })
})
