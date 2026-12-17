/**
 * Tab manager for multi-tab browsing.
 * Creates, switches, and manages WebContentsViews.
 */

import type { WebContentsView, BrowserWindow } from 'electron'
import { extractFavicon } from './browser-view'
import { extractDomain, TabSessionManager } from './tabs-session'
import {
  createTabStorageState,
  disposeTabStorageState,
  initStorageListener,
  cancelStorageBrowserLoad,
} from './tabs-storage'
import {
  updateViewBounds,
  updateSidebarBounds,
  invalidateAppearanceCache,
  setBookmarksBarVisibility,
} from './tabs-bounds'
import type { AppearanceSettings, PrivacySettings } from '../../shared/types'
import { ALLOWED_SCHEMES } from './tabs-security'
import type { TabEventDeps } from './tabs-events'
import type { IDisposable } from '../utils/disposable'
import type { OverlayManager } from './overlay-manager'
import type { ProxyManager } from '../proxy/manager'
import type { StorageManager } from '../storage/daemon'
import type { HistoryManager } from '../history/manager'
import type { PaymentInterceptor } from '../wallet/payment-interceptor'

import { DEFAULT_SETTINGS } from '../../shared/defaults'
import { createLogger } from '../../shared/logger'
import { emitContractToRenderer } from '../events/renderer-events'
import { normalizeUrl } from '../../shared/utils/url'
import {
  BrowserUrlSchema,
  pageNavigateContract,
  pageLoadingContract,
  pageTitleContract,
  pageFaviconContract,
  pageZoomContract,
  tabHistoryResetContract,
} from '../../shared/ipc-contract/browsing'
import { ViewRegistry } from './view-registry'
import { attachActiveView } from './tabs-attach'
import {
  RecentSiteView,
  activateTabView,
  closeTabView,
  loadViewUrl,
  rebuildViewsForIsolation,
  safeDetach,
  setupViewEvents,
} from './tabs-view-lifecycle'
import { loadBagFileFor, loadStorageBagFor } from './tabs-storage-navigation'
import { refreshStorageFileListingTheme } from './storage-file-browser-theme'
import { PageZoomController } from './page-zoom'
import type { WebContentsInputHandler } from './browser-shortcuts'

const log = createLogger('tabs')

/** Owns every mutable resource in the main-process browsing lifecycle. */
export class TabManager {
  readonly sessions = new TabSessionManager()
  readonly storage = createTabStorageState()
  readonly views = new ViewRegistry<WebContentsView>()
  readonly recentSiteView = new RecentSiteView()
  private mainWindow: BrowserWindow | null = null
  private proxyPort: number = DEFAULT_SETTINGS.proxyPort
  private onPageBoundsChanged: (() => void) | null = null
  private resizeHandler: (() => void) | null = null
  private storageListenerDisposable: IDisposable | null = null
  private tabEventDeps: TabEventDeps | null = null
  private walletSidebarWidth = 0
  private overlayManager: OverlayManager | null = null
  private sessionsActive = false
  private windowGeneration = 0
  private proxyPortBarrier: Promise<void> = Promise.resolve()
  private proxyPortUpdate: { port: number; flight: Promise<void> } | null = null
  private synchronizedProxyPort: number | null = null
  private readonly pendingSessionCreations = new Set<Promise<Electron.Session>>()
  private readonly navigationEpochByTab = new Map<string, number>()
  private readonly tabModes = new Map<string, 'internal' | 'native'>()
  private activeTabId: string | null = null
  private menuNavigation: { tabId: string; back: boolean; forward: boolean } | null = null
  readonly pageZoom: PageZoomController

  constructor(defaultZoom: number = DEFAULT_SETTINGS.defaultZoom) {
    this.pageZoom = new PageZoomController(
      defaultZoom,
      () => this.getActiveView(),
      () => this.activeTabId,
      (zoom, tabId) => emitContractToRenderer(pageZoomContract, zoom, tabId)
    )
  }

  get window(): BrowserWindow | null {
    return this.mainWindow
  }

  get port(): number {
    return this.proxyPort
  }

  get sidebarWidth(): number {
    return this.walletSidebarWidth
  }

