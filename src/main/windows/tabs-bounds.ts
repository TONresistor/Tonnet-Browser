/**
 * View bounds calculation for WebContentsViews.
 * Computes position and size based on layout settings (tabs, bookmarks, status bar, sidebar).
 */

import { WebContentsView, BrowserWindow } from 'electron'
import { UI_DIMENSIONS } from '../../shared/constants'
import { getSetting, type AppearanceSettings } from '../settings'
import { APPEARANCE_CACHE_VALIDITY_MS as CACHE_VALIDITY_MS } from './constants'

const { TABBAR_HEIGHT, NAVBAR_HEIGHT, BOOKMARKS_HEIGHT, STATUSBAR_HEIGHT, DEFAULT_SIDEBAR_WIDTH } = UI_DIMENSIONS

// Cache for appearance settings to avoid redundant getSetting() calls during resize
interface AppearanceCache {
  showStatusBar: boolean
  isVertical: boolean
  timestamp: number
}
let appearanceCache: AppearanceCache | null = null
// The shell reports the rendered row, not just the bookmarks-bar preference.
const bookmarksBarVisibility = new WeakMap<BrowserWindow, boolean>()

export function setBookmarksBarVisibility(win: BrowserWindow, visible: boolean): boolean {
  if ((bookmarksBarVisibility.get(win) ?? false) === visible) return false
  bookmarksBarVisibility.set(win, visible)
  return true
}

/** Invalidate the appearance cache (call when settings change). */
export function invalidateAppearanceCache(): void {
  appearanceCache = null
}

/** Get cached appearance settings or refresh cache. */
export function getAppearanceSettings(settings?: AppearanceSettings): AppearanceCache {
  const now = Date.now()

  if (settings) {
    appearanceCache = {
      showStatusBar: settings.showStatusBar,
      isVertical: settings.tabOrientation === 'vertical',
      timestamp: now,
    }
    return appearanceCache
  }

  if (appearanceCache && now - appearanceCache.timestamp < CACHE_VALIDITY_MS) {
    return appearanceCache
  }

  const appearance: AppearanceSettings = getSetting('appearance')
  appearanceCache = {
    showStatusBar: appearance.showStatusBar,
    isVertical: appearance.tabOrientation === 'vertical',
    timestamp: now,
  }

  return appearanceCache
}

/** Update bounds of a WebContentsView based on current window size and layout settings. */
export function updateViewBounds(
  view: WebContentsView,
  win: BrowserWindow,
  walletSidebarWidth: number,
  settings?: AppearanceSettings
): void {
  const appearance = getAppearanceSettings(settings)
  const sidebarWidth = settings?.sidebarWidth ?? getSetting('appearance').sidebarWidth ?? DEFAULT_SIDEBAR_WIDTH
  setPageBounds(view, win, appearance, sidebarWidth, walletSidebarWidth)
}

/** Update bounds for sidebar resize (vertical layout only), using the width before it is saved. */
export function updateSidebarBounds(
  view: WebContentsView,
  win: BrowserWindow,
  sidebarWidth: number,
  walletSidebarWidth: number
): void {
  const appearance = getAppearanceSettings()
  if (!appearance.isVertical) return
  setPageBounds(view, win, appearance, sidebarWidth, walletSidebarWidth)
}

function setPageBounds(
  view: WebContentsView,
  win: BrowserWindow,
  { isVertical, showStatusBar }: AppearanceCache,
  sidebarWidth: number,
  walletSidebarWidth: number
): void {
  const bounds = win.getContentBounds()
  let chromeHeight = NAVBAR_HEIGHT
  if (!isVertical) {
    chromeHeight += TABBAR_HEIGHT
  }
  if (bookmarksBarVisibility.get(win)) {
    chromeHeight += BOOKMARKS_HEIGHT
  }

  const verticalWidth =
    bounds.width < UI_DIMENSIONS.COMPACT_TABS_BELOW ? UI_DIMENSIONS.COMPACT_SIDEBAR_WIDTH : sidebarWidth
  const x = isVertical ? verticalWidth : 0
  view.setBounds({
    x,
    y: chromeHeight,
    width: bounds.width - x - walletSidebarWidth,
    height: bounds.height - chromeHeight - (showStatusBar ? STATUSBAR_HEIGHT : 0),
  })
}
