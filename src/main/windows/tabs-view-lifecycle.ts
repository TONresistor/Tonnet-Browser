import { WebContentsView } from 'electron'
import { createBrowserView } from './browser-view'
import { updateViewBounds } from './tabs-bounds'
import { loadErrorPage } from './tabs-storage'
import { setupSecurityHandlers } from './tabs-security'
import { setupViewEventListeners, type TabEventDeps } from './tabs-events'
import { attachActiveView } from './tabs-attach'
import { extractDomain, type TabSessionManager } from './tabs-session'
import { DisposableStore } from '../utils/disposable'
import { isAbortedNavigation } from './navigation-failure'
import { createLogger } from '../../shared/logger'
import type { BrowserWindow } from 'electron'
import type { TabStorageState } from './tabs-storage'
import type { ViewRegistry } from './view-registry'

import { transferStorageListingOwnership } from './storage-file-browser-theme'

const log = createLogger('tabs')

const REOPEN_TTL_MS = 30_000

interface ReopenSlot {
  domain: string
  session: Electron.Session
  view?: WebContentsView
  ready: boolean
  expiry: NodeJS.Timeout
  cancel?: () => void
}

/** One fresh, blank renderer for the last TON Site. Never reuse a site's live document. */
export class RecentSiteView {
  private slot: ReopenSlot | null = null

  prepare(previous: WebContentsView, domain: string | undefined, zoom: number, next?: WebContentsView): void {
    const wc = previous.webContents
    if (!domain?.endsWith('.ton') || wc.isDestroyed() || URL.parse(wc.getURL())?.hostname !== domain) return
    this.clear()
    const slot: ReopenSlot = {
      domain,
      session: wc.session,
      ready: false,
      expiry: setTimeout(() => this.clear(), REOPEN_TTL_MS),
    }
    this.slot = slot

    // Do not compete with an in-progress navigation for a renderer process.
    const start = () => {
      if (this.slot !== slot) return
      slot.cancel = undefined
      void this.prepareBlank(slot, zoom)
    }
    if (next) {
      next.webContents.once('did-stop-loading', start)
      slot.cancel = () => next.webContents.removeListener('did-stop-loading', start)
    } else {
      const timer = setTimeout(start, 0)
      slot.cancel = () => clearTimeout(timer)
    }
  }

  private async prepareBlank(slot: ReopenSlot, zoom: number): Promise<void> {
    try {
      slot.view = createBrowserView(slot.session, zoom)
      await slot.view.webContents.loadURL('about:blank')
      slot.ready = true
    } catch {
      if (this.slot === slot) this.clear()
    }
  }

  acquire(session: Electron.Session, domain: string, zoom: number): WebContentsView {
    const slot = this.slot
    if (!slot || slot.session !== session || slot.domain !== domain) return createBrowserView(session, zoom)
    const view = slot.view
    if (
      !slot.ready ||
      !view ||
      view.webContents.isDestroyed() ||
      view.webContents.isCrashed() ||
      view.webContents.getURL() !== 'about:blank'
    ) {
      this.clear()
      return createBrowserView(session, zoom)
    }

    this.slot = null
    clearTimeout(slot.expiry)
    // Remove our local entry before the tab listeners publish native back/forward state.
    view.webContents.once('did-navigate', () => {
      const history = view.webContents.navigationHistory
      if (history.getActiveIndex() > 0 && history.getEntryAtIndex(0)?.url === 'about:blank') {
        history.removeEntryAtIndex(0)
      }
    })
    return view
  }

  clear(): void {
    const slot = this.slot
    if (!slot) return
    this.slot = null
    clearTimeout(slot.expiry)
    slot.cancel?.()
    if (slot.view && !slot.view.webContents.isDestroyed()) slot.view.webContents.close()
  }
}

export interface TabViewLifecycleManager {
  readonly window: BrowserWindow | null
  readonly sidebarWidth: number
  readonly sessions: TabSessionManager
  readonly storage: TabStorageState
  readonly views: ViewRegistry<WebContentsView>
  readonly eventDependencies: TabEventDeps
  readonly defaultZoom: number
  captureWindowGeneration(): number
  ownsWindowGeneration(generation: number): boolean
  getSessionForDomain(domain: string, firstPartyIsolation?: boolean): Promise<Electron.Session>
  getActiveTabId(): string | null
  useNativeView(tabId: string): void
  usesNativeView(tabId: string): boolean
  hasTab(tabId: string): boolean
  cancelNavigation(tabId: string): void
  ownsNavigation(tabId: string, epoch: number): boolean
  captureNavigation(tabId: string, view: WebContentsView): () => boolean
  navigateInTab(tabId: string, url: string): Promise<boolean>
  emitActiveZoom(): void
}

function createViewEventStore(manager: TabViewLifecycleManager, view: WebContentsView, tabId: string): DisposableStore {
  const store = new DisposableStore()
  try {
    store.add(setupViewEventListeners(view, tabId, manager.eventDependencies))
    store.add(
      setupSecurityHandlers(
        view,
        tabId,
        (url) => {
          if (manager.views.get(tabId) !== view || !manager.usesNativeView(tabId)) return true
          const currentDomain = manager.sessions.getTabDomain(tabId)
          if (!currentDomain) return false
          if (currentDomain === extractDomain(url)) {
            manager.cancelNavigation(tabId)
            if (manager.views.activeViewId === tabId) {
              attachActiveView(manager, view, tabId, manager.captureWindowGeneration())
            }
            return false
          }
          void manager.navigateInTab(tabId, url).catch((error) => log.error('Cross-domain navigation failed:', error))
          return true
        },
        () => manager.captureNavigation(tabId, view)
      )
    )
    return store
  } catch (error) {
    store.dispose()
    throw error
  }
}

