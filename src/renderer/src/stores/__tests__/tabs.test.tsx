// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { useTabsStore, getInternalPageTitle } from '../tabs'
import { historyAfterPageNavigation, historyAfterViewReset } from '@/features/browser/tab-history'

// Mock electron-log before any imports that use it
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

// Mock i18next
vi.mock('@/i18n', () => ({
  default: {
    t: (key: string) => {
      const translations: Record<string, string> = {
        'tabs.newTab': 'New Tab',
        'storage.title': 'TON Storage',
        title: 'Settings',
        appName: 'TON Browser',
      }
      return translations[key] ?? key
    },
  },
}))

// Mock window.electron IPC
const mockElectron = {
  tabs: {
    create: vi.fn().mockResolvedValue({ success: true }),
    close: vi.fn().mockResolvedValue(undefined),
    switch: vi.fn().mockResolvedValue(undefined),
  },
  navigate: vi.fn().mockResolvedValue({ success: true }),
  goBack: vi.fn().mockResolvedValue({ success: true }),
  goForward: vi.fn().mockResolvedValue({ success: true }),
  settings: {
    get: vi.fn().mockResolvedValue({ homepage: 'ton://start' }),
  },
  view: {
    hide: vi.fn().mockResolvedValue(undefined),
    show: vi.fn().mockResolvedValue(undefined),
  },
}

vi.stubGlobal('window', {
  ...globalThis.window,
  electron: mockElectron,
})

// Mock crypto.randomUUID — IDs must differ in the first 7 chars after dash removal
let uuidCounter = 0
vi.stubGlobal('crypto', {
  randomUUID: () => {
    const n = ++uuidCounter
    // Produce a UUID where the first 7 non-dash chars are unique per call
    return `${String(n).padStart(7, '0')}0-0000-0000-0000-000000000000`
  },
})

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

// Mock useBrowserStore
const browserStateMocks = vi.hoisted(() => ({ setNavigation: vi.fn(), setTitle: vi.fn(), setLoading: vi.fn() }))
vi.mock('../browser', () => ({
  useBrowserStore: {
    getState: () => browserStateMocks,
  },
}))

const preferencesState = vi.hoisted(() => ({ saved: { homepage: 'ton://start' }, draft: { homepage: 'ton://start' } }))
vi.mock('@/features/settings/preferences-store', () => ({
  usePreferencesStore: {
    getState: () => preferencesState,
  },
}))

beforeEach(() => {
  uuidCounter = 0
  preferencesState.saved.homepage = 'ton://start'
  preferencesState.draft.homepage = 'ton://start'
  vi.clearAllMocks()
  mockElectron.navigate.mockReset().mockResolvedValue({ success: true })
  // Reset store state
  useTabsStore.setState({
    tabs: [],
    activeTabId: null,
    closedTabs: [],
  })
})

describe('getInternalPageTitle', () => {
  it('returns translated title for ton://start', () => {
    expect(getInternalPageTitle('ton://start')).toBe('New Tab')
  })

  it('returns translated title for ton://storage', () => {
    expect(getInternalPageTitle('ton://storage')).toBe('TON Storage')
  })

  it('returns translated title for ton://settings', () => {
    expect(getInternalPageTitle('ton://settings')).toBe('Settings')
  })

  it('returns app name for unknown ton:// pages', () => {
    expect(getInternalPageTitle('ton://unknown')).toBe('TON Browser')
  })

  it('returns null for non-internal URLs', () => {
    expect(getInternalPageTitle('http://example.ton')).toBeNull()
    expect(getInternalPageTitle('https://example.com')).toBeNull()
  })
})

