/** Theme only the internally generated Storage listing, never the bag's own documents. */

import type { WebContents } from 'electron'
import { LIGHT_BASE_COLORS, type ThemeColorValues } from '../../shared/theme-tokens'
import { getSetting, type AppearanceSettings } from '../settings'

export const STORAGE_THEME_STYLE = '<style id="storage-explorer-theme"></style>'
const currentListings = new WeakMap<WebContents, string>()
const themeKeys = [
  'backgroundSecondary',
  'card',
  'cardForeground',
  'textSecondary',
  'primary',
  'border',
  'icon',
] as const
type Colors = Pick<ThemeColorValues, (typeof themeKeys)[number]>

function safeHsl(value: string): string | null {
  const components = /^(\d{1,3}(?:\.\d{1,8})?) (\d{1,3}(?:\.\d{1,8})?)% (\d{1,3}(?:\.\d{1,8})?)%$/.exec(value)
  if (!components) return null
  const [h, s, l] = components.slice(1).map(Number)
  if (h > 360 || s > 100 || l > 100) return null
  return `hsl(${h} ${s}% ${l}%)`
}

export function storageThemeCss(appearance: AppearanceSettings): string {
  if (!appearance.theme.startsWith('custom:')) return ''
  const id = appearance.theme.slice('custom:'.length)
  const theme = appearance.customThemes.find((item) => item.id === id)
  if (!theme) return ''

  const parseColors = (colors: Colors) => Object.fromEntries(themeKeys.map((key) => [key, safeHsl(colors[key])]))
  let colors = parseColors(theme.colors)
  if (Object.values(colors).some((color) => color === null)) {
    if (theme.isDark) return ''
    colors = parseColors(LIGHT_BASE_COLORS)
  }
  const shade = theme.isDark ? '100%' : '0%'
  return `
    :root {
      --bg: ${colors.backgroundSecondary};
      --panel: ${colors.card};
      --fg: ${colors.cardForeground};
      --muted: ${colors.textSecondary};
      --primary: ${colors.primary};
      --surface: hsl(0 0% ${shade} / 0.06);
      --surface-hover: hsl(0 0% ${shade} / 0.08);
      --divider: hsl(0 0% ${shade} / 0.1);
      --border: ${colors.border};
    }
    .card { box-shadow: 0 10px 30px -6px rgba(0,0,0,${theme.isDark ? '0.45' : '0.12'}); }
    .file-table .col-icon svg { stroke: ${colors.icon}; }
  `
}

export function loadStorageFileListing(wc: WebContents, html: string): Promise<void> {
  const css = storageThemeCss(getSetting('appearance'))
  const themed = html.replace(STORAGE_THEME_STYLE, `<style id="storage-explorer-theme">${css}</style>`)
  const url = `data:text/html;charset=utf-8,${encodeURIComponent(themed)}`
  currentListings.set(wc, url)
  return wc.loadURL(url)
}

export function transferStorageListingOwnership(previous: WebContents, replacement: WebContents, url: string): void {
  if (currentListings.get(previous) === url) currentListings.set(replacement, url)
}

export async function refreshStorageFileListingTheme(wc: WebContents, appearance?: AppearanceSettings): Promise<void> {
  const expectedUrl = currentListings.get(wc)
  if (!expectedUrl || wc.isDestroyed() || wc.getURL() !== expectedUrl) return
  const css = storageThemeCss(appearance ?? getSetting('appearance'))
  // Check the document again in the update itself: navigation could have started
  // since getURL(). Leave the same DOM and history entry in place.
  await wc.executeJavaScriptInIsolatedWorld(1004, [
    {
      code: `(() => {
        if (location.href !== ${JSON.stringify(expectedUrl)}) return;
        const style = document.getElementById('storage-explorer-theme');
        if (style?.tagName === 'STYLE' && style.textContent !== ${JSON.stringify(css)}) {
          style.textContent = ${JSON.stringify(css)};
        }
      })()`,
    },
  ])
}
