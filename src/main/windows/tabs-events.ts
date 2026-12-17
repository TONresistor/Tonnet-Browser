/**
 * Event listeners for tab WebContentsViews.
 * Handles navigation events, loading states, favicon extraction, and context menus.
 */

import { WebContentsView } from 'electron'
import { loadStorageBrowser, loadErrorPage } from './tabs-storage'
import { refreshStorageFileListingTheme } from './storage-file-browser-theme'
import { extractFavicon } from './browser-view'
import { createLogger } from '../../shared/logger'
import { emitContractToRenderer } from '../events/renderer-events'
import {
  BrowserUrlSchema,
  browserShortcutContract,
  contextOpenLinkContract,
  pageFaviconContract,
  pageLoadingContract,
  pageNavigateContract,
  pageTitleContract,
} from '../../shared/ipc-contract/browsing'
import { CONTEXT_MENU_WIDTH } from './constants'
import { clipboard } from 'electron'
import { DisposableStore, onWebContents } from '../utils/disposable'
import type { WebContentsInputHandler } from './browser-shortcuts'
import type { HistoryManager } from '../history/manager'
import type { OverlayManager } from './overlay-manager'
import type { OverlayMenuItem } from '../../shared/types'
import type { TabStorageState } from './tabs-storage'

const log = createLogger('tabs-events')
const PAGE_SCROLLBAR_CSS = `
  * { scrollbar-color: rgb(160 160 160 / 80%) transparent !important; }
  :root { scrollbar-width: thin !important; scrollbar-gutter: auto !important; }
`

function isInternalPresentationUrl(url: string): boolean {
  return url.startsWith('data:') || url.startsWith('file:')
}

function isPublishablePageUrl(url: string): boolean {
  if (isInternalPresentationUrl(url)) return false
  if (BrowserUrlSchema.safeParse(url).success) return true
  log.event('warn', 'page.url.rejected', 'page URL exceeds the browser contract', { length: url.length })
  return false
}

// History has the tightest title limit among the consumers of page metadata.
const boundedTitle = (title: string): string => title.slice(0, 4_096)

/** Dependencies needed by setupViewEventListeners */
export interface TabEventDeps {
  historyManager: HistoryManager
  overlayManager: OverlayManager
  storage: TabStorageState
  getMenuNavigation(tabId: string): { back: boolean; forward: boolean } | null
  cancelNavigation(tabId: string): void
  captureNavigation(tabId: string, view: WebContentsView): () => boolean
  handleInput: WebContentsInputHandler
}