  get overlay(): OverlayManager | null {
    return this.overlayManager
  }

  get eventDependencies(): TabEventDeps {
    if (!this.tabEventDeps) throw new Error('Tab manager event dependencies are not initialized.')
    return this.tabEventDeps
  }

  get defaultZoom(): number {
    return this.pageZoom.defaultZoom
  }

  attachWindow(
    win: BrowserWindow,
    port: number,
    deps: TabManagerDeps,
    handleInput: WebContentsInputHandler = () => undefined,
    onPageBoundsChanged?: () => void
  ): void {
    this.detachWindow()
    this.windowGeneration += 1
    this.mainWindow = win
    this.onPageBoundsChanged = onPageBoundsChanged ?? null
    setBookmarksBarVisibility(win, false)
    this.proxyPort = port
    if (this.synchronizedProxyPort !== port) this.synchronizedProxyPort = null

    this.overlayManager = deps.overlayManager
    this.tabEventDeps = {
      historyManager: deps.historyManager,
      overlayManager: deps.overlayManager,
      storage: this.storage,
      getMenuNavigation: (id) =>
        this.activeTabId === id && this.menuNavigation?.tabId === id ? this.menuNavigation : null,
      cancelNavigation: (tabId) => this.cancelNavigation(tabId),
      captureNavigation: (tabId, view) => this.captureNavigation(tabId, view),
      handleInput,
    }
    this.sessions.initialize({
      paymentInterceptor: deps.paymentInterceptor,
    })
    this.sessionsActive = true
    this.storage.storageManager = deps.storageManager

    this.storageListenerDisposable?.dispose()
    this.storageListenerDisposable = initStorageListener(this.storage, deps.proxyManager)
    this.resizeHandler = () => {
      const activeView = this.views.getActive()
      if (this.mainWindow && activeView) {
        updateViewBounds(activeView, this.mainWindow, this.walletSidebarWidth)
      }
    }
    this.mainWindow.on('resize', this.resizeHandler)
  }

  captureWindowGeneration(): number {
    return this.windowGeneration
  }

  ownsWindowGeneration(generation: number): boolean {
    return this.mainWindow !== null && this.windowGeneration === generation
  }

  async getSessionForDomain(domain: string, firstPartyIsolation?: boolean): Promise<Electron.Session> {
    while (true) {
      let barrier = this.proxyPortBarrier
      await barrier
      if (barrier !== this.proxyPortBarrier) continue
      const creation = this.sessions.getSessionForDomain(domain, this.proxyPort, firstPartyIsolation)
      this.pendingSessionCreations.add(creation)
      try {
        const session = await creation
        while (barrier !== this.proxyPortBarrier) {
          barrier = this.proxyPortBarrier
          await barrier
        }
        return session
      } finally {
        this.pendingSessionCreations.delete(creation)
      }
    }
  }

  updateProxyPort(port: number): Promise<void> {
    if (this.proxyPortUpdate?.port === port) return this.proxyPortUpdate.flight
    if (!this.proxyPortUpdate && this.synchronizedProxyPort === port) return this.proxyPortBarrier
    this.recentSiteView.clear()
    this.proxyPort = port
    this.synchronizedProxyPort = null
    const update = this.proxyPortBarrier
      .catch(() => undefined)
      .then(async () => {
        await Promise.allSettled([...this.pendingSessionCreations])
        await this.sessions.updateProxyPort(port)
        this.synchronizedProxyPort = port
      })
    this.proxyPortBarrier = update
    this.proxyPortUpdate = { port, flight: update }
    update.then(
      () => {
        if (this.proxyPortUpdate?.flight === update) this.proxyPortUpdate = null
      },
      () => {
        if (this.proxyPortUpdate?.flight === update) this.proxyPortUpdate = null
      }
    )
    return update
  }

  updateSidebarWidth(width: number): void {
    const activeView = this.getActiveView()
    if (!activeView || !this.mainWindow) return
    updateSidebarBounds(activeView, this.mainWindow, width, this.walletSidebarWidth)
    this.onPageBoundsChanged?.()
  }

  updateBookmarksBarVisibility(visible: boolean): void {
    const win = this.mainWindow
    if (!win || !setBookmarksBarVisibility(win, visible)) return
    this.refreshActivePageBounds()
  }

