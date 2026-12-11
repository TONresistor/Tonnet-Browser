/**
 * Tabs store.
 * Multi-tab state management.
 */

import { create } from 'zustand'
import { useBrowserStore } from './browser'
import i18n from '@/i18n'
import type { Tab as BaseTab } from '@shared/types'
import { shortId } from '@/lib/id'
import { createLogger } from '@/logger'
import { browserClient } from '@/features/browser/client'
import { usePreferencesStore } from '@/features/settings/preferences-store'
import { sameUrl, selectTabTraversal, tabNavigationFlags } from '@/features/browser/tab-history'
import {
  getInternalPageFavicon,
  getInternalPageTitle,
  isInternalUrl,
  resolveInternalRoute,
} from '@/app-shell/internal-routes'

export { getInternalPageFavicon, getInternalPageTitle } from '@/app-shell/internal-routes'

const log = createLogger('tabs')
const navigationRequestByTab = new Map<string, number>()

export interface Tab extends BaseTab {
  history: string[]
  historyIndex: number
  legacyStorageHistory?: boolean
  nativeCanGoBack?: boolean
  nativeCanGoForward?: boolean
}

// Limit history size to prevent memory growth
const MAX_HISTORY = 10

interface TabsState {
  tabs: Tab[]
  activeTabId: string | null
  closedTabs: Array<{ url: string; title: string }> // Last 10 closed tabs for Ctrl+Shift+T
  addTab: (url?: string) => Promise<void>
  closeTab: (id: string) => Promise<void>
  setActiveTab: (id: string) => Promise<void>
  updateTab: (id: string, updates: Partial<Tab>) => void
  recordViewRecreated: (tabId: string, url: string) => void
  navigateActiveTab: (url: string) => Promise<void>
  openOrSwitchToTab: (url: string) => Promise<void>
  ensureDefaultTab: () => Promise<void>
  goHome: () => Promise<void>
  goBack: () => Promise<void>
  goForward: () => Promise<void>
  duplicateTab: (id: string) => Promise<void>
  closeOtherTabs: (id: string) => Promise<void>
  reopenLastClosedTab: () => Promise<void>
  nextTab: () => Promise<void>
  previousTab: () => Promise<void>
  goToTabByIndex: (index: number) => Promise<void>
  reorderTabs: (tabId: string, newIndex: number) => void
}

function getHomepage(): string {
  return usePreferencesStore.getState().saved.homepage || 'ton://start'
}

/**
 * Applies a navigation result to a tab: writes the tab state, syncs the browser
 * store (nav buttons + optional title), then tells main to navigate. Callers pass
 * the already-computed url/canGoBack/canGoForward/title in `updates`.
 */
async function applyTabNavigation(
  set: (updater: (state: TabsState) => Partial<TabsState>) => void,
  get: () => TabsState,
  tabId: string,
  updates: Partial<Tab>,
  errorLabel: string
): Promise<void> {
  const previousTab = get().tabs.find((tab) => tab.id === tabId)
  if (!previousTab) return
  const route = updates.url ? resolveInternalRoute(updates.url) : null
  if (route && route.kind !== 'storage-file') updates = { ...updates, isLoading: false }
  if (updates.url && !route && isInternalUrl(previousTab.url)) updates = { ...updates, favicon: undefined }
  const request = (navigationRequestByTab.get(tabId) ?? 0) + 1
  navigationRequestByTab.set(tabId, request)
  const rollback = Object.fromEntries(
    (Object.keys(updates) as Array<keyof Tab>).map((key) => [key, previousTab[key]])
  ) as Partial<Tab>
  set((state) => ({
    tabs: state.tabs.map((t) => (t.id === tabId ? { ...t, ...updates } : t)),
  }))
  const browser = useBrowserStore.getState()
  if (updates.url !== undefined) {
    browser.setNavigation(updates.url, updates.canGoBack ?? false, updates.canGoForward ?? false)
    if (updates.title) browser.setTitle(updates.title)
    if (updates.isLoading !== undefined) browser.setLoading(updates.isLoading)
    let success = false
    try {
      success = (await browserClient.navigate(updates.url, tabId)).success
    } catch (error) {
      log.error(errorLabel, error)
    }
    if (navigationRequestByTab.get(tabId) !== request) return
    navigationRequestByTab.delete(tabId)
    if (success) return
    set((state) => ({
      tabs: state.tabs.map((tab) => (tab.id === tabId ? { ...tab, ...rollback } : tab)),
    }))
    const restored = get().tabs.find((tab) => tab.id === tabId)
    if (restored && get().activeTabId === tabId) {
      browser.setNavigation(restored.url, restored.canGoBack, restored.canGoForward)
      browser.setTitle(restored.title)
      browser.setLoading(restored.isLoading)
    }
  }
}

