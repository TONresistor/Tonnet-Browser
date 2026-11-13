/**
 * Main window reference.
 * Stores and provides access to the main BrowserWindow.
 */

import { app, BrowserWindow } from 'electron'

let mainWindow: BrowserWindow | null = null

export function setMainWindow(win: BrowserWindow): void {
  mainWindow = win

  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null
  })
}

export function getMainWindow(): BrowserWindow | null {
  return mainWindow
}

export function getMainRendererUrl(): string {
  return !app.isPackaged && process.env.ELECTRON_RENDERER_URL
    ? process.env.ELECTRON_RENDERER_URL
    : 'app://bundle/index.html'
}

export function isTrustedRendererUrl(value: string): boolean {
  try {
    const url = new URL(value)
    const expected = new URL(getMainRendererUrl())
    return (
      url.protocol === expected.protocol &&
      url.host === expected.host &&
      url.pathname === expected.pathname &&
      !url.username &&
      !url.password
    )
  } catch {
    return false
  }
}

export function guardMainWindowNavigation(win: BrowserWindow): void {
  const guard = (event: Electron.Event, url: string): void => {
    if (!isTrustedRendererUrl(url)) event.preventDefault()
  }
  win.webContents.on('will-navigate', guard)
  win.webContents.on('will-redirect', guard)
}
