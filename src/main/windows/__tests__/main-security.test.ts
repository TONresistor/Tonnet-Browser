import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'

const { app } = vi.hoisted(() => ({ app: { isPackaged: true } }))
vi.mock('electron', () => ({ app, BrowserWindow: vi.fn() }))
import { getMainRendererUrl, guardMainWindowNavigation, isTrustedRendererUrl } from '../main'

afterEach(() => {
  app.isPackaged = true
  vi.unstubAllEnvs()
})

describe('privileged main window navigation', () => {
  it('allows only the renderer document, including startup query and route hash', () => {
    expect(isTrustedRendererUrl('app://bundle/index.html?retry=1#/settings')).toBe(true)
    for (const url of [
      'app://evil/index.html',
      'app://overlay/index.html',
      'app://bundle/other.html',
      'app://user@bundle/index.html',
      'https://bundle/index.html',
      'about:blank',
      'invalid',
    ])
      expect(isTrustedRendererUrl(url)).toBe(false)
  })

  it('uses the configured dev document only in development', () => {
    vi.stubEnv('ELECTRON_RENDERER_URL', 'http://localhost:5173/')
    expect(getMainRendererUrl()).toBe('app://bundle/index.html')
    expect(isTrustedRendererUrl('http://localhost:5173/')).toBe(false)
    app.isPackaged = false
    expect(isTrustedRendererUrl('http://localhost:5173/?retry=1#/settings')).toBe(true)
    expect(isTrustedRendererUrl('http://localhost:5174/')).toBe(false)
    expect(isTrustedRendererUrl('http://localhost:5173/other')).toBe(false)
    expect(isTrustedRendererUrl('app://bundle/index.html')).toBe(false)
  })

  it.each(['will-navigate', 'will-redirect'])('guards %s while preserving renderer reloads', (event) => {
    const webContents = new EventEmitter()
    guardMainWindowNavigation({ webContents } as never)
    const preventDefault = vi.fn()
    webContents.emit(event, { preventDefault }, 'https://evil.invalid/')
    expect(preventDefault).toHaveBeenCalledOnce()
    preventDefault.mockClear()
    webContents.emit(event, { preventDefault }, 'app://bundle/index.html?retry=1')
    expect(preventDefault).not.toHaveBeenCalled()
  })
})