  updateWalletSidebarWidth(width: number): void {
    this.walletSidebarWidth = width
    this.refreshActivePageBounds()
  }

  onAppearanceSettingsChanged(settings?: AppearanceSettings): void {
    invalidateAppearanceCache()
    this.refreshActivePageBounds(settings)
    for (const view of this.views.values()) {
      void refreshStorageFileListingTheme(view.webContents, settings).catch((error) => {
        log.debug('Storage theme refresh ended during navigation:', error)
      })
    }
  }

  private refreshActivePageBounds(settings?: AppearanceSettings): void {
    const view = this.getActiveView()
    if (!view || !this.mainWindow) return
    // Overlays are siblings of tab views and own their own geometry.
    updateViewBounds(view, this.mainWindow, this.walletSidebarWidth, settings)
    this.onPageBoundsChanged?.()
  }

  applyDefaultZoom(defaultZoom: number): void {
    this.recentSiteView.clear()
    this.pageZoom.applyDefault(defaultZoom, this.views.values())
  }

  emitActiveZoom(): void {
    this.pageZoom.emit()
  }

  async onPrivacySettingsChanged(previous: PrivacySettings, current: PrivacySettings): Promise<void> {
    this.recentSiteView.clear()
    if (previous.firstPartyIsolation !== current.firstPartyIsolation) {
      await rebuildViewsForIsolation(this, current.firstPartyIsolation ?? true)
    }
    this.sessions.onPrivacySettingsChanged(current)
  }

  createTab(tabId: string, initialUrl?: string): Promise<boolean> {
    return createTabFor(this, tabId, initialUrl)
  }

  hasTab(tabId: string): boolean {
    return this.tabModes.has(tabId)
  }

  registerTab(tabId: string, mode: 'internal' | 'native' = 'native'): boolean {
    if (this.hasTab(tabId)) return false
    this.tabModes.set(tabId, mode)
    return true
  }

  useNativeView(tabId: string): void {
    if (this.hasTab(tabId)) this.tabModes.set(tabId, 'native')
  }

  usesNativeView(tabId: string): boolean {
    return this.tabModes.get(tabId) === 'native'
  }

  unregisterTab(tabId: string): void {
    this.tabModes.delete(tabId)
    if (this.menuNavigation?.tabId === tabId) this.menuNavigation = null
    if (this.activeTabId === tabId) this.activeTabId = null
  }

  activateTab(tabId: string): boolean {
    if (!this.hasTab(tabId)) return false
    this.activeTabId = tabId
    return true
  }

  clearTabs(): void {
    this.tabModes.clear()
    this.menuNavigation = null
    this.activeTabId = null
  }

  setMenuNavigation(tabId: string, back: boolean, forward: boolean): boolean {
    if (tabId !== this.activeTabId) return false
    this.menuNavigation = { tabId, back, forward }
    return true
  }

  closeTab(tabId: string): boolean {
    return closeTabFor(this, tabId)
  }

  switchTab(tabId: string): boolean {
    return switchTabFor(this, tabId)
  }

  getActiveView(): WebContentsView | null {
    const id = this.activeTabId
    return id && this.usesNativeView(id) ? this.views.get(id) : null
  }

  getActiveTabId(): string | null {
    return this.activeTabId
  }

  reloadActivePage(ignoreCache: boolean): boolean {
    const view = this.getActiveView()
    if (!view || view.webContents.isDestroyed()) return false
    if (this.activeTabId) this.cancelNavigation(this.activeTabId)
    if (ignoreCache) view.webContents.reloadIgnoringCache()
    else view.webContents.reload()
    return true
  }

  stopActivePage(): boolean {
    if (this.views.activeViewId !== this.activeTabId) return false
    const view = this.getActiveView()
    if (!view || view.webContents.isDestroyed()) return false
    if (this.activeTabId) this.cancelNavigation(this.activeTabId)
    view.webContents.stop()
    this.showActiveView()
    return true
  }

  resolveSenderIdentity(sender: Electron.WebContents): string | null {
    for (const [tabId, { view }] of this.views.entries()) {
      if (view.webContents === sender) return this.sessions.getTabDomain(tabId) ?? null
    }
    return null
  }