/** Set up non-security event listeners on a view (loading, navigation, favicon, context menu). */
export function setupViewEventListeners(view: WebContentsView, tabId: string, deps: TabEventDeps): DisposableStore {
  const { historyManager, overlayManager, storage } = deps

  const store = new DisposableStore()
  let startIndex: number | undefined

  // Chromium moves its cursor before a traversal starts, but only on commit for a new visit.
  store.add(
    onWebContents(
      view.webContents,
      'did-start-navigation',
      (details: Electron.WebContentsDidStartNavigationEventParams) => {
        if (details.isMainFrame) startIndex = view.webContents.navigationHistory.getActiveIndex()
      }
    )
  )

  store.add(onWebContents(view.webContents, 'before-input-event', deps.handleInput))

  store.add(
    onWebContents(view.webContents, 'dom-ready', () => {
      if (view.webContents.isDestroyed()) return
      void view.webContents
        .insertCSS(PAGE_SCROLLBAR_CSS, { cssOrigin: 'user' })
        .catch((error) => log.debug('Failed to style page scrollbars:', error))
    })
  )

  store.add(
    onWebContents(view.webContents, 'did-start-loading', () => {
      emitContractToRenderer(pageLoadingContract, true, tabId)
    })
  )

  store.add(
    onWebContents(view.webContents, 'did-stop-loading', () => {
      startIndex = undefined
      emitContractToRenderer(pageLoadingContract, false, tabId)
    })
  )

  const handleNavigate = (_e: unknown, url: string): void => {
    if (!isPublishablePageUrl(url)) return
    const nativeIndex = view.webContents.navigationHistory.getActiveIndex()
    const newVisit = startIndex !== undefined && nativeIndex > startIndex
    startIndex = undefined
    emitContractToRenderer(pageNavigateContract, {
      tabId,
      url,
      nativeIndex,
      newVisit,
      canGoBack: view.webContents.navigationHistory.canGoBack(),
      canGoForward: view.webContents.navigationHistory.canGoForward(),
    })
    historyManager.addEntry(url, boundedTitle(view.webContents.getTitle()))
  }
  store.add(onWebContents(view.webContents, 'did-navigate', handleNavigate))
  store.add(
    onWebContents(view.webContents, 'did-navigate-in-page', (event: unknown, url: string, isMainFrame: boolean) => {
      if (isMainFrame) handleNavigate(event, url)
    })
  )

  store.add(
    onWebContents(view.webContents, 'page-title-updated', (_e: unknown, title: string) => {
      const safeTitle = boundedTitle(title)
      emitContractToRenderer(pageTitleContract, safeTitle, tabId)

      const url = view.webContents.getURL()
      if (isPublishablePageUrl(url)) historyManager.addEntry(url, safeTitle, undefined, false)
    })
  )

  store.add(
    onWebContents(view.webContents, 'did-finish-load', async () => {
      const isCurrent = deps.captureNavigation(tabId, view)
      if (!isCurrent()) return
      const pageUrl = view.webContents.getURL()
      if (isInternalPresentationUrl(pageUrl)) {
        await refreshStorageFileListingTheme(view.webContents).catch((error) => {
          log.debug('Storage theme refresh ended during navigation:', error)
        })
        return
      }
      const domain = URL.parse(pageUrl)?.hostname
      // Empty pages can only fall back to Storage if the proxy found a bag.
      // Check those first, without waiting for a second network request for the icon.
      if (domain?.endsWith('.ton') && storage.storageBagCache?.has(domain)) {
        try {
          const empty = await view.webContents.executeJavaScript(
            '!document.body || (document.body.innerHTML.trim().length < 50 && document.body.innerText.trim().length < 10)'
          )
          if (!isCurrent()) return
          if (empty) {
            await loadStorageBrowser(storage, view, domain, isCurrent)
            return
          }
        } catch (error) {
          log.debug('Storage page detection or fallback failed:', error)
        }
      }

      if (!isCurrent()) return
      try {
        const favicon = await extractFavicon(view)
        if (favicon && isCurrent()) emitContractToRenderer(pageFaviconContract, favicon, tabId)
      } catch (error) {
        log.debug(`Failed to extract favicon for tab ${tabId}:`, error)
      }
    })
  )

  // Handle load failures
  store.add(
    onWebContents(
      view.webContents,
      'did-fail-load',
      (_event: unknown, errorCode: number, errorDescription: string, validatedURL: string, isMainFrame: boolean) => {
        if (!isMainFrame) return
        const isCurrent = deps.captureNavigation(tabId, view)
        if (!isCurrent()) return
        if (errorCode === -3 || errorCode === -2 || errorCode === 0) {
          return
        }

        if (validatedURL.startsWith('data:') || validatedURL.startsWith('file:')) {
          return
        }

        log.event('warn', 'page.load.failed', 'page load failed', { errorCode, errorDescription })

        try {
          const url = new URL(validatedURL)
          if (url.hostname.endsWith('.ton')) {
            loadStorageBrowser(storage, view, url.hostname, isCurrent).catch(() => {
              if (isCurrent()) loadErrorPage(view, `${errorDescription} (${errorCode})`, validatedURL)
            })
            return
          }
        } catch (err) {
          log.debug('URL parse failed in did-fail-load:', err)
        }

        loadErrorPage(view, `${errorDescription} (${errorCode})`, validatedURL)
      }
    )
  )

  // Context menu for web pages (overlay instead of native menu)
  store.add(
    onWebContents(view.webContents, 'context-menu', (_e: unknown, params: Electron.ContextMenuParams) => {
      const items: OverlayMenuItem[] = []

      // Text editing options
      if (params.isEditable) {
        items.push(
          { id: 'cut', label: 'Cut', disabled: !params.editFlags.canCut },
          { id: 'copy', label: 'Copy', disabled: !params.editFlags.canCopy },
          { id: 'paste', label: 'Paste', disabled: !params.editFlags.canPaste },
          { id: '_sep1', label: '', separator: true },
          { id: 'select-all', label: 'Select All' }
        )
      } else if (params.selectionText) {
        items.push({ id: 'copy', label: 'Copy' })
      }

      // Link options
      if (params.linkURL && BrowserUrlSchema.safeParse(params.linkURL).success) {
        if (items.length > 0) items.push({ id: '_sep2', label: '', separator: true })
        items.push(
          { id: 'open-link-new-tab', label: 'Open Link in New Tab', data: { url: params.linkURL } },
          { id: 'copy-link', label: 'Copy Link Address', data: { url: params.linkURL } }
        )
      }

      // Image options
      if (params.hasImageContents && params.srcURL) {
        if (items.length > 0) items.push({ id: '_sep3', label: '', separator: true })
        items.push({ id: 'copy-image-url', label: 'Copy Image Address', data: { url: params.srcURL } })
      }

      // Navigation options
      const navigation = deps.getMenuNavigation(tabId)
      if (items.length > 0) items.push({ id: '_sep4', label: '', separator: true })
      items.push(
        { id: 'back', label: 'Back', disabled: !navigation?.back },
        { id: 'forward', label: 'Forward', disabled: !navigation?.forward },
        { id: 'reload', label: 'Reload' }
      )

      if (items.length === 0) return

      // Calculate menu height: ~36px per item, 1px per separator, 8px padding
      const visibleItems = items.filter((i) => !i.separator).length
      const separators = items.filter((i) => i.separator).length
      const menuH = visibleItems * 36 + separators * 9 + 8
      const menuW = CONTEXT_MENU_WIDTH

      // Clamp to window bounds
      const winBounds = view.getBounds()
      const menuX = Math.max(0, Math.min(params.x, winBounds.width - menuW))
      const menuY = Math.max(0, Math.min(params.y, winBounds.height - menuH))

      // Offset by view position in window
      const offsetX = winBounds.x + menuX
      const offsetY = winBounds.y + menuY

      overlayManager.show(
        'page-context-menu',
        { x: offsetX, y: offsetY, width: menuW, height: menuH },
        { type: 'menu', items },
        (actionType, actionData) => {
          const d = actionData as Record<string, string>
          switch (actionType) {
            case 'cut':
              view.webContents.cut()
              break
            case 'copy':
              view.webContents.copy()
              break
            case 'paste':
              view.webContents.paste()
              break
            case 'select-all':
              view.webContents.selectAll()
              break
            case 'open-link-new-tab':
              if (BrowserUrlSchema.safeParse(d.url).success) emitContractToRenderer(contextOpenLinkContract, d.url)
              break
            case 'copy-link':
            case 'copy-image-url':
              void clipboard.writeText(d.url).catch((error) => log.error('Failed to copy URL:', error))
              break
            case 'back':
            case 'forward':
              if (deps.getMenuNavigation(tabId)?.[actionType]) {
                emitContractToRenderer(browserShortcutContract, { action: actionType })
              }
              break
            case 'reload':
              deps.cancelNavigation(tabId)
              view.webContents.reload()
              break
            case 'dismiss':
              break
          }
          overlayManager.hide('page-context-menu')
        }
      )
    })
  )

  // Log preload errors (moved from browser-view.ts for lifecycle management)
  store.add(
    onWebContents(view.webContents, 'preload-error', (_event: unknown, preloadPath: string, error: Error) => {
      log.error(`[preload-error] ${preloadPath}: ${error.message}`)
    })
  )

  return store
}
