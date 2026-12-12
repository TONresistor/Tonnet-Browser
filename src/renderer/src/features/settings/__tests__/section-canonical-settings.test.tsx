import { Window } from 'happy-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppSettingsSchema } from '@shared/types'
import type { SettingsChangedEvent } from '@shared/ipc-events'
import type { BridgeConfig } from '@shared/bridge-config'
import type { WalletSectionHandle } from '../components/sections/WalletSection'
import type { BridgeSectionHandle } from '../components/sections/BridgeSection'
import type { Http402SectionHandle } from '../components/sections/Http402ExperimentalPanel'
import { searchSettings } from '../components/constants'

describe('settings search', () => {
  const labels: Record<string, string> = {
    'sections.appearance': 'Apparence',
    'appearance.zoom.default': 'Zoom par défaut',
    'general.homepage': "Page d'accueil",
    'general.customHomepage': 'URL personnalisée',
    'sections.experimental': 'Expérimental',
    'advanced.experimental.title': 'Fonctionnalités expérimentales',
    'advanced.experimental.http402': 'Paiements HTTP 402',
  }
  const translate = (key: string, options?: { defaultValue: string }) => labels[key] ?? options?.defaultValue ?? key

  it('finds a localized setting without accents and returns its section and row label', () => {
    expect(searchSettings('ZOOM defaut', translate)).toEqual([
      {
        key: 'appearance.zoom.default',
        section: 'appearance',
        sectionLabel: 'Apparence',
        rowLabel: 'Zoom par défaut',
      },
    ])
  })

  it('finds sections and routes the custom URL alias to the homepage row', () => {
    expect(searchSettings('appare', translate)).toEqual([
      { key: 'appearance', section: 'appearance', sectionLabel: 'Apparence' },
    ])
    expect(searchSettings('URL personnalisee', translate)).toEqual([
      { key: 'general.homepage', section: 'general', sectionLabel: 'General', rowLabel: "Page d'accueil" },
    ])
    expect(searchSettings(' ', translate)).toEqual([])
    expect(searchSettings('unknown query', translate)).toEqual([])
  })

  it('finds the experimental page by its title and opens its payment setting there', () => {
    expect(searchSettings('fonctionnalites experimentales', translate)).toEqual([
      { key: 'experimental', section: 'experimental', sectionLabel: 'Expérimental' },
    ])
    expect(searchSettings('HTTP 402', translate)).toEqual([
      {
        key: 'advanced.experimental.http402',
        section: 'experimental',
        sectionLabel: 'Expérimental',
        rowLabel: 'Paiements HTTP 402',
      },
    ])
  })
})

const mocks = vi.hoisted(() => ({
  settingsListeners: new Set<(event: SettingsChangedEvent) => void>(),
  setSettings: vi.fn(),
  applySettings: vi.fn(),
  resetSettings: vi.fn(),
  getWalletSettings: vi.fn(),
  updateWalletSettings: vi.fn(),
  getBridgeConfig: vi.fn(),
  setBridgeConfig: vi.fn(),
  getBridgeSettings: vi.fn(),
  updateBridgeSettings: vi.fn(),
  getBridgePermissions: vi.fn(),
  revokeBridgePermission: vi.fn(),
  restartBridge: vi.fn(),
}))

vi.mock('@/features/settings/client', () => ({
  settingsClient: {
    isAvailable: () => true,
    set: mocks.setSettings,
    apply: mocks.applySettings,
    reset: mocks.resetSettings,
    diagnostics: { get: async () => ({ enabled: false, until: null }) },
    onChanged: vi.fn((listener: (event: SettingsChangedEvent) => void) => {
      mocks.settingsListeners.add(listener)
      return () => mocks.settingsListeners.delete(listener)
    }),
  },
}))

vi.mock('@/features/browser/navigation', () => ({ browserNavigation: { navigateActiveTab: vi.fn() } }))
vi.mock('@/features/bookmarks/public', () => ({ useBookmarksCount: () => 0 }))

