/**
 * Hook for IPC events from main process.
 * Navigation state, loading, title, favicon, context menu, history reset.
 */

import { useEffect } from 'react'
import { useBrowserStore } from '@/stores/browser'
import { useTabsStore } from '@/stores/tabs'
import { IPC_CHANNELS } from '@shared/ipc-channels'
import { browserClient } from '@/features/browser/client'
import { resolveInternalRoute } from '@/app-shell/internal-routes'
import { historyAfterPageNavigation, historyAfterViewReset } from '@/features/browser/tab-history'

export function useIpcEvents(updateTab: ReturnType<typeof useTabsStore.getState>['updateTab']): void {
  useEffect(() => {
    const { setNavigation, setLoading, setTitle } = useBrowserStore.getState()

    const pageTab = (tabId: string) => {
      const tab = useTabsStore.getState().tabs.find((candidate) => candidate.id === tabId)
      if (!tab) return undefined
      const route = resolveInternalRoute(tab.url)
      return !route || route.kind === 'storage-file' ? tab : undefined
    }
    const isActive = (tabId: string) => useTabsStore.getState().activeTabId === tabId

    const unsubNavigate = browserClient.on(IPC_CHANNELS.PAGE_NAVIGATE, (data) => {
      const page = pageTab(data.tabId)
      if (!page) return
      const next = historyAfterPageNavigation(page, data)
      updateTab(data.tabId, next)
      if (isActive(data.tabId)) setNavigation(data.url, next.canGoBack, next.canGoForward)
    })

    const unsubLoading = browserClient.on(IPC_CHANNELS.PAGE_LOADING, (loading, tabId) => {
      if (!pageTab(tabId)) return
      if (isActive(tabId)) setLoading(loading)
      if (tabId) {
        updateTab(tabId, { isLoading: loading })
      }
    })

    const unsubTitle = browserClient.on(IPC_CHANNELS.PAGE_TITLE, (title, tabId) => {
      if (!pageTab(tabId)) return
      if (isActive(tabId)) setTitle(title)
      if (tabId) {
        updateTab(tabId, { title })
      }
    })

    const unsubFavicon = browserClient.on(IPC_CHANNELS.PAGE_FAVICON, (favicon, tabId) => {
      if (pageTab(tabId)) {
        updateTab(tabId, { favicon })
      }
    })

    // Handle "Open Link in New Tab" from context menu
    const unsubOpenLink = browserClient.on(IPC_CHANNELS.CONTEXT_OPEN_LINK, (url) => {
      useTabsStore.getState().addTab(url)
    })

    const unsubHistoryReset = browserClient.on(IPC_CHANNELS.TAB_HISTORY_RESET, (tabId, url) => {
      const state = useTabsStore.getState()
      const tab = pageTab(tabId)
      if (tab) {
        const next = historyAfterViewReset(tab, url)
        state.updateTab(tabId, next)
        if (state.activeTabId === tabId) setNavigation(url, next.canGoBack, next.canGoForward)
      }
    })

    return () => {
      unsubNavigate()
      unsubLoading()
      unsubTitle()
      unsubFavicon()
      unsubOpenLink()
      unsubHistoryReset()
    }
  }, [updateTab])
}