describe('tabs store', () => {
  it.each(['ton://start', 'ton://storage', 'http://example.ton/home'])(
    'opens the saved homepage %s in the active tab',
    async (homepage) => {
      await useTabsStore.getState().addTab('ton://settings')
      const { activeTabId } = useTabsStore.getState()
      preferencesState.saved.homepage = homepage
      preferencesState.draft.homepage = 'http://unsaved.ton/'

      await useTabsStore.getState().goHome()

      expect(mockElectron.navigate).toHaveBeenCalledWith(homepage, activeTabId)
      expect(useTabsStore.getState().tabs).toMatchObject([{ id: activeTabId, url: homepage }])
    }
  )

  it('clears loading on internal navigation and restores it if navigation fails', async () => {
    await useTabsStore.getState().addTab('http://loading.ton')
    const id = useTabsStore.getState().activeTabId!
    useTabsStore.getState().updateTab(id, { isLoading: true })
    mockElectron.navigate.mockResolvedValueOnce({ success: false })
    await useTabsStore.getState().navigateActiveTab('ton://settings')
    expect(useTabsStore.getState().tabs[0].isLoading).toBe(true)
    expect(browserStateMocks.setLoading).toHaveBeenLastCalledWith(true)
    await useTabsStore.getState().navigateActiveTab('ton://settings')
    expect(useTabsStore.getState().tabs[0].isLoading).toBe(false)
    expect(browserStateMocks.setLoading).toHaveBeenLastCalledWith(false)
  })

  describe('addTab', () => {
    it('adds a new tab with the given URL', async () => {
      await useTabsStore.getState().addTab('http://example.ton')

      const { tabs, activeTabId } = useTabsStore.getState()
      expect(tabs).toHaveLength(1)
      expect(tabs[0].url).toBe('http://example.ton')
      expect(activeTabId).toBe(tabs[0].id)
    })

    it('uses homepage when no URL is provided', async () => {
      await useTabsStore.getState().addTab()

      const { tabs } = useTabsStore.getState()
      expect(tabs).toHaveLength(1)
      expect(tabs[0].url).toBe('ton://start')
      expect(mockElectron.navigate).not.toHaveBeenCalled()
    })

    it('initializes tab history with the initial URL', async () => {
      await useTabsStore.getState().addTab('http://example.ton')

      const tab = useTabsStore.getState().tabs[0]
      expect(tab.history).toEqual(['http://example.ton'])
      expect(tab.historyIndex).toBe(0)
    })

    it('sets canGoBack and canGoForward to false for new tabs', async () => {
      await useTabsStore.getState().addTab('http://example.ton')

      const tab = useTabsStore.getState().tabs[0]
      expect(tab.canGoBack).toBe(false)
      expect(tab.canGoForward).toBe(false)
    })

    it('creates the tab in main without a second navigate IPC', async () => {
      await useTabsStore.getState().addTab('http://example.ton')

      const tab = useTabsStore.getState().tabs[0]
      expect(mockElectron.tabs.create).toHaveBeenCalledWith(tab.id, 'http://example.ton')
      expect(mockElectron.navigate).not.toHaveBeenCalled()
    })

    it('restores the previous tab when main rejects creation', async () => {
      await useTabsStore.getState().addTab('http://first.ton')
      const previous = useTabsStore.getState().tabs[0]
      mockElectron.tabs.create.mockResolvedValueOnce({ success: false })

      await useTabsStore.getState().addTab('file:///tmp/private.txt')

      expect(useTabsStore.getState().tabs).toEqual([previous])
      expect(useTabsStore.getState().activeTabId).toBe(previous.id)
      expect(browserStateMocks.setNavigation).toHaveBeenLastCalledWith(previous.url, false, false)
      expect(browserStateMocks.setTitle).toHaveBeenLastCalledWith(previous.title)
      expect(mockElectron.navigate).not.toHaveBeenCalled()
    })

    it('routes a new raw storage-file tab through the file navigation handler', async () => {
      const url = `ton://storage/file/${'a'.repeat(64)}/report.pdf`

      await useTabsStore.getState().addTab(url)

      const tab = useTabsStore.getState().tabs[0]
      expect(mockElectron.tabs.create).toHaveBeenCalledWith(tab.id, url)
      expect(mockElectron.navigate).toHaveBeenCalledExactlyOnceWith(url, tab.id)
    })

    it('sets active tab to the newly created tab', async () => {
      await useTabsStore.getState().addTab('http://a.ton')
      await useTabsStore.getState().addTab('http://b.ton')

      const { tabs, activeTabId } = useTabsStore.getState()
      expect(tabs).toHaveLength(2)
      expect(activeTabId).toBe(tabs[1].id)
    })
  })

  describe('closeTab', () => {
    it('removes the tab before close IPC resolves', async () => {
      await useTabsStore.getState().addTab('http://a.ton')
      await useTabsStore.getState().addTab('http://b.ton')
      const closing = useTabsStore.getState().tabs[1]
      const pending = deferred<void>()
      mockElectron.tabs.close.mockReturnValueOnce(pending.promise)
      const closingTab = useTabsStore.getState().closeTab(closing.id)
      expect(useTabsStore.getState().tabs.map((tab) => tab.url)).toEqual(['http://a.ton'])
      pending.resolve()
      await closingTab
    })

    it('keeps replacement metadata updated during a pending close', async () => {
      await useTabsStore.getState().addTab('http://a.ton')
      await useTabsStore.getState().addTab('http://b.ton')
      const [replacement, closing] = useTabsStore.getState().tabs
      useTabsStore.getState().updateTab(replacement.id, { isLoading: true })
      const pending = deferred<void>()
      mockElectron.tabs.close.mockReturnValueOnce(pending.promise)
      const closingTab = useTabsStore.getState().closeTab(closing.id)
      useTabsStore.getState().updateTab(replacement.id, { url: 'http://a.ton/ready', title: 'Ready', isLoading: false })
      pending.resolve()
      await closingTab
      expect(useTabsStore.getState().tabs[0]).toMatchObject({
        url: 'http://a.ton/ready',
        title: 'Ready',
        isLoading: false,
      })
      expect(browserStateMocks.setLoading).toHaveBeenLastCalledWith(false)
      expect(browserStateMocks.setNavigation).toHaveBeenLastCalledWith('http://a.ton/ready', false, false)
    })

    it('removes the closed tab', async () => {
      await useTabsStore.getState().addTab('http://example.ton')
      const tabId = useTabsStore.getState().tabs[0].id

      await useTabsStore.getState().closeTab(tabId)

      // After closing the last tab, a new default tab is created
      const { tabs } = useTabsStore.getState()
      expect(tabs).toHaveLength(1)
      expect(tabs[0].url).toBe('ton://start')
    })

    it('saves closed tab to closedTabs history (excluding ton://start)', async () => {
      await useTabsStore.getState().addTab('http://example.ton')
      await useTabsStore.getState().addTab('http://other.ton')

      const tabToClose = useTabsStore.getState().tabs[0]
      await useTabsStore.getState().closeTab(tabToClose.id)

      const { closedTabs } = useTabsStore.getState()
      expect(closedTabs).toHaveLength(1)
      expect(closedTabs[0].url).toBe('http://example.ton')
    })

    it('does not save ton://start to closedTabs', async () => {
      await useTabsStore.getState().addTab('ton://start')
      await useTabsStore.getState().addTab('http://other.ton')

      const startTab = useTabsStore.getState().tabs.find((t) => t.url === 'ton://start')!
      await useTabsStore.getState().closeTab(startTab.id)

      const { closedTabs } = useTabsStore.getState()
      expect(closedTabs).toHaveLength(0)
    })

    it('limits closedTabs to 10 entries', async () => {
      // Pre-populate closedTabs with 10 entries
      useTabsStore.setState({
        closedTabs: Array.from({ length: 10 }, (_, i) => ({
          url: `http://old-${i}.ton`,
          title: `Old ${i}`,
        })),
      })

      await useTabsStore.getState().addTab('http://new.ton')
      await useTabsStore.getState().addTab('http://keep.ton')
      const newTab = useTabsStore.getState().tabs.find((t) => t.url === 'http://new.ton')!
      await useTabsStore.getState().closeTab(newTab.id)

      const { closedTabs } = useTabsStore.getState()
      expect(closedTabs.length).toBeLessThanOrEqual(10)
      expect(closedTabs[0].url).toBe('http://new.ton')
    })

    it('switches to adjacent tab when active tab is closed', async () => {
      await useTabsStore.getState().addTab('http://a.ton')
      await useTabsStore.getState().addTab('http://b.ton')
      await useTabsStore.getState().addTab('http://c.ton')

      // Active tab is the last one (c.ton), close b.ton which is not active
      const tabB = useTabsStore.getState().tabs.find((t) => t.url === 'http://b.ton')!
      await useTabsStore.getState().closeTab(tabB.id)

      const { tabs } = useTabsStore.getState()
      expect(tabs).toHaveLength(2)
      expect(tabs.map((t) => t.url)).toContain('http://a.ton')
      expect(tabs.map((t) => t.url)).toContain('http://c.ton')
    })

    it('creates a new default tab when the last tab is closed', async () => {
      await useTabsStore.getState().addTab('http://only.ton')
      const onlyTab = useTabsStore.getState().tabs[0]

      await useTabsStore.getState().closeTab(onlyTab.id)

      const { tabs } = useTabsStore.getState()
      expect(tabs.length).toBeGreaterThanOrEqual(1)
    })
  })

  describe('setActiveTab', () => {
    it('synchronizes metadata received while the tab switch is pending', async () => {
      await useTabsStore.getState().addTab('http://a.ton')
      await useTabsStore.getState().addTab('http://b.ton')
      const id = useTabsStore.getState().tabs[0].id
      const pending = deferred<void>()
      mockElectron.tabs.switch.mockReturnValueOnce(pending.promise)
      const switching = useTabsStore.getState().setActiveTab(id)
      useTabsStore.getState().updateTab(id, { url: 'http://a.ton/new', title: 'Updated', isLoading: true })
      pending.resolve()
      await switching
      expect(browserStateMocks.setNavigation).toHaveBeenLastCalledWith('http://a.ton/new', false, false)
      expect(browserStateMocks.setTitle).toHaveBeenLastCalledWith('Updated')
      expect(browserStateMocks.setLoading).toHaveBeenLastCalledWith(true)
    })

    it('switches active tab', async () => {
      await useTabsStore.getState().addTab('http://a.ton')
      await useTabsStore.getState().addTab('http://b.ton')

      const tabA = useTabsStore.getState().tabs[0]
      await useTabsStore.getState().setActiveTab(tabA.id)

      expect(useTabsStore.getState().activeTabId).toBe(tabA.id)
      expect(mockElectron.view.hide).not.toHaveBeenCalled()
    })

    it('does nothing when switching to the already active tab', async () => {
      await useTabsStore.getState().addTab('http://a.ton')
      const tabA = useTabsStore.getState().tabs[0]

      vi.clearAllMocks()
      await useTabsStore.getState().setActiveTab(tabA.id)

      // Should not call IPC since tab is already active
      expect(mockElectron.tabs.switch).not.toHaveBeenCalled()
    })

    it('does nothing for a non-existent tab id', async () => {
      await useTabsStore.getState().addTab('http://a.ton')

      vi.clearAllMocks()
      await useTabsStore.getState().setActiveTab('nonexistent')

      expect(mockElectron.tabs.switch).not.toHaveBeenCalled()
    })
  })

  describe('updateTab', () => {
    it('updates specified tab fields', async () => {
      await useTabsStore.getState().addTab('http://example.ton')
      const tabId = useTabsStore.getState().tabs[0].id

      useTabsStore.getState().updateTab(tabId, {
        title: 'Updated Title',
        isLoading: true,
      })

      const tab = useTabsStore.getState().tabs[0]
      expect(tab.title).toBe('Updated Title')
      expect(tab.isLoading).toBe(true)
      expect(tab.url).toBe('http://example.ton') // unchanged
    })
  })

  describe('navigateActiveTab', () => {
    it('navigates the active tab to a new URL', async () => {
      await useTabsStore.getState().addTab('http://initial.ton')
      vi.clearAllMocks()

      await useTabsStore.getState().navigateActiveTab('http://new.ton')

      const tab = useTabsStore.getState().tabs[0]
      expect(tab.url).toBe('http://new.ton')
      expect(mockElectron.navigate).toHaveBeenCalledWith('http://new.ton', tab.id)
    })

    it('does not navigate if URL is the same as current', async () => {
      await useTabsStore.getState().addTab('http://same.ton')
      vi.clearAllMocks()

      await useTabsStore.getState().navigateActiveTab('http://same.ton')

      expect(mockElectron.navigate).not.toHaveBeenCalled()
    })

    it('updates tab history on navigation', async () => {
      await useTabsStore.getState().addTab('http://page1.ton')
      await useTabsStore.getState().navigateActiveTab('http://page2.ton')
      await useTabsStore.getState().navigateActiveTab('http://page3.ton')

      const tab = useTabsStore.getState().tabs[0]
      expect(tab.history).toEqual(['http://page1.ton', 'http://page2.ton', 'http://page3.ton'])
      expect(tab.historyIndex).toBe(2)
      expect(tab.canGoBack).toBe(true)
      expect(tab.canGoForward).toBe(false)
    })

    it('restores the previous tab state when navigation is rejected', async () => {
      await useTabsStore.getState().addTab('http://initial.ton')
      mockElectron.navigate.mockResolvedValueOnce({ success: false })

      await useTabsStore.getState().navigateActiveTab('http://rejected.ton')

      const tab = useTabsStore.getState().tabs[0]
      expect(tab.url).toBe('http://initial.ton')
      expect(tab.history).toEqual(['http://initial.ton'])
      expect(tab.historyIndex).toBe(0)
      expect(tab.canGoBack).toBe(false)
      expect(tab.canGoForward).toBe(false)
    })

    it('does not let an older failure roll back a newer navigation', async () => {
      await useTabsStore.getState().addTab('http://initial.ton')
      const first = deferred<{ success: boolean }>()
      const second = deferred<{ success: boolean }>()
      mockElectron.navigate.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)

      const firstNavigation = useTabsStore.getState().navigateActiveTab('http://second.ton')
      const secondNavigation = useTabsStore.getState().navigateActiveTab('http://third.ton')
      second.resolve({ success: true })
      await secondNavigation
      first.resolve({ success: false })
      await firstNavigation

      const tab = useTabsStore.getState().tabs[0]
      expect(tab.url).toBe('http://third.ton')
      expect(tab.history).toEqual(['http://initial.ton', 'http://second.ton', 'http://third.ton'])
    })

    it('caps history at MAX_HISTORY (10) entries', async () => {
      await useTabsStore.getState().addTab('http://page0.ton')

      // Navigate to 11 more pages (total 12, should trim to 10)
      for (let i = 1; i <= 11; i++) {
        await useTabsStore.getState().navigateActiveTab(`http://page${i}.ton`)
      }

      const tab = useTabsStore.getState().tabs[0]
      expect(tab.history.length).toBeLessThanOrEqual(10)
      // The oldest entries should have been trimmed
      expect(tab.history[tab.history.length - 1]).toBe('http://page11.ton')
    })

    it('truncates forward history when navigating to a new URL', async () => {
      await useTabsStore.getState().addTab('ton://start')
      await useTabsStore.getState().navigateActiveTab('ton://settings')
      await useTabsStore.getState().navigateActiveTab('ton://history')

      // Go back to page2
      await useTabsStore.getState().goBack()

      // Navigate to a new page - should truncate page3 from history
      await useTabsStore.getState().navigateActiveTab('http://page4.ton')

      const tab = useTabsStore.getState().tabs[0]
      expect(tab.history).toEqual(['ton://start', 'ton://settings', 'http://page4.ton'])
      expect(tab.canGoForward).toBe(false)
    })
  })

  describe('goBack / goForward', () => {
    const first = 'http://first.ton/one'
    const second = 'http://first.ton/two'
    const other = 'http://other.ton/'
    const store = useTabsStore.getState
    const tab = () => store().tabs[0]
    const reset = (url: string) => store().updateTab(tab().id, historyAfterViewReset(tab(), url))
    function commit(url: string, nativeIndex = 0, canGoForward = false, newVisit = false) {
      store().updateTab(
        tab().id,
        historyAfterPageNavigation(tab(), {
          tabId: tab().id,
          url,
          nativeIndex,
          newVisit,
          canGoBack: nativeIndex > 0,
          canGoForward,
        })
      )
    }

    it('returns to the last committed page when Back cancels a pending same-site visit', async () => {
      await store().addTab(first)
      commit(first)
      commit(second, 1)
      await store().navigateActiveTab('http://first.ton/slow')
      await store().goBack()
      expect(mockElectron.goBack).not.toHaveBeenCalled()
      expect(mockElectron.navigate).toHaveBeenLastCalledWith(second, tab().id)
      commit(second, 1)
      expect(tab()).toMatchObject({ url: second, history: [first, second], historyIndex: 1, canGoForward: false })
      await store().goBack()
      expect(mockElectron.goBack).toHaveBeenCalledOnce()
      commit(first, 0, true)
      expect(tab()).toMatchObject({ url: first, historyIndex: 0, canGoForward: true })
    })

    it.each([true, false])(
      'distinguishes a new click from Forward to the same URL (new visit: %s)',
      async (newVisit) => {
        const third = 'http://first.ton/three'
        await store().addTab(first)
        commit(first)
        commit(second, 1)
        commit(third, 2)
        commit(second, 1, true)
        commit(first, 0, true)
        commit(second, 1, !newVisit, newVisit)
        expect(tab().history).toEqual(newVisit ? [first, second] : [first, second, third])
        expect(tab().canGoForward).toBe(!newVisit)
      }
    )

    it('skips intermediate redirects when going back and forward', async () => {
      await store().addTab(first)
      commit(first)
      await store().navigateActiveTab(other)
      reset(other)
      const final = 'http://final.ton/'
      reset(final)
      commit(final)
      expect(tab().history).toEqual([first, final])
      await store().goBack()
      expect(tab().url).toBe(first)
      reset(first)
      commit(first)
      await store().goForward()
      expect(tab().url).toBe(final)
    })

    it('replays all visits after a domain change without walking the replay backwards', async () => {
      await store().addTab()
      await store().navigateActiveTab(first)
      commit(first)
      commit(second, 1)
      reset(other)
      commit(other)
      expect(tab().history).toEqual(['ton://start', first, second, other])
      await store().goBack()
      expect(tab().url).toBe(second)
      reset(second)
      commit(second)
      await store().goBack()
      expect(tab().url).toBe(first)
      commit(first, 1)
      await store().goBack()
      expect(tab().url).toBe('ton://start')
      expect(mockElectron.goBack).not.toHaveBeenCalled()
      await store().goForward()
      commit(first, 1)
      await store().goForward()
      expect(tab().url).toBe(second)
      commit(second, 2)
      await store().goForward()
      expect(tab().url).toBe(other)
    })

    it('returns to the first page of a domain after native Back followed by cross-domain Back', async () => {
      await store().addTab(other)
      commit(other)
      await store().navigateActiveTab(first)
      reset(first)
      commit(first)
      await store().navigateActiveTab(second)
      commit(second, 1)
      await store().goBack()
      expect(mockElectron.goBack).toHaveBeenCalledOnce()
      commit(first, 0, true)
      await store().goBack()
      expect(tab().url).toBe(other)
      reset(other)
      commit(other)
      await store().goForward()
      expect(tab().url).toBe(first)
      reset(first)
      commit(first)
      await store().goForward()
      expect(tab().url).toBe(second)
    })

    it('traverses A → B → A by visit, preserving both directions across view resets', async () => {
      const a = 'http://first.ton/'
      const b = 'http://second.ton/'
      await store().addTab(a)
      const id = store().activeTabId!
      mockElectron.navigate.mockImplementation(async (url: string) => {
        store().updateTab(id, historyAfterViewReset(store().tabs[0], url))
        return { success: true }
      })

      await store().navigateActiveTab(b)
      await store().navigateActiveTab(a)
      expect(store().tabs[0]).toMatchObject({ history: [a, b, a], historyIndex: 2, canGoBack: true })
      await store().goBack()
      expect(store().tabs[0]).toMatchObject({ url: b, historyIndex: 1, canGoBack: true, canGoForward: true })
      await store().goBack()
      expect(store().tabs[0]).toMatchObject({ url: a, historyIndex: 0, canGoBack: false, canGoForward: true })
      store().updateTab(id, { nativeCanGoForward: true })
      await store().goForward()
      expect(store().tabs[0]).toMatchObject({ url: b, historyIndex: 1, canGoForward: true })
      await store().goForward()
      expect(store().tabs[0]).toMatchObject({ url: a, historyIndex: 2, canGoForward: false })
      expect(mockElectron.goForward).not.toHaveBeenCalled()
    })

    it('keeps the actual page-link destination as the anchor for an internal round trip', async () => {
      await useTabsStore.getState().addTab('http://site.ton/a')
      const id = useTabsStore.getState().activeTabId!
      useTabsStore.getState().updateTab(id, { url: 'http://site.ton/b', nativeCanGoBack: true })
      await useTabsStore.getState().navigateActiveTab('ton://settings')
      await useTabsStore.getState().goBack()
      expect(mockElectron.navigate).toHaveBeenLastCalledWith('http://site.ton/b', id)
      await useTabsStore.getState().goForward()
      expect(mockElectron.navigate).toHaveBeenLastCalledWith('ton://settings', id)
      expect(mockElectron.goForward).not.toHaveBeenCalled()
    })

    it('uses Chromium after a page link even when renderer history is empty', async () => {
      await useTabsStore.getState().addTab('http://site.ton/a')
      const id = useTabsStore.getState().activeTabId!
      useTabsStore
        .getState()
        .updateTab(id, { url: 'http://site.ton/b', canGoBack: true, nativeCanGoBack: true, nativeCanGoForward: true })
      mockElectron.navigate.mockClear()
      await useTabsStore.getState().goBack()
      await useTabsStore.getState().goForward()
      expect(mockElectron.goBack).toHaveBeenCalledOnce()
      expect(mockElectron.goForward).toHaveBeenCalledOnce()
      expect(mockElectron.navigate).not.toHaveBeenCalled()
      expect(useTabsStore.getState().tabs[0].url).toBe('http://site.ton/b')
    })

    it('goes back in tab history', async () => {
      await useTabsStore.getState().addTab('ton://start')
      await useTabsStore.getState().navigateActiveTab('ton://settings')

      await useTabsStore.getState().goBack()

      const tab = useTabsStore.getState().tabs[0]
      expect(tab.url).toBe('ton://start')
      expect(tab.canGoBack).toBe(false)
      expect(tab.canGoForward).toBe(true)
    })

    it('goes forward in tab history', async () => {
      await useTabsStore.getState().addTab('ton://start')
      await useTabsStore.getState().navigateActiveTab('ton://settings')
      await useTabsStore.getState().goBack()

      await useTabsStore.getState().goForward()

      const tab = useTabsStore.getState().tabs[0]
      expect(tab.url).toBe('ton://settings')
      expect(tab.canGoBack).toBe(true)
      expect(tab.canGoForward).toBe(false)
    })

    it('does nothing when there is no history to go back to', async () => {
      await useTabsStore.getState().addTab('http://page1.ton')
      vi.clearAllMocks()

      await useTabsStore.getState().goBack()

      // Should not navigate since we are at the beginning
      expect(mockElectron.navigate).not.toHaveBeenCalled()
    })

    it('does nothing when there is no forward history', async () => {
      await useTabsStore.getState().addTab('http://page1.ton')
      vi.clearAllMocks()

      await useTabsStore.getState().goForward()

      expect(mockElectron.navigate).not.toHaveBeenCalled()
    })
  })

  describe('reopenLastClosedTab', () => {
    it('reopens the most recently closed tab', async () => {
      await useTabsStore.getState().addTab('http://closed.ton')
      await useTabsStore.getState().addTab('http://keep.ton')

      const closedTab = useTabsStore.getState().tabs.find((t) => t.url === 'http://closed.ton')!
      await useTabsStore.getState().closeTab(closedTab.id)

      await useTabsStore.getState().reopenLastClosedTab()

      const { tabs, closedTabs } = useTabsStore.getState()
      expect(tabs.some((t) => t.url === 'http://closed.ton')).toBe(true)
      expect(closedTabs).toHaveLength(0)
    })

    it('does nothing when closedTabs is empty', async () => {
      vi.clearAllMocks()

      await useTabsStore.getState().reopenLastClosedTab()

      expect(mockElectron.tabs.create).not.toHaveBeenCalled()
    })
  })

  describe('goToTabByIndex', () => {
    it('uses shortcut 9 for the last tab', async () => {
      await useTabsStore.getState().addTab('http://first.ton')
      await useTabsStore.getState().addTab('http://second.ton')
      await useTabsStore.getState().addTab('http://last.ton')

      await useTabsStore.getState().goToTabByIndex(9)

      const { tabs, activeTabId } = useTabsStore.getState()
      expect(activeTabId).toBe(tabs.at(-1)?.id)
    })
  })

  describe('reorderTabs', () => {
    it('reorders tabs by moving a tab to a new index', async () => {
      await useTabsStore.getState().addTab('http://a.ton')
      await useTabsStore.getState().addTab('http://b.ton')
      await useTabsStore.getState().addTab('http://c.ton')

      const tabA = useTabsStore.getState().tabs[0]
      useTabsStore.getState().reorderTabs(tabA.id, 2)

      const { tabs } = useTabsStore.getState()
      expect(tabs[0].url).toBe('http://b.ton')
      expect(tabs[1].url).toBe('http://c.ton')
      expect(tabs[2].url).toBe('http://a.ton')
    })

    it('does nothing for non-existent tab id', async () => {
      await useTabsStore.getState().addTab('http://a.ton')
      const tabsBefore = [...useTabsStore.getState().tabs]

      useTabsStore.getState().reorderTabs('nonexistent', 0)

      expect(useTabsStore.getState().tabs).toEqual(tabsBefore)
    })

    it('does nothing when moving to the same position', async () => {
      await useTabsStore.getState().addTab('http://a.ton')
      await useTabsStore.getState().addTab('http://b.ton')

      const tabA = useTabsStore.getState().tabs[0]
      const tabsBefore = useTabsStore.getState().tabs.map((t) => t.url)

      useTabsStore.getState().reorderTabs(tabA.id, 0)

      const tabsAfter = useTabsStore.getState().tabs.map((t) => t.url)
      expect(tabsAfter).toEqual(tabsBefore)
    })
  })

  describe('duplicateTab', () => {
    it('creates a new tab with the same URL', async () => {
      await useTabsStore.getState().addTab('http://example.ton')

      const tabId = useTabsStore.getState().tabs[0].id
      await useTabsStore.getState().duplicateTab(tabId)

      const { tabs } = useTabsStore.getState()
      expect(tabs).toHaveLength(2)
      expect(tabs[0].url).toBe('http://example.ton')
      expect(tabs[1].url).toBe('http://example.ton')
      expect(tabs[0].id).not.toBe(tabs[1].id)
    })

    it('does nothing for non-existent tab id', async () => {
      vi.clearAllMocks()
      await useTabsStore.getState().duplicateTab('nonexistent')

      expect(mockElectron.tabs.create).not.toHaveBeenCalled()
    })
  })
})