  hideAllViews(tabId?: string): void {
    // An internal navigation retains the document for Back, even across tab switches.
    if (tabId && this.hasTab(tabId)) this.tabModes.set(tabId, 'internal')
    hideAllViewsFor(this, tabId)
  }

  showActiveView(): void {
    showActiveViewFor(this)
  }

  navigateInTab(tabId: string, url: string): Promise<boolean> {
    return navigateInTabFor(this, tabId, url)
  }

  beginNavigation(tabId: string): number {
    const view = this.views.get(tabId)
    if (view) {
      cancelStorageBrowserLoad(this.storage, view.webContents.id)
    }
    const epoch = (this.navigationEpochByTab.get(tabId) ?? 0) + 1
    this.navigationEpochByTab.set(tabId, epoch)
    return epoch
  }

  ownsNavigation(tabId: string, epoch: number): boolean {
    return this.navigationEpochByTab.get(tabId) === epoch
  }

  captureNavigation(tabId: string, view: WebContentsView): () => boolean {
    const generation = this.captureWindowGeneration()
    const epoch = this.navigationEpochByTab.get(tabId)
    return () =>
      this.ownsWindowGeneration(generation) &&
      this.hasTab(tabId) &&
      this.views.get(tabId) === view &&
      !view.webContents.isDestroyed() &&
      this.navigationEpochByTab.get(tabId) === epoch
  }

  cancelNavigation(tabId: string): void {
    this.beginNavigation(tabId)
  }

  forgetNavigation(tabId?: string): void {
    if (tabId) this.navigationEpochByTab.delete(tabId)
    else this.navigationEpochByTab.clear()
  }

  loadStorageBag(tabId: string, bagId: string): Promise<void> {
    return loadStorageBagFor(this, tabId, bagId)
  }

  loadBagFile(tabId: string, bagId: string, relativePath: string): Promise<void> {
    return loadBagFileFor(this, tabId, bagId, relativePath)
  }

  dispose(): void {
    this.detachWindow()
    if (this.sessionsActive) {
      this.sessions.dispose()
      this.sessionsActive = false
    }
  }

  detachWindow(win?: BrowserWindow): void {
    if (!this.mainWindow || (win && this.mainWindow !== win)) return
    this.windowGeneration += 1
    this.recentSiteView.clear()
    cleanupTabViewsFor(this)
    this.storageListenerDisposable?.dispose()
    this.storageListenerDisposable = null
    this.detachResizeHandler()
    this.walletSidebarWidth = 0
    this.mainWindow = null
    this.onPageBoundsChanged = null
    this.overlayManager = null
    this.tabEventDeps = null
    this.sessions.detachWindow()
    disposeTabStorageState(this.storage)
  }

  private detachResizeHandler(): void {
    if (this.resizeHandler && this.mainWindow) this.mainWindow.off('resize', this.resizeHandler)
    this.resizeHandler = null
  }
}

/** Dependencies needed to initialize the tab manager */
export interface TabManagerDeps {
  overlayManager: OverlayManager
  proxyManager: ProxyManager
  storageManager: StorageManager
  historyManager: HistoryManager
  paymentInterceptor: PaymentInterceptor
}

function normalizeExternalTabUrl(url: string): string | null {
  const normalized = normalizeUrl(url.includes('://') ? url : `http://${url}`)
  if (!BrowserUrlSchema.safeParse(normalized).success) return null
  try {
    return ALLOWED_SCHEMES.includes(new URL(normalized).protocol) ? normalized : null
  } catch {
    return null
  }
}