export const useTabsStore = create<TabsState>((set, get) => ({
  tabs: [],
  activeTabId: null,
  closedTabs: [],

  addTab: async (url?: string) => {
    const targetUrl = url ?? getHomepage()
    const id = shortId()
    const title = getInternalPageTitle(targetUrl) || i18n.t('tabs.newTab', { ns: 'browser' })
    const newTab: Tab = {
      id,
      url: targetUrl,
      title,
      favicon: getInternalPageFavicon(targetUrl) ?? undefined,
      isLoading: false,
      canGoBack: false,
      canGoForward: false,
      history: [targetUrl],
      historyIndex: 0,
      nativeCanGoBack: false,
      nativeCanGoForward: false,
      legacyStorageHistory: false,
    }
    const previousActiveId = get().activeTabId

    set((state) => ({
      tabs: [...state.tabs, newTab],
      activeTabId: id,
    }))
    useBrowserStore.getState().setNavigation(targetUrl, false, false)
    useBrowserStore.getState().setTitle(title)
    useBrowserStore.getState().setLoading(false)

    try {
      const result = await browserClient.createTab(id, targetUrl)
      if (!result.success) throw new Error('Tab creation rejected')
      if (resolveInternalRoute(targetUrl)?.kind === 'storage-file') {
        await browserClient.navigate(targetUrl, id)
      }
    } catch (error) {
      log.error('Failed to create tab:', error)
      set((state) => ({
        tabs: state.tabs.filter((tab) => tab.id !== id),
        activeTabId: state.activeTabId === id ? previousActiveId : state.activeTabId,
      }))
      if (get().activeTabId === previousActiveId) {
        const previous = get().tabs.find((tab) => tab.id === previousActiveId)
        useBrowserStore
          .getState()
          .setNavigation(previous?.url ?? 'ton://start', previous?.canGoBack ?? false, previous?.canGoForward ?? false)
        useBrowserStore
          .getState()
          .setTitle(previous?.title ?? getInternalPageTitle('ton://start') ?? i18n.t('tabs.newTab', { ns: 'browser' }))
        useBrowserStore.getState().setLoading(previous?.isLoading ?? false)
      }
    }
  },

  closeTab: async (id: string) => {
    navigationRequestByTab.delete(id)
    const { tabs, closedTabs, activeTabId } = get()
    const closedTab = tabs.find((t) => t.id === id)
    if (!closedTab) return

    const index = tabs.findIndex((tab) => tab.id === id)
    const remaining = tabs.filter((tab) => tab.id !== id)
    const wasActive = activeTabId === id
    const newActiveId = wasActive
      ? (remaining[Math.min(Math.max(0, index), remaining.length - 1)]?.id ?? null)
      : activeTabId
    const nextClosedTabs =
      !closedTab.url.startsWith('ton://start') && !closedTab.url.startsWith('ton://loading')
        ? [{ url: closedTab.url, title: closedTab.title }, ...closedTabs].slice(0, 10)
        : closedTabs

    const syncChrome = (next: Tab) => {
      useBrowserStore.getState().setNavigation(next.url, next.canGoBack, next.canGoForward)
      useBrowserStore.getState().setTitle(next.title)
      useBrowserStore.getState().setLoading(next.isLoading)
    }

    if (remaining.length > 0) {
      set({ tabs: remaining, activeTabId: newActiveId, closedTabs: nextClosedTabs })
      if (wasActive && newActiveId) {
        const next = remaining.find((tab) => tab.id === newActiveId)
        if (next) syncChrome(next)
      }
    } else {
      set({ closedTabs: nextClosedTabs })
    }

    try {
      await browserClient.closeTab(id)
      if (remaining.length === 0) {
        set({ tabs: [], activeTabId: null })
        await get().ensureDefaultTab()
        return
      }
      if (wasActive && newActiveId) {
        await browserClient.switchTab(newActiveId)
        const latest = get()
        const newActiveTab = latest.tabs.find((t) => t.id === newActiveId)
        if (newActiveTab && latest.activeTabId === newActiveId) syncChrome(newActiveTab)
      }
    } catch (error) {
      log.error('Failed to close tab:', error)
    }
  },

  setActiveTab: async (id: string) => {
    const { tabs, activeTabId } = get()
    if (id === activeTabId) return

    const tab = tabs.find((t) => t.id === id)
    if (!tab) return
    const previousId = activeTabId

    const syncChrome = (next: Tab) => {
      useBrowserStore.getState().setNavigation(next.url, next.canGoBack, next.canGoForward)
      useBrowserStore.getState().setTitle(next.title)
      useBrowserStore.getState().setLoading(next.isLoading)
    }

    set({ activeTabId: id })
    syncChrome(tab)

    try {
      await browserClient.switchTab(id)
      const latestTab = get().tabs.find((candidate) => candidate.id === id)
      if (!latestTab || get().activeTabId !== id) return
      syncChrome(latestTab)
    } catch (error) {
      log.error('Failed to switch tab:', error)
      if (get().activeTabId === id) {
        set({ activeTabId: previousId })
        const previous = previousId ? get().tabs.find((candidate) => candidate.id === previousId) : undefined
        if (previous) syncChrome(previous)
      }
    }
  },

  updateTab: (id: string, updates: Partial<Tab>) => {
    set((state) => ({
      tabs: state.tabs.map((t) => (t.id === id ? { ...t, ...updates } : t)),
    }))
  },

  /**
   * A different domain recreated the tab's view, so Chromium's history for the
   * previous document is gone. The app-level list is the only survivor: keep it
   * and append the page that was just loaded instead of starting from scratch.
   */
  recordViewRecreated: (tabId: string, url: string) => {
    const tab = get().tabs.find((candidate) => candidate.id === tabId)
    if (!tab) return
    const previousUrl = tab.url

    // A view recreated for a page already in the list — going back and then
    // landing on that page again in a new view — is that entry, not a new one:
    // truncating here would throw away the pages ahead of it and with them the
    // only history a cross-domain forward can use.
    const existing = tab.history.findIndex((entry) => sameUrl(entry, url))
    let history = existing >= 0 ? tab.history : tab.history.slice(0, tab.historyIndex + 1)

    if (existing < 0) {
      if (history.length === 0) history = previousUrl ? [previousUrl] : []
      const target = history[history.length - 1]
      if (!target || !sameUrl(target, url)) {
        // Keep the page we are leaving even when it was only ever reached natively.
        if (previousUrl && target && !sameUrl(target, previousUrl)) history[history.length - 1] = previousUrl
        history = [...history, url]
      }
    }

    let historyIndex = existing >= 0 ? existing : history.length - 1
    if (history.length > MAX_HISTORY) {
      const overflow = history.length - MAX_HISTORY
      history = history.slice(overflow)
      historyIndex -= overflow
    }
    const next: Tab = {
      ...tab,
      url,
      history,
      historyIndex: Math.max(0, historyIndex),
      legacyStorageHistory: false,
      nativeCanGoBack: false,
      nativeCanGoForward: false,
    }
    const flags = tabNavigationFlags(next)
    set((state) => ({
      tabs: state.tabs.map((candidate) => (candidate.id === tabId ? { ...next, ...flags } : candidate)),
    }))
    if (get().activeTabId === tabId) {
      useBrowserStore.getState().setNavigation(url, flags.canGoBack, flags.canGoForward)
    }
  },

  navigateActiveTab: async (url: string) => {
    const { activeTabId, ensureDefaultTab } = get()

    // Ensure we have a tab to navigate in
    if (!activeTabId) {
      await ensureDefaultTab()
    }

    const currentActiveTabId = get().activeTabId
    if (!currentActiveTabId) return

    const activeTab = get().tabs.find((t) => t.id === currentActiveTabId)
    if (!activeTab) return

    // Don't navigate if already on this URL
    if (activeTab.url === url) return

    // Determine title for internal pages
    const internalTitle = getInternalPageTitle(url)

    // Update history: truncate forward history and add new URL
    const previousHistory = activeTab.history.slice(0, activeTab.historyIndex + 1)
    if (isInternalUrl(url) && !isInternalUrl(activeTab.url)) previousHistory[activeTab.historyIndex] = activeTab.url
    let newHistory = [...previousHistory, url]
    let newHistoryIndex = newHistory.length - 1

    // Trim oldest entries if over limit
    if (newHistory.length > MAX_HISTORY) {
      const overflow = newHistory.length - MAX_HISTORY
      newHistory = newHistory.slice(overflow)
      newHistoryIndex = newHistoryIndex - overflow
    }

    const updates: Partial<Tab> = {
      url,
      history: newHistory,
      historyIndex: newHistoryIndex,
      canGoBack: tabNavigationFlags({
        ...activeTab,
        url,
        history: newHistory,
        historyIndex: newHistoryIndex,
        legacyStorageHistory: false,
      }).canGoBack,
      canGoForward: false,
    }
    if (internalTitle) {
      updates.title = internalTitle
    }
    if (isInternalUrl(url)) {
      updates.favicon = getInternalPageFavicon(url) ?? undefined
    }

    await applyTabNavigation(set, get, currentActiveTabId, updates, 'Failed to navigate:')
  },

  openOrSwitchToTab: async (url: string) => {
    const { tabs, activeTabId, setActiveTab, addTab, navigateActiveTab } = get()

    // Check if a tab with this URL already exists
    const existingTab = tabs.find((t) => t.url === url)

    if (existingTab) {
      // Switch to existing tab
      await setActiveTab(existingTab.id)
    } else {
      // Check if current tab is a "New Tab" (ton://start)
      const activeTab = tabs.find((t) => t.id === activeTabId)
      if (activeTab && activeTab.url === 'ton://start') {
        // Navigate in current tab instead of opening a new one
        await navigateActiveTab(url)
      } else {
        // Open new tab with this URL
        await addTab(url)
      }
    }
  },

  ensureDefaultTab: async () => {
    const { tabs, addTab } = get()
    if (tabs.length === 0) {
      await addTab() // Uses homepage from settings
    }
  },

  goHome: () => get().navigateActiveTab(getHomepage()),

  goBack: async () => {
    const { activeTabId, tabs } = get()
    if (!activeTabId) return

    const activeTab = tabs.find((t) => t.id === activeTabId)
    if (!activeTab) return
    const target = selectTabTraversal(activeTab, 'back')
    if (target === 'native') {
      await browserClient.goBack()
      return
    }
    if (target === null) return

    const newIndex = target
    const newUrl = activeTab.history[newIndex]
    const internalTitle = getInternalPageTitle(newUrl)
    const traversalFlags = tabNavigationFlags({ ...activeTab, url: newUrl, historyIndex: newIndex })

    const updates: Partial<Tab> = {
      url: newUrl,
      historyIndex: newIndex,
      canGoBack: traversalFlags.canGoBack,
      canGoForward: traversalFlags.canGoForward,
    }
    if (internalTitle) {
      updates.title = internalTitle
    }
    if (isInternalUrl(newUrl)) {
      updates.favicon = getInternalPageFavicon(newUrl) ?? undefined
    }

    await applyTabNavigation(set, get, activeTabId, updates, 'Failed to go back:')
  },

  goForward: async () => {
    const { activeTabId, tabs } = get()
    if (!activeTabId) return

    const activeTab = tabs.find((t) => t.id === activeTabId)
    if (!activeTab) return
    const target = selectTabTraversal(activeTab, 'forward')
    if (target === 'native') {
      await browserClient.goForward()
      return
    }
    if (target === null) return

    const newIndex = target
    const newUrl = activeTab.history[newIndex]
    const internalTitle = getInternalPageTitle(newUrl)
    const traversalFlags = tabNavigationFlags({ ...activeTab, url: newUrl, historyIndex: newIndex })

    const updates: Partial<Tab> = {
      url: newUrl,
      historyIndex: newIndex,
      canGoBack: traversalFlags.canGoBack,
      canGoForward: traversalFlags.canGoForward,
    }
    if (internalTitle) {
      updates.title = internalTitle
    }
    if (isInternalUrl(newUrl)) {
      updates.favicon = getInternalPageFavicon(newUrl) ?? undefined
    }

    await applyTabNavigation(set, get, activeTabId, updates, 'Failed to go forward:')
  },

  duplicateTab: async (id: string) => {
    const { tabs, addTab } = get()
    const tab = tabs.find((t) => t.id === id)
    if (!tab) return

    // Create a new tab with the same URL
    await addTab(tab.url)
  },

  closeOtherTabs: async (id: string) => {
    const { tabs, closeTab } = get()
    const otherTabs = tabs.filter((t) => t.id !== id)

    // Close all other tabs
    for (const tab of otherTabs) {
      await closeTab(tab.id)
    }
  },

  reopenLastClosedTab: async () => {
    const { closedTabs, addTab } = get()
    if (closedTabs.length === 0) return

    // Get and remove the last closed tab
    const lastClosed = closedTabs[0]
    set({ closedTabs: closedTabs.slice(1) })

    // Reopen it
    await addTab(lastClosed.url)
  },

  nextTab: async () => {
    const { tabs, activeTabId, setActiveTab } = get()
    if (tabs.length <= 1) return

    const currentIndex = tabs.findIndex((t) => t.id === activeTabId)
    const nextIndex = (currentIndex + 1) % tabs.length
    await setActiveTab(tabs[nextIndex].id)
  },

  previousTab: async () => {
    const { tabs, activeTabId, setActiveTab } = get()
    if (tabs.length <= 1) return

    const currentIndex = tabs.findIndex((t) => t.id === activeTabId)
    const prevIndex = currentIndex === 0 ? tabs.length - 1 : currentIndex - 1
    await setActiveTab(tabs[prevIndex].id)
  },

  goToTabByIndex: async (index: number) => {
    const { tabs, setActiveTab } = get()
    const tabIndex = index === 9 ? tabs.length - 1 : index - 1
    if (tabIndex >= 0 && tabIndex < tabs.length) {
      await setActiveTab(tabs[tabIndex].id)
    }
  },

  reorderTabs: (tabId, newIndex) => {
    set((state) => {
      const { tabs } = state

      // Find the tab to move
      const oldIndex = tabs.findIndex((t) => t.id === tabId)
      if (oldIndex === -1 || oldIndex === newIndex) return state

      // Create new array with reordered tabs
      const newTabs = [...tabs]
      const [movedTab] = newTabs.splice(oldIndex, 1)
      newTabs.splice(newIndex, 0, movedTab)

      return { tabs: newTabs }
    })
  },
}))