export function loadViewUrl(manager: TabViewLifecycleManager, view: WebContentsView, tabId: string, url: string): void {
  const isCurrent = manager.captureNavigation(tabId, view)
  void view.webContents.loadURL(url).catch((error: Error) => {
    if (isAbortedNavigation(error) || !isCurrent()) return
    log.error('loadURL failed:', error)
    loadErrorPage(view, error.message, url)
  })
}

export function setupViewEvents(manager: TabViewLifecycleManager, view: WebContentsView, tabId: string): void {
  const store = createViewEventStore(manager, view, tabId)
  if (manager.views.has(tabId)) manager.views.replace(tabId, view, store)
  else manager.views.add(tabId, view, store)
}

export function safeDetach(manager: TabViewLifecycleManager, view: WebContentsView, context?: string): void {
  if (!manager.window) return
  try {
    manager.window.contentView.removeChildView(view)
  } catch {
    if (context) log.debug(`View not attached during ${context}`)
  }
}

export function activateTabView(manager: TabViewLifecycleManager, tabId: string, view: WebContentsView): void {
  if (!manager.window || manager.views.get(tabId) !== view) return
  manager.window.contentView.addChildView(view)
  updateViewBounds(view, manager.window, manager.sidebarWidth)
  manager.views.activate(tabId)
}

export function closeTabView(manager: TabViewLifecycleManager, view: WebContentsView, reason: string): void {
  manager.storage.fileBrowserCache.delete(view.webContents.id)
  safeDetach(manager, view, reason)
  view.webContents.close()
}

export async function rebuildViewsForIsolation(
  manager: TabViewLifecycleManager,
  firstPartyIsolation: boolean
): Promise<void> {
  const generation = manager.captureWindowGeneration()
  const prepared: Array<{
    tabId: string
    previous: WebContentsView
    next: WebContentsView
    events: DisposableStore
    url: string
  }> = []

  try {
    for (const [tabId, { view: previous }] of manager.views.entries()) {
      const identity = manager.sessions.getTabDomain(tabId)
      if (!identity) continue
      const session = await manager.getSessionForDomain(identity, firstPartyIsolation)
      const next = createBrowserView(session, manager.defaultZoom)
      const events = createViewEventStore(manager, next, tabId)
      prepared.push({ tabId, previous, next, events, url: previous.webContents.getURL() })
    }
    if (!manager.ownsWindowGeneration(generation)) throw new Error('Browser window changed during session rebuild')
    if (prepared.some((item) => manager.views.get(item.tabId) !== item.previous)) {
      throw new Error('Browser tabs changed during session rebuild')
    }

    for (const item of prepared) {
      manager.views.replace(item.tabId, item.next, item.events)
      const cachedBrowser = manager.storage.fileBrowserCache.get(item.previous.webContents.id)
      if (cachedBrowser) manager.storage.fileBrowserCache.set(item.next.webContents.id, cachedBrowser)
      transferStorageListingOwnership(item.previous.webContents, item.next.webContents, item.url)
      closeTabView(manager, item.previous, 'privacy isolation change')
      if (manager.views.activeViewId === item.tabId && manager.window) {
        activateTabView(manager, item.tabId, item.next)
        manager.emitActiveZoom()
      }
      if (item.url) {
        loadViewUrl(manager, item.next, item.tabId, item.url)
      }
    }
  } catch (error) {
    for (const item of prepared) {
      if (manager.views.get(item.tabId) !== item.next) item.events.dispose()
      if (manager.views.get(item.tabId) !== item.next && !item.next.webContents.isDestroyed()) {
        item.next.webContents.close()
      }
    }
    throw error
  }
}

export async function ensureViewIdentity(
  manager: TabViewLifecycleManager,
  tabId: string,
  identity: string,
  navigationEpoch?: number
): Promise<WebContentsView> {
  if (!manager.hasTab(tabId)) throw new Error(`Tab not found: ${tabId}`)
  if (navigationEpoch !== undefined && !manager.ownsNavigation(tabId, navigationEpoch)) {
    throw new Error(`Navigation superseded during identity resolution: ${tabId}`)
  }
  const currentView = manager.views.get(tabId)
  if (currentView && manager.sessions.getTabDomain(tabId) === identity) {
    manager.useNativeView(tabId)
    return currentView
  }

  const generation = manager.captureWindowGeneration()
  const session = await manager.getSessionForDomain(identity)
  if (
    !manager.ownsWindowGeneration(generation) ||
    !manager.hasTab(tabId) ||
    manager.views.get(tabId) !== currentView ||
    (navigationEpoch !== undefined && !manager.ownsNavigation(tabId, navigationEpoch))
  ) {
    throw new Error(`Tab changed during identity resolution: ${tabId}`)
  }

  const nextView = createBrowserView(session, manager.defaultZoom)
  try {
    setupViewEvents(manager, nextView, tabId)
    if (currentView) {
      closeTabView(manager, currentView, 'identity change')
      manager.sessions.cleanupDomainForTab(tabId)
    }
    manager.sessions.setTabDomain(tabId, identity)
    manager.sessions.updateDomainActivity(identity)
    manager.useNativeView(tabId)
    if (manager.getActiveTabId() === tabId && manager.window) {
      activateTabView(manager, tabId, nextView)
      manager.emitActiveZoom()
    }
    return nextView
  } catch (error) {
    if (manager.views.get(tabId) === nextView) manager.views.remove(tabId)
    if (!nextView.webContents.isDestroyed()) nextView.webContents.close()
    throw error
  }
}