async function createTabFor(manager: TabManager, tabId: string, initialUrl?: string): Promise<boolean> {
  if (!manager.window) return false
  const navigationUrl =
    initialUrl && !initialUrl.startsWith('ton://') ? normalizeExternalTabUrl(initialUrl) : initialUrl
  if (navigationUrl === null) {
    log.error('Invalid navigation URL')
    return false
  }
  if (!manager.registerTab(tabId, navigationUrl?.startsWith('ton://') ? 'internal' : 'native')) return false
  // Match the renderer's selection order before asynchronous session creation can reorder tabs.
  const previousTabId = manager.getActiveTabId()
  manager.switchTab(tabId)
  if (!navigationUrl || navigationUrl.startsWith('ton://')) return true
  const generation = manager.captureWindowGeneration()
  let createdView: WebContentsView | null = null

  try {
    const domain = extractDomain(navigationUrl)
    const session = await manager.getSessionForDomain(domain)
    if (!manager.ownsWindowGeneration(generation) || !manager.hasTab(tabId) || manager.views.has(tabId)) return false

    createdView = manager.recentSiteView.acquire(session, domain, manager.defaultZoom)
    setupViewEvents(manager, createdView, tabId)
    manager.sessions.setTabDomain(tabId, domain)

    loadViewUrl(manager, createdView, tabId, navigationUrl)
    if (manager.getActiveTabId() === tabId) {
      manager.showActiveView()
      manager.emitActiveZoom()
    }
    return true
  } catch (error) {
    log.error(`Failed to create tab ${tabId}:`, error)
    if (!manager.ownsWindowGeneration(generation) || !manager.hasTab(tabId)) return false
    const wasActive = manager.getActiveTabId() === tabId
    if (createdView && manager.views.get(tabId) !== createdView && !createdView.webContents.isDestroyed()) {
      createdView.webContents.close()
    }
    manager.closeTab(tabId)
    if (wasActive && previousTabId && manager.hasTab(previousTabId)) manager.switchTab(previousTabId)
    return false
  }
}

function closeTabFor(manager: TabManager, tabId: string): boolean {
  const view = manager.views.get(tabId)
  if (!manager.hasTab(tabId)) return false

  if (view) {
    manager.recentSiteView.prepare(view, manager.sessions.getTabDomain(tabId), manager.defaultZoom)
    closeTabView(manager, view, 'closeTab')
    manager.views.remove(tabId)
  }

  manager.sessions.cleanupDomainForTab(tabId)
  manager.forgetNavigation(tabId)
  manager.unregisterTab(tabId)

  return true
}

function switchTabFor(manager: TabManager, tabId: string): boolean {
  if (!manager.window) return false
  manager.overlay?.hideAll()
  if (!manager.hasTab(tabId)) return false

  const currentView = manager.getActiveView()
  if (currentView) {
    safeDetach(manager, currentView, 'switchTab')
  }
  manager.activateTab(tabId)
  const view = manager.getActiveView()
  if (view) {
    activateTabView(manager, tabId, view)
  } else {
    manager.views.deactivate()
  }
  manager.emitActiveZoom()

  return true
}

function hideAllViewsFor(manager: TabManager, tabId?: string): void {
  if (!manager.window) return
  const targetTabId = tabId ?? manager.getActiveTabId()
  if (targetTabId) manager.cancelNavigation(targetTabId)
  if (targetTabId !== manager.getActiveTabId()) return
  manager.overlay?.hideAll()

  const activeView = manager.views.getActive()
  if (activeView) {
    safeDetach(manager, activeView, 'hideAllViews')
  }
  manager.views.deactivate()
}

function showActiveViewFor(manager: TabManager): void {
  const tabId = manager.getActiveTabId()
  const view = manager.getActiveView()
  if (tabId && view) activateTabView(manager, tabId, view)
}

function cleanupTabViewsFor(manager: TabManager): void {
  manager.hideAllViews()

  for (const [, { view }] of manager.views.entries()) {
    closeTabView(manager, view, 'cleanup')
  }
  manager.views.clear()
  manager.clearTabs()
  manager.forgetNavigation()
}

