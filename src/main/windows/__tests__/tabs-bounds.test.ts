import type { BrowserWindow, WebContentsView } from 'electron'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { UI_DIMENSIONS } from '../../../shared/constants'
import { AppearanceSettingsSchema } from '../../../shared/schemas'
import { getSetting } from '../../settings'
import { invalidateAppearanceCache, updateSidebarBounds, updateViewBounds } from '../tabs-bounds'

vi.mock('../../settings', () => ({ getSetting: vi.fn() }))

const { TABBAR_HEIGHT, NAVBAR_HEIGHT, BOOKMARKS_HEIGHT, STATUSBAR_HEIGHT } = UI_DIMENSIONS

function createLayout() {
  const contentBounds = { x: 0, y: 0, width: 1000, height: 700 }
  const win = { getContentBounds: () => contentBounds } as BrowserWindow
  const setBounds = vi.fn()
  const view = { setBounds } as unknown as WebContentsView
  return { contentBounds, win, view, setBounds }
}

describe('status bar space in tab view bounds', () => {
  beforeEach(() => invalidateAppearanceCache())

  it.each([
    { tabOrientation: 'horizontal', showBookmarksBar: false, top: NAVBAR_HEIGHT + TABBAR_HEIGHT, left: 0 },
    {
      tabOrientation: 'horizontal',
      showBookmarksBar: true,
      top: NAVBAR_HEIGHT + TABBAR_HEIGHT + BOOKMARKS_HEIGHT,
      left: 0,
    },
    { tabOrientation: 'vertical', showBookmarksBar: false, top: NAVBAR_HEIGHT, left: 240 },
    { tabOrientation: 'vertical', showBookmarksBar: true, top: NAVBAR_HEIGHT + BOOKMARKS_HEIGHT, left: 240 },
  ])('resizes immediately for $tabOrientation tabs (bookmarks: $showBookmarksBar)', (layout) => {
    const { view, win, contentBounds, setBounds } = createLayout()
    const shown = AppearanceSettingsSchema.parse({
      tabOrientation: layout.tabOrientation,
      showBookmarksBar: layout.showBookmarksBar,
      sidebarWidth: 240,
    })
    const hidden = { ...shown, showStatusBar: false }
    const rightPanelWidth = 280
    const coordinates = { x: layout.left, y: layout.top, width: contentBounds.width - layout.left - rightPanelWidth }
    vi.mocked(getSetting).mockReturnValue(shown)

    updateViewBounds(view, win, rightPanelWidth)
    expect(setBounds).toHaveBeenLastCalledWith({ ...coordinates, height: 700 - layout.top - STATUSBAR_HEIGHT })

    // Settings reconciliation receives the new appearance before it is committed.
    updateViewBounds(view, win, rightPanelWidth, hidden)
    expect(setBounds).toHaveBeenLastCalledWith({ ...coordinates, height: 700 - layout.top })

    contentBounds.height = 760
    updateViewBounds(view, win, rightPanelWidth)
    expect(setBounds).toHaveBeenLastCalledWith({ ...coordinates, height: 760 - layout.top })

    vi.mocked(getSetting).mockReturnValue(hidden)
    invalidateAppearanceCache()
    updateViewBounds(view, win, rightPanelWidth)
    expect(setBounds).toHaveBeenLastCalledWith({ ...coordinates, height: 760 - layout.top })

    updateViewBounds(view, win, rightPanelWidth, shown)
    expect(setBounds).toHaveBeenLastCalledWith({ ...coordinates, height: 760 - layout.top - STATUSBAR_HEIGHT })
  })

  it('preserves the chosen status bar space when resizing vertical tabs', () => {
    const { view, win, setBounds } = createLayout()
    const top = NAVBAR_HEIGHT + BOOKMARKS_HEIGHT
    const appearance = AppearanceSettingsSchema.parse({ tabOrientation: 'vertical', showStatusBar: false })
    vi.mocked(getSetting).mockReturnValue(appearance)

    updateSidebarBounds(view, win, 180)
    expect(setBounds).toHaveBeenLastCalledWith({ x: 180, y: top, width: 820, height: 700 - top })

    updateViewBounds(view, win, 0, { ...appearance, showStatusBar: true })
    updateSidebarBounds(view, win, 200)
    expect(setBounds).toHaveBeenLastCalledWith({ x: 200, y: top, width: 800, height: 700 - top - STATUSBAR_HEIGHT })
  })
})
