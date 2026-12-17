import { describe, expect, it, vi } from 'vitest'
import { LIGHT_BASE_COLORS } from '../../../shared/theme-tokens'
import { AppearanceSettingsSchema } from '../../../shared/schemas'
import { getSetting } from '../../settings'
import {
  loadStorageFileListing,
  refreshStorageFileListingTheme,
  STORAGE_THEME_STYLE,
  storageThemeCss,
  transferStorageListingOwnership,
} from '../storage-file-browser-theme'

vi.mock('../../settings', () => ({ getSetting: vi.fn() }))

const light = AppearanceSettingsSchema.parse({
  theme: 'custom:light',
  customThemes: [{ id: 'light', name: 'Light', colors: LIGHT_BASE_COLORS, isDark: false, createdAt: 0, updatedAt: 0 }],
})
const stock = AppearanceSettingsSchema.parse({})

describe('Storage listing theme', () => {
  it('preserves the stock appearance and bounds custom colors to numeric HSL', () => {
    expect(storageThemeCss(stock)).toBe('')
    expect(storageThemeCss(light)).toContain('--bg: hsl(210 30% 96%)')
    expect(storageThemeCss(light)).toContain('rgba(0,0,0,0.12)')
    const invalid = {
      ...light,
      customThemes: [{ ...light.customThemes[0], colors: { ...LIGHT_BASE_COLORS, card: '210 121% 92%' } }],
    }
    expect(storageThemeCss(invalid)).toEqual(storageThemeCss(light))
  })

  it('puts the theme in the first listing render and updates only the exact owned document', async () => {
    vi.mocked(getSetting).mockReturnValue(light)
    let url = 'https://example.invalid'
    const wc = {
      isDestroyed: () => false,
      getURL: () => url,
      loadURL: vi.fn(async (value: string) => {
        url = value
      }),
      executeJavaScriptInIsolatedWorld: vi.fn().mockResolvedValue(undefined),
    }
    await refreshStorageFileListingTheme(wc as never, light)
    expect(wc.executeJavaScriptInIsolatedWorld).not.toHaveBeenCalled()

    await loadStorageFileListing(wc as never, '<html>' + STORAGE_THEME_STYLE + '</html>')
    const listingUrl = url
    expect(decodeURIComponent(url)).toContain('--bg: hsl(210 30% 96%)')
    await refreshStorageFileListingTheme(wc as never, stock)
    expect(wc.loadURL).toHaveBeenCalledOnce()
    expect(wc.executeJavaScriptInIsolatedWorld).toHaveBeenCalledWith(1004, [
      expect.objectContaining({ code: expect.stringContaining(`location.href !== ${JSON.stringify(listingUrl)}`) }),
    ])

    const replacement = {
      isDestroyed: () => false,
      getURL: () => listingUrl,
      executeJavaScriptInIsolatedWorld: vi.fn().mockResolvedValue(undefined),
    }
    transferStorageListingOwnership(wc as never, replacement as never, 'file:///example/bag/index.html')
    await refreshStorageFileListingTheme(replacement as never, light)
    expect(replacement.executeJavaScriptInIsolatedWorld).not.toHaveBeenCalled()
    transferStorageListingOwnership(wc as never, replacement as never, listingUrl)
    await refreshStorageFileListingTheme(replacement as never, light)
    expect(replacement.executeJavaScriptInIsolatedWorld).toHaveBeenCalledOnce()

    url = 'file:///example/bag/index.html'
    await refreshStorageFileListingTheme(wc as never, light)
    expect(wc.executeJavaScriptInIsolatedWorld).toHaveBeenCalledOnce()
    expect(wc.loadURL).toHaveBeenCalledOnce()
  })
})