vi.mock('@/features/wallet/client', () => ({
  walletClient: {
    getSettings: mocks.getWalletSettings,
    updateSettings: mocks.updateWalletSettings,
    onSettingsChanged: vi.fn((listener: (event: SettingsChangedEvent) => void) => {
      mocks.settingsListeners.add(listener)
      return () => mocks.settingsListeners.delete(listener)
    }),
  },
}))

vi.mock('@/features/bridge/client', () => ({
  bridgeClient: {
    getConfig: mocks.getBridgeConfig,
    setConfig: mocks.setBridgeConfig,
    getSettings: mocks.getBridgeSettings,
    updateSettings: mocks.updateBridgeSettings,
    getPermissions: mocks.getBridgePermissions,
    revokePermission: mocks.revokeBridgePermission,
    restart: mocks.restartBridge,
  },
}))

vi.mock('@/features/settings/components/sections/WalletManagementPanel', () => ({
  WalletManagementPanel: () => null,
}))

vi.mock('@/features/settings/components/sections/ConnectedAppsPanel', () => ({
  ConnectedAppsPanel: () => null,
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

vi.mock('@/logger', () => ({
  createLogger: () => ({ error: vi.fn() }),
}))

const bridgeConfig: BridgeConfig = {
  version: 1,
  websocket: {},
  namespaces: {
    lite: {},
    wallet: {},
    subscribe: {},
    dns: {},
    subscribe_trace: { enabled: false },
    adnl: { enabled: false },
    overlay: { enabled: false },
    dht: { enabled: false },
    jetton: { enabled: false },
    nft: { enabled: false },
    sbt: { enabled: false },
    payment: { enabled: false },
    network: { enabled: false },
  },
}

let cleanup: (() => Promise<void>) | null = null

function installDom(): void {
  const browser = new Window({ url: 'http://localhost' })
  const globals: Record<string, unknown> = {
    window: browser,
    document: browser.document,
    navigator: browser.navigator,
    Node: browser.Node,
    Element: browser.Element,
    HTMLElement: browser.HTMLElement,
    HTMLButtonElement: browser.HTMLButtonElement,
    HTMLInputElement: browser.HTMLInputElement,
    HTMLIFrameElement: browser.HTMLIFrameElement,
    SVGElement: browser.SVGElement,
    Event: browser.Event,
    MouseEvent: browser.MouseEvent,
    CustomEvent: browser.CustomEvent,
    MutationObserver: browser.MutationObserver,
    getComputedStyle: browser.getComputedStyle.bind(browser),
    requestAnimationFrame: browser.requestAnimationFrame.bind(browser),
    cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser),
    IS_REACT_ACT_ENVIRONMENT: true,
  }
  for (const [name, value] of Object.entries(globals)) vi.stubGlobal(name, value)
}

async function renderSection<Props extends object>(
  component: React.ComponentType<Props>,
  props: Props
): Promise<HTMLDivElement> {
  const React = await import('react')
  const { act } = React
  const { createRoot } = await import('react-dom/client')
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => {
    root.render(React.createElement(component, props))
  })
  cleanup = async () => {
    await act(async () => root.unmount())
    container.remove()
  }
  return container
}

async function emitSettings(event: SettingsChangedEvent): Promise<void> {
  const { act } = await import('react')
  await act(async () => {
    for (const listener of mocks.settingsListeners) listener(event)
  })
}

function option(container: HTMLElement, label: string): HTMLButtonElement {
  const button = Array.from(container.querySelectorAll('button')).find((candidate) => candidate.textContent === label)
  if (!button) throw new Error(`Missing option ${label}`)
  return button
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

describe('canonical settings sections', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
    mocks.settingsListeners.clear()
    installDom()
    mocks.updateWalletSettings.mockResolvedValue({ success: true })
    mocks.setBridgeConfig.mockResolvedValue({ success: true })
    mocks.updateBridgeSettings.mockResolvedValue({ success: true })
    mocks.getBridgePermissions.mockResolvedValue([])
    mocks.revokeBridgePermission.mockResolvedValue({ success: true })
    mocks.restartBridge.mockResolvedValue({ success: true })
  })

  afterEach(async () => {
    await cleanup?.()
    cleanup = null
    vi.unstubAllGlobals()
  })

  async function mountSettings(section: 'wallet' | 'bridge') {
    const { act } = await import('react')
    const { usePreferencesStore } = await import('../preferences-store')
    const { useUIStore } = await import('../ui-store')
    const { SettingsPage } = await import('../components/SettingsPage')
    const initial = AppSettingsSchema.parse({})
    mocks.getWalletSettings.mockResolvedValue(initial.wallet)
    mocks.getBridgeSettings.mockResolvedValue(initial.bridge)
    mocks.getBridgeConfig.mockResolvedValue(bridgeConfig)
    mocks.applySettings.mockImplementation(async (patch) => {
      const settings = AppSettingsSchema.parse(patch)
      for (const [category, values] of Object.entries(patch)) {
        for (const listener of mocks.settingsListeners) listener({ category, values: values as object, settings })
      }
      return settings
    })
    mocks.resetSettings.mockImplementation(async () => {
      for (const listener of mocks.settingsListeners) listener({ reset: true, settings: initial })
      return { success: true, settings: initial }
    })
    usePreferencesStore.setState({ isLoaded: true })
    useUIStore.getState().setSettingsActiveSection(section)
    const container = await renderSection(SettingsPage, {})
    const click = (label: string) => act(async () => option(container, label).click())
    const toggle = (label: string) =>
      container.querySelector<HTMLButtonElement>(`[role="switch"][aria-label="${label}"]`)
    return { container, click, toggle, act }
  }

  it.each(['saveChanges', 'discard'])('can %s for Wallet and Bridge from Network', async (action) => {
    const { container, click, toggle, act } = await mountSettings('wallet')
    const indexer = 'wallet.indexerEnabled'
    const jetton = 'bridge.namespaces.labels.jetton'

    await act(async () => toggle(indexer)!.click())
    await click('sections.bridge')
    expect(toggle(indexer)).toBeNull()
    await act(async () => toggle(jetton)!.click())
    await click('bridge.policyDeny')
    await click('sections.wallet')
    expect(toggle(indexer)?.getAttribute('aria-checked')).toBe('true')
    expect(toggle(jetton)).toBeNull()
    await click('sections.bridge')
    expect(toggle(jetton)?.getAttribute('aria-checked')).toBe('true')
    await click('sections.network')
    expect(container.textContent).toContain('actions.unsavedChanges')
    expect(mocks.updateWalletSettings).not.toHaveBeenCalled()
    expect(mocks.setBridgeConfig).not.toHaveBeenCalled()
    await act(async () => toggle('network.autoConnectLabel')!.click())
    await click(`actions.${action}`)
    expect(container.textContent).not.toContain('actions.unsavedChanges')

    if (action === 'saveChanges') {
      expect(mocks.applySettings).toHaveBeenCalledExactlyOnceWith({
        network: { autoConnect: true },
        wallet: expect.objectContaining({ indexerEnabled: true }),
        bridge: { defaultPolicy: 'deny' },
      })
      expect(mocks.updateWalletSettings).not.toHaveBeenCalled()
      expect(mocks.updateBridgeSettings).not.toHaveBeenCalled()
      expect(mocks.setBridgeConfig).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ namespaces: expect.objectContaining({ jetton: { enabled: true } }) })
      )
      await click('sections.bridge')
      expect(container.textContent).toContain('bridge.restartRequired')
    } else {
      expect(mocks.applySettings).not.toHaveBeenCalled()
      expect(mocks.updateWalletSettings).not.toHaveBeenCalled()
      expect(mocks.setBridgeConfig).not.toHaveBeenCalled()
      expect(toggle('network.autoConnectLabel')?.getAttribute('aria-checked')).toBe('false')
      await click('sections.wallet')
      expect(toggle(indexer)?.getAttribute('aria-checked')).toBe('false')
      await click('sections.bridge')
      expect(toggle(jetton)?.getAttribute('aria-checked')).toBe('false')
    }
  })

  it('keeps newer Wallet and Bridge edits when the first save completes', async () => {
    const { container, click, toggle, act } = await mountSettings('wallet')
    const pending = deferred<void>()
    const apply = mocks.applySettings.getMockImplementation()!
    mocks.applySettings.mockImplementationOnce(async (patch) => {
      await pending.promise
      return apply(patch)
    })
    const endpoint = () => container.querySelector<HTMLInputElement>('[aria-label="wallet.indexerEndpoint"]')!
    const edit = (value: string) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(endpoint(), value)
        endpoint().dispatchEvent(new Event('input', { bubbles: true }))
      })
    await act(async () => toggle('wallet.indexerEnabled')!.click())
    await edit('https://first.example')
    await click('sections.bridge')
    await click('bridge.policyDeny')
    await click('actions.saveChanges')
    expect(mocks.applySettings).toHaveBeenCalledExactlyOnceWith({
      wallet: expect.objectContaining({ indexerEndpoint: 'https://first.example' }),
      bridge: { defaultPolicy: 'deny' },
    })

    await click('bridge.policyAsk')
    await click('sections.wallet')
    await edit('https://second.example')
    await act(async () => pending.resolve())
    expect(endpoint().value).toBe('https://second.example')
    await click('sections.bridge')
    expect(option(container, 'bridge.policyAsk').getAttribute('aria-checked')).toBe('true')
    await click('actions.saveChanges')
    expect(mocks.applySettings).toHaveBeenCalledTimes(2)
    expect(mocks.applySettings).toHaveBeenLastCalledWith({
      wallet: expect.objectContaining({ indexerEndpoint: 'https://second.example' }),
      bridge: { defaultPolicy: 'ask' },
    })
    expect(container.textContent).not.toContain('actions.unsavedChanges')
  })

  it('drops unsaved Bridge configuration on Reset All before a later Network save', async () => {
    const { container, click, toggle, act } = await mountSettings('bridge')
    await act(async () => toggle('bridge.namespaces.labels.jetton')!.click())
    await click('sections.advanced')
    await click('advanced.resetAll')
    await click('advanced.resetAllConfirm')
    expect(mocks.resetSettings).toHaveBeenCalledOnce()
    expect(container.textContent).not.toContain('actions.unsavedChanges')
    await click('sections.network')
    await act(async () => toggle('network.autoConnectLabel')!.click())
    await click('actions.saveChanges')
    expect(mocks.applySettings).toHaveBeenCalledExactlyOnceWith({ network: { autoConnect: true } })
    expect(mocks.setBridgeConfig).not.toHaveBeenCalled()
  })

  it('reveals an invalid Wallet field before writing any changes and preserves drafts for retry', async () => {
    const { container, click, toggle, act } = await mountSettings('wallet')
    const endpoint = () => container.querySelector<HTMLInputElement>('[aria-label="wallet.indexerEndpoint"]')!
    const edit = (value: string) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(endpoint(), value)
        endpoint().dispatchEvent(new Event('input', { bubbles: true }))
      })
    await act(async () => toggle('wallet.indexerEnabled')!.click())
    await edit('')
    await click('sections.bridge')
    await act(async () => toggle('bridge.namespaces.labels.jetton')!.click())
    await click('sections.network')
    await act(async () => toggle('network.autoConnectLabel')!.click())
    await click('actions.saveChanges')
    expect(mocks.applySettings).not.toHaveBeenCalled()
    expect(mocks.setBridgeConfig).not.toHaveBeenCalled()
    expect(endpoint().getAttribute('aria-invalid')).toBe('true')
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('errors.invalidIndexerEndpoint')
    await edit('https://indexer.example')
    await click('actions.saveChanges')
    expect(mocks.applySettings).toHaveBeenCalledExactlyOnceWith({
      network: { autoConnect: true },
      wallet: expect.objectContaining({ indexerEndpoint: 'https://indexer.example' }),
    })
    expect(mocks.setBridgeConfig).toHaveBeenCalledOnce()
    expect(container.textContent).not.toContain('actions.unsavedChanges')
  })

  it('reports a failed Bridge config write and retries only the unsaved part', async () => {
    const { container, click, toggle, act } = await mountSettings('bridge')
    mocks.setBridgeConfig.mockRejectedValueOnce(new Error('unavailable'))
    await act(async () => toggle('bridge.namespaces.labels.jetton')!.click())
    await click('sections.network')
    await act(async () => toggle('network.autoConnectLabel')!.click())
    await click('actions.saveChanges')
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('errors.bridgeSaveFailed')
    expect(toggle('bridge.namespaces.labels.jetton')?.getAttribute('aria-checked')).toBe('true')
    await click('actions.saveChanges')
    expect(mocks.applySettings).toHaveBeenCalledOnce()
    expect(mocks.setBridgeConfig).toHaveBeenCalledTimes(2)
    expect(container.querySelector('[role="alert"]')).toBeNull()
    expect(container.textContent).not.toContain('actions.unsavedChanges')
  })

  it('saves only seeding from the Storage sidebar and leaves unrelated settings pending', async () => {
    const { act } = await import('react')
    const { usePreferencesStore } = await import('../preferences-store')
    const { StorageSidebar } = await import('@/features/storage/components/storage/StorageSidebar')
    const prefs = usePreferencesStore.getState()
    prefs.setDraft('autoConnect', true)
    prefs.setDraft('downloadSpeedLimit', 1024)
    prefs.setDraft('seedingEnabled', true)
    const container = await renderSection(StorageSidebar, {
      filter: 'all',
      counts: { all: 0, downloading: 0, complete: 0 },
      onFilterChange: vi.fn(),
      onAddBag: vi.fn(),
      bag: null,
      bagDetails: null,
      loadingDetails: false,
      detailTab: 'info',
      onTabChange: vi.fn(),
      onOpenFolder: vi.fn(),
      onBrowseFiles: vi.fn(),
      onShowFile: vi.fn(),
      onCopyId: vi.fn(),
      onRemove: vi.fn(),
      onBack: vi.fn(),
    })
    const toggle = container.querySelector<HTMLButtonElement>('[aria-label="storage.actions.seeding"]')!
    expect(toggle.getAttribute('aria-checked')).toBe('false')

    mocks.setSettings.mockResolvedValueOnce({ success: true })
    await act(async () => toggle.click())
    expect(mocks.setSettings).toHaveBeenCalledExactlyOnceWith('storage', { seedingEnabled: true })
    await emitSettings({
      category: 'storage',
      values: { seedingEnabled: true },
      settings: AppSettingsSchema.parse({ storage: { seedingEnabled: true } }),
    })
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    expect(usePreferencesStore.getState()).toMatchObject({
      saved: { autoConnect: false, downloadSpeedLimit: 0, seedingEnabled: true },
      draft: { autoConnect: true, downloadSpeedLimit: 1024, seedingEnabled: true },
      hasChanges: true,
    })
  })

  it('converges the wallet draft and UI on a canonical wallet update', async () => {
    const initial = AppSettingsSchema.parse({
      wallet: {
        indexerEnabled: true,
        indexerEndpoint: 'https://initial.example',
        indexerApiKey: 'initial',
      },
    })
    mocks.getWalletSettings.mockResolvedValue(initial.wallet)
    const React = await import('react')
    const sectionRef = React.createRef<WalletSectionHandle | null>()
    const { WalletSection } = await import('../components/sections/WalletSection')
    const container = await renderSection(WalletSection as React.ComponentType<Record<string, unknown>>, { sectionRef })
    const indexer = container.querySelector('[role="switch"][aria-label="wallet.indexerEnabled"]') as HTMLButtonElement

    await React.act(async () => indexer.click())
    expect(sectionRef.current?.hasChanges).toBe(true)

    const canonical = AppSettingsSchema.parse({
      wallet: {
        indexerEnabled: true,
        indexerEndpoint: 'https://canonical.example',
        indexerApiKey: 'canonical',
      },
    })
    await emitSettings({ category: 'wallet', values: canonical.wallet, settings: canonical })

    const updatedIndexer = container.querySelector('[role="switch"][aria-label="wallet.indexerEnabled"]')
    const endpoint = container.querySelector('[aria-label="wallet.indexerEndpoint"]') as HTMLInputElement
    expect(updatedIndexer?.getAttribute('aria-checked')).toBe('true')
    expect(endpoint.value).toBe('https://canonical.example')
    expect(sectionRef.current?.hasChanges).toBe(false)
  })

  it('converges the wallet state after Reset All', async () => {
    const initial = AppSettingsSchema.parse({ wallet: { indexerEnabled: true } })
    mocks.getWalletSettings.mockResolvedValue(initial.wallet)
    const React = await import('react')
    const sectionRef = React.createRef<WalletSectionHandle | null>()
    const { WalletSection } = await import('../components/sections/WalletSection')
    const container = await renderSection(WalletSection as React.ComponentType<Record<string, unknown>>, { sectionRef })
    const reset = AppSettingsSchema.parse({})

    await emitSettings({ reset: true, settings: reset })

    const indexer = container.querySelector('[role="switch"][aria-label="wallet.indexerEnabled"]')
    expect(indexer?.getAttribute('aria-checked')).toBe('false')
    expect(sectionRef.current?.hasChanges).toBe(false)
  })

  it('preserves an indexer draft across unrelated wallet updates', async () => {
    const initial = AppSettingsSchema.parse({ wallet: { indexerEnabled: false } })
    mocks.getWalletSettings.mockResolvedValue(initial.wallet)
    const React = await import('react')
    const sectionRef = React.createRef<WalletSectionHandle | null>()
    const { WalletSection } = await import('../components/sections/WalletSection')
    const container = await renderSection(WalletSection as React.ComponentType<Record<string, unknown>>, { sectionRef })
    const indexer = container.querySelector('[role="switch"][aria-label="wallet.indexerEnabled"]') as HTMLButtonElement

    await React.act(async () => indexer.click())
    const canonical = AppSettingsSchema.parse({ wallet: { paymentMode: 'manual', indexerEnabled: false } })
    await emitSettings({ category: 'wallet', values: { paymentMode: 'manual' }, settings: canonical })

    expect(indexer.getAttribute('aria-checked')).toBe('true')
    expect(sectionRef.current?.hasChanges).toBe(true)
  })

  it('keeps Reset All authoritative over a late HTTP 402 load', async () => {
    const pending = deferred<ReturnType<typeof AppSettingsSchema.parse>['wallet']>()
    mocks.getWalletSettings.mockReturnValue(pending.promise)
    const React = await import('react')
    const sectionRef = React.createRef<Http402SectionHandle | null>()
    const { Http402ExperimentalPanel } = await import('../components/sections/Http402ExperimentalPanel')
    const container = await renderSection(Http402ExperimentalPanel as React.ComponentType<Record<string, unknown>>, {
      sectionRef,
    })
    const reset = AppSettingsSchema.parse({})

    await emitSettings({ reset: true, settings: reset })
    await React.act(async () => {
      pending.resolve(AppSettingsSchema.parse({ wallet: { paymentMode: 'auto' } }).wallet)
    })

    const enabled = container.querySelector('[role="switch"][aria-label="advanced.experimental.http402"]')
    expect(enabled?.getAttribute('aria-checked')).toBe('false')
    expect(sectionRef.current?.hasChanges).toBe(false)
  })

  it('preserves an HTTP 402 draft across an indexer update', async () => {
    const initial = AppSettingsSchema.parse({ wallet: { paymentMode: 'off' } })
    mocks.getWalletSettings.mockResolvedValue(initial.wallet)
    const React = await import('react')
    const sectionRef = React.createRef<Http402SectionHandle | null>()
    const { ExperimentalSection } = await import('../components/sections/ExperimentalSection')
    const { defaultPreferences } = await import('../preferences-store')
    const onHttp402DirtyChange = vi.fn()
    const container = await renderSection(ExperimentalSection, {
      draft: defaultPreferences,
      setDraft: vi.fn(),
      http402SectionRef: sectionRef,
      onHttp402DirtyChange,
    })
    const enabled = container.querySelector(
      '[role="switch"][aria-label="advanced.experimental.http402"]'
    ) as HTMLButtonElement

    await React.act(async () => enabled.click())
    const canonical = AppSettingsSchema.parse({ wallet: { paymentMode: 'off', indexerEnabled: true } })
    await emitSettings({ category: 'wallet', values: { indexerEnabled: true }, settings: canonical })

    expect(enabled.getAttribute('aria-checked')).toBe('true')
    expect(sectionRef.current?.hasChanges).toBe(true)
    expect(onHttp402DirtyChange).toHaveBeenLastCalledWith(true)
  })

  it('converges bridge settings without replacing the independent bridge config draft', async () => {
    const initial = AppSettingsSchema.parse({ bridge: { defaultPolicy: 'ask' } })
    mocks.getBridgeConfig.mockResolvedValue(bridgeConfig)
    mocks.getBridgeSettings.mockResolvedValue(initial.bridge)
    const React = await import('react')
    const sectionRef = React.createRef<BridgeSectionHandle | null>()
    const { BridgeSection } = await import('../components/sections/BridgeSection')
    const container = await renderSection(BridgeSection, {
      sectionRef,
      restartRequired: false,
      onRestartRequiredChange: vi.fn(),
    })
    const jetton = container.querySelector(
      '[role="switch"][aria-label="bridge.namespaces.labels.jetton"]'
    ) as HTMLButtonElement

    await React.act(async () => jetton.click())
    const canonical = AppSettingsSchema.parse({ bridge: { defaultPolicy: 'deny' } })
    await emitSettings({ category: 'bridge', values: canonical.bridge, settings: canonical })

    expect(option(container, 'bridge.policyDeny').getAttribute('aria-checked')).toBe('true')
    expect(jetton.getAttribute('aria-checked')).toBe('true')
    expect(sectionRef.current?.hasChanges).toBe(true)

    await React.act(async () => sectionRef.current?.discard())
    expect(option(container, 'bridge.policyDeny').getAttribute('aria-checked')).toBe('true')
    expect(jetton.getAttribute('aria-checked')).toBe('false')
    expect(sectionRef.current?.hasChanges).toBe(false)
  })

  it('converges bridge policy and permissions after Reset All', async () => {
    const initial = AppSettingsSchema.parse({
      bridge: {
        defaultPolicy: 'deny',
        permissions: [
          {
            domain: 'persisted.example',
            scope: 'blockchain',
            decision: 'granted',
            grantedAt: 1,
          },
        ],
      },
    })
    mocks.getBridgeConfig.mockResolvedValue(bridgeConfig)
    mocks.getBridgeSettings.mockResolvedValue(initial.bridge)
    mocks.getBridgePermissions.mockResolvedValue(initial.bridge.permissions)
    const React = await import('react')
    const sectionRef = React.createRef<BridgeSectionHandle | null>()
    const { BridgeSection } = await import('../components/sections/BridgeSection')
    const container = await renderSection(BridgeSection, {
      sectionRef,
      restartRequired: false,
      onRestartRequiredChange: vi.fn(),
    })
    const reset = AppSettingsSchema.parse({})

    expect(container.textContent).toContain('persisted.example')
    await emitSettings({ reset: true, settings: reset })

    expect(option(container, 'bridge.policyAsk').getAttribute('aria-checked')).toBe('true')
    expect(container.textContent).not.toContain('persisted.example')
    expect(sectionRef.current?.hasChanges).toBe(false)
  })

  it('preserves a policy draft across permission updates', async () => {
    const initial = AppSettingsSchema.parse({ bridge: { defaultPolicy: 'ask' } })
    mocks.getBridgeConfig.mockResolvedValue(bridgeConfig)
    mocks.getBridgeSettings.mockResolvedValue(initial.bridge)
    const React = await import('react')
    const sectionRef = React.createRef<BridgeSectionHandle | null>()
    const { BridgeSection } = await import('../components/sections/BridgeSection')
    const container = await renderSection(BridgeSection, {
      sectionRef,
      restartRequired: false,
      onRestartRequiredChange: vi.fn(),
    })

    await React.act(async () => option(container, 'bridge.policyDeny').click())
    const permission = {
      domain: 'canonical.example',
      scope: 'blockchain' as const,
      decision: 'granted' as const,
      grantedAt: 2,
    }
    const canonical = AppSettingsSchema.parse({ bridge: { defaultPolicy: 'ask', permissions: [permission] } })
    await emitSettings({ category: 'bridge', values: { permissions: [permission] }, settings: canonical })

    expect(option(container, 'bridge.policyDeny').getAttribute('aria-checked')).toBe('true')
    expect(container.textContent).toContain('canonical.example')
    expect(sectionRef.current?.hasChanges).toBe(true)
  })

  it('preserves session permissions when a canonical update wins the initial load race', async () => {
    const initial = AppSettingsSchema.parse({ bridge: { defaultPolicy: 'ask' } })
    const pendingPermissions = deferred<ReturnType<typeof AppSettingsSchema.parse>['bridge']['permissions']>()
    mocks.getBridgeConfig.mockResolvedValue(bridgeConfig)
    mocks.getBridgeSettings.mockResolvedValue(initial.bridge)
    mocks.getBridgePermissions.mockReturnValue(pendingPermissions.promise)
    const React = await import('react')
    const sectionRef = React.createRef<BridgeSectionHandle | null>()
    const { BridgeSection } = await import('../components/sections/BridgeSection')
    const container = await renderSection(BridgeSection, {
      sectionRef,
      restartRequired: false,
      onRestartRequiredChange: vi.fn(),
    })
    const canonical = AppSettingsSchema.parse({
      bridge: {
        defaultPolicy: 'deny',
        permissions: [
          {
            domain: 'canonical.example',
            scope: 'blockchain',
            decision: 'granted',
            grantedAt: 2,
          },
        ],
      },
    })

    await emitSettings({ category: 'bridge', values: canonical.bridge, settings: canonical })
    await React.act(async () => {
      pendingPermissions.resolve([
        {
          domain: 'stale.example',
          scope: 'blockchain',
          decision: 'granted',
          grantedAt: 1,
        },
        {
          domain: 'session.example',
          scope: 'p2p',
          decision: 'session',
          grantedAt: 3,
        },
      ])
    })

    expect(container.textContent).toContain('canonical.example')
    expect(container.textContent).toContain('session.example')
    expect(container.textContent).not.toContain('stale.example')
    expect(option(container, 'bridge.policyDeny').getAttribute('aria-checked')).toBe('true')
  })

  it('does not restore stale session permissions after a reset during initial load', async () => {
    const initial = AppSettingsSchema.parse({ bridge: { defaultPolicy: 'deny' } })
    const pendingPermissions = deferred<ReturnType<typeof AppSettingsSchema.parse>['bridge']['permissions']>()
    mocks.getBridgeConfig.mockResolvedValue(bridgeConfig)
    mocks.getBridgeSettings.mockResolvedValue(initial.bridge)
    mocks.getBridgePermissions.mockReturnValue(pendingPermissions.promise)
    const React = await import('react')
    const sectionRef = React.createRef<BridgeSectionHandle | null>()
    const { BridgeSection } = await import('../components/sections/BridgeSection')
    const container = await renderSection(BridgeSection, {
      sectionRef,
      restartRequired: false,
      onRestartRequiredChange: vi.fn(),
    })
    const reset = AppSettingsSchema.parse({})

    await emitSettings({ reset: true, settings: reset })
    await React.act(async () => {
      pendingPermissions.resolve([
        {
          domain: 'stale-session.example',
          scope: 'p2p',
          decision: 'session',
          grantedAt: 3,
        },
      ])
    })

    expect(container.textContent).not.toContain('stale-session.example')
    expect(option(container, 'bridge.policyAsk').getAttribute('aria-checked')).toBe('true')
  })
})