async function navigateInTabFor(manager: TabManager, tabId: string, url: string): Promise<boolean> {
  if (!manager.hasTab(tabId)) return false
  const generation = manager.captureWindowGeneration()

  const navigateUrl = normalizeExternalTabUrl(url)
  if (navigateUrl === null) {
    log.error('Invalid navigation URL')
    return false
  }

  const navigationEpoch = manager.beginNavigation(tabId)

  const domain = extractDomain(navigateUrl)
  let view = manager.views.get(tabId)
  if (!view) {
    let session: Electron.Session
    try {
      session = await manager.getSessionForDomain(domain)
    } catch (error) {
      log.error(`Failed to create session for ${domain}:`, error)
      return false
    }
    if (
      !manager.ownsWindowGeneration(generation) ||
      !manager.ownsNavigation(tabId, navigationEpoch) ||
      !manager.hasTab(tabId)
    )
      return false
    try {
      view = manager.recentSiteView.acquire(session, domain, manager.defaultZoom)
      setupViewEvents(manager, view, tabId)
      manager.sessions.setTabDomain(tabId, domain)
      manager.sessions.updateDomainActivity(domain)
      manager.useNativeView(tabId)
      loadViewUrl(manager, view, tabId, navigateUrl)
      if (manager.getActiveTabId() === tabId) {
        manager.views.activate(tabId)
        manager.emitActiveZoom()
        attachActiveView(manager, view, tabId, generation)
      }
      return true
    } catch (error) {
      if (view && manager.views.get(tabId) === view) manager.views.remove(tabId)
      if (view && !view.webContents.isDestroyed()) view.webContents.close()
      log.error(`Failed to create view for ${domain}:`, error)
      return false
    }
  }
  const currentDomain = manager.sessions.getTabDomain(tabId)

  if (currentDomain && currentDomain !== domain) {
    log.debug('Domain changed, recreating view')

    let newSession: Electron.Session
    try {
      newSession = await manager.getSessionForDomain(domain)
    } catch (error) {
      log.error(`Failed to create session for ${domain}:`, error)
      return false
    }
    if (
      !manager.ownsWindowGeneration(generation) ||
      !manager.ownsNavigation(tabId, navigationEpoch) ||
      manager.views.get(tabId) !== view
    )
      return false

    let newView: WebContentsView | undefined
    try {
      newView = manager.recentSiteView.acquire(newSession, domain, manager.defaultZoom)
      setupViewEvents(manager, newView, tabId)
    } catch (error) {
      if (newView && !newView.webContents.isDestroyed()) newView.webContents.close()
      log.error(`Failed to create view for ${domain}:`, error)
      return false
    }
    manager.recentSiteView.prepare(view, currentDomain, manager.defaultZoom, newView)
    closeTabView(manager, view, 'domain change')
    manager.sessions.setTabDomain(tabId, domain)
    manager.sessions.updateDomainActivity(domain)
    manager.useNativeView(tabId)
    loadViewUrl(manager, newView, tabId, navigateUrl)
    emitContractToRenderer(tabHistoryResetContract, tabId, navigateUrl)

    if (manager.getActiveTabId() === tabId) {
      manager.views.activate(tabId)
      manager.emitActiveZoom()
      attachActiveView(manager, newView, tabId, generation)
    }
  } else {
    manager.sessions.setTabDomain(tabId, domain)
    manager.sessions.updateDomainActivity(domain)
    manager.useNativeView(tabId)

    if (manager.getActiveTabId() === tabId && manager.window) {
      manager.views.activate(tabId)
      if (!manager.window.contentView.children.includes(view)) {
        manager.window.contentView.addChildView(view)
        updateViewBounds(view, manager.window, manager.sidebarWidth)
      }
    }

    // Returning from a React route can reveal the retained document without
    // appending another native history entry or deleting its forward history.
    if (view.webContents.getURL() === new URL(navigateUrl).href && !view.webContents.isLoading()) {
      emitContractToRenderer(pageNavigateContract, {
        tabId,
        url: view.webContents.getURL(),
        nativeIndex: view.webContents.navigationHistory.getActiveIndex(),
        canGoBack: view.webContents.navigationHistory.canGoBack(),
        canGoForward: view.webContents.navigationHistory.canGoForward(),
      })
      emitContractToRenderer(pageLoadingContract, false, tabId)
      emitContractToRenderer(pageTitleContract, view.webContents.getTitle().slice(0, 4_096), tabId)
      const isCurrent = manager.captureNavigation(tabId, view)
      void extractFavicon(view)
        .then((favicon) => {
          if (favicon && isCurrent()) emitContractToRenderer(pageFaviconContract, favicon, tabId)
        })
        .catch((error) => log.debug('Retained page favicon unavailable:', error))
      return true
    }

    loadViewUrl(manager, view, tabId, navigateUrl)
  }

  return true
}
