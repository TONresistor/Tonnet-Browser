import type { PageNavigateEvent } from '@shared/ipc-events'
import { normalizeUrl } from '@shared/utils/url'

const MAX_HISTORY = 10

export interface TabHistory {
  url: string
  history: string[]
  historyIndex: number
  nativeCanGoBack?: boolean
  nativeCanGoForward?: boolean
  nativeIndex?: number
  nativeFloor?: number
  pendingNative?: 'visit' | 'restore'
  legacyStorageHistory?: boolean
}

export function sameUrl(a: string, b: string): boolean {
  try {
    return new URL(normalizeUrl(a)).href === new URL(normalizeUrl(b)).href
  } catch {
    return a === b
  }
}

function webHost(url: string): string | null {
  try {
    const parsed = new URL(normalizeUrl(url))
    return parsed.protocol === 'http:' ? parsed.hostname : null
  } catch {
    return null
  }
}

export function appendTabVisit(tab: TabHistory, url: string) {
  const history = tab.history.slice(0, tab.historyIndex + 1)
  history[tab.historyIndex] = tab.url
  history.push(url)
  const bounded = history.slice(-MAX_HISTORY)
  return { history: bounded, historyIndex: bounded.length - 1 }
}

function replaceVisit(tab: TabHistory, url: string) {
  const history = [...tab.history]
  history[tab.historyIndex] = url
  return { history, historyIndex: tab.historyIndex }
}

export function historyAfterViewReset(tab: TabHistory, url: string) {
  // A chain of redirects owns a single slot until Chromium commits the final page.
  const position =
    tab.legacyStorageHistory || tab.url.startsWith('file:')
      ? { history: [url], historyIndex: 0 }
      : tab.pendingNative || sameUrl(tab.url, url)
        ? replaceVisit(tab, url)
        : appendTabVisit(tab, url)
  const next: TabHistory = {
    ...position,
    url,
    nativeIndex: undefined,
    nativeFloor: 0,
    pendingNative: 'visit',
    nativeCanGoBack: false,
    nativeCanGoForward: false,
    legacyStorageHistory: false,
  }
  return { ...next, ...tabNavigationFlags(next) }
}

export function historyAfterPageNavigation(tab: TabHistory, page: PageNavigateEvent) {
  const { url, nativeIndex } = page
  const delta = nativeIndex !== undefined && tab.nativeIndex !== undefined ? nativeIndex - tab.nativeIndex : undefined
  let position = { history: tab.history, historyIndex: tab.historyIndex }
  let nativeFloor = tab.nativeFloor ?? 0
  let legacyStorageHistory = tab.legacyStorageHistory
  if (url !== tab.url && url.startsWith('file:///') && url.includes('/storage/')) {
    position = appendTabVisit(tab, url)
    legacyStorageHistory = true
  } else if (!legacyStorageHistory && webHost(url)) {
    const target = tab.historyIndex + (delta ?? 0)
    if (tab.pendingNative || delta === 0) {
      position = replaceVisit(tab, url)
      // Replaying an older page with loadURL appends to Chromium in reverse order.
      // Only later visits can use native Back from this point.
      if (tab.pendingNative === 'restore' && delta !== 0) nativeFloor = nativeIndex ?? 0
    } else if (
      delta !== undefined &&
      (delta < 0 || (tab.nativeCanGoForward && !page.newVisit)) &&
      tab.history[target] &&
      sameUrl(tab.history[target], url)
    ) {
      position.historyIndex = target
    } else if (delta !== undefined && delta < 0) {
      // Chromium can go further back than our bounded list.
      position = { history: [url, ...tab.history].slice(0, MAX_HISTORY), historyIndex: 0 }
    } else if (!sameUrl(tab.url, url)) {
      position = appendTabVisit(tab, url)
    }
  }
  const next: TabHistory = {
    ...position,
    url,
    nativeIndex,
    nativeFloor,
    pendingNative: undefined,
    legacyStorageHistory,
    nativeCanGoBack: page.canGoBack && (nativeIndex === undefined || nativeIndex > nativeFloor),
    nativeCanGoForward: page.canGoForward,
  }
  return { ...next, ...tabNavigationFlags(next) }
}

export function selectTabTraversal(tab: TabHistory, direction: 'back' | 'forward'): number | 'native' | null {
  const step = direction === 'back' ? -1 : 1
  const adjacent = tab.historyIndex + step
  if (tab.url.startsWith('ton://') || tab.url.startsWith('file:') || tab.legacyStorageHistory) {
    return adjacent >= 0 && adjacent < tab.history.length ? adjacent : null
  }
  const target = tab.history[adjacent]
  const host = target && webHost(target)
  // While loading, Chromium still points at the document we want to return to.
  if (tab.pendingNative && host) return adjacent
  const boundary = target?.startsWith('ton://') || (host && host !== webHost(tab.url))
  if (boundary && sameUrl(tab.url, tab.history[tab.historyIndex])) return adjacent
  if (direction === 'back' ? tab.nativeCanGoBack : tab.nativeCanGoForward) return 'native'
  return target?.startsWith('ton://') || host ? adjacent : null
}

export function tabNavigationFlags(tab: TabHistory): { canGoBack: boolean; canGoForward: boolean } {
  return {
    canGoBack: selectTabTraversal(tab, 'back') !== null,
    canGoForward: selectTabTraversal(tab, 'forward') !== null,
  }
}
