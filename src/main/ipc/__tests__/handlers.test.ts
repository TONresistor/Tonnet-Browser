/**
 * IPC Handlers Tests
 * Tests for critical IPC handler security and functionality
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { EventEmitter } from 'events'
import { mnemonicNew } from '@ton/crypto'
import { Address, beginCell } from '@ton/core'
import { WalletEngineError } from '../../../wallet-engine'

const tabsMocks = vi.hoisted(() => ({
  createTab: vi.fn(() => Promise.resolve(true)),
  closeTab: vi.fn(() => true),
  switchTab: vi.fn(() => true),
  getActiveView: vi.fn(),
  hideAllViews: vi.fn(),
  showActiveView: vi.fn(),
  navigateInTab: vi.fn(() => Promise.resolve(true)),
  loadBagFile: vi.fn(() => Promise.resolve()),
  getActiveTabId: vi.fn(() => 'tab-1'),
  cancelNavigation: vi.fn(),
}))
const loggingMocks = vi.hoisted(() => ({
  flushNativeLogs: vi.fn(() => Promise.resolve()),
  clipboardWriteText: vi.fn<() => Promise<void>>(() => Promise.resolve()),
}))
const settingsMocks = vi.hoisted(() => ({
  getSetting: vi.fn(),
}))
const { createTab, closeTab, switchTab, getActiveView, hideAllViews, showActiveView, navigateInTab, getActiveTabId } =
  tabsMocks

// Store mock handlers
const mockHandlers = new Map<string, (...args: any[]) => any>()

// Store mock window reference
let mockMainWindow: any = null

// Mock Electron's ipcMain
vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, handler: (...args: any[]) => any) => {
      mockHandlers.set(channel, handler)
    },
    on: vi.fn(),
    removeHandler: vi.fn((channel: string) => mockHandlers.delete(channel)),
  },
  BrowserWindow: vi.fn(),
  session: {
    fromPartition: vi.fn(() => ({
      clearCache: vi.fn(() => Promise.resolve()),
      clearStorageData: vi.fn(() => Promise.resolve()),
    })),
    defaultSession: {
      setProxy: vi.fn(),
    },
  },
  dialog: {
    showOpenDialog: vi.fn(),
  },
  Menu: {
    buildFromTemplate: vi.fn(() => ({ popup: vi.fn() })),
  },
  shell: {
    openPath: vi.fn(() => Promise.resolve('')),
    showItemInFolder: vi.fn(),
  },
  app: {
    getPath: vi.fn(() => '/tmp/tonnet-test'),
    getVersion: vi.fn(() => '2.3.1'),
  },
  clipboard: { writeText: loggingMocks.clipboardWriteText },
  safeStorage: {
    isEncryptionAvailable: vi.fn(() => false),
    encryptString: vi.fn((s: string) => Buffer.from(s)),
    decryptString: vi.fn((b: Buffer) => b.toString()),
    getSelectedStorageBackend: vi.fn(() => 'gnome_libsecret'),
  },
  net: {
    fetch: vi.fn(() => Promise.resolve(new Response('{}', { status: 200 }))),
  },
  IpcMainInvokeEvent: {},
}))

vi.mock('../../logging/native-log-router', () => ({ flushNativeLogs: loggingMocks.flushNativeLogs }))

// Mock proxy manager (class export only, singleton removed)
vi.mock('../../proxy/manager', () => ({
  ProxyManager: vi.fn(),
}))

// Mock storage manager (class export only, singleton removed)
vi.mock('../../storage/daemon', () => ({
  StorageManager: vi.fn(),
}))

// Mock storage bags

// Mock settings
vi.mock('../../settings', () => ({
  SettingsRuntimeApplyError: class SettingsRuntimeApplyError extends Error {},
  loadSettings: vi.fn(() => ({ general: {}, network: {}, storage: {} })),
  getSetting: settingsMocks.getSetting,
  setSetting: vi.fn(),
  resetSettings: vi.fn(),
  getDownloadPath: vi.fn(() => '/mock/downloads'),
  setDownloadPath: vi.fn(),
}))

// Mock windows/main with a factory that returns current mockMainWindow
vi.mock('../../windows/main', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../windows/main')>()),
  getMainWindow: () => mockMainWindow,
}))

// Mock tabs
vi.mock('../../windows/tabs', () => ({
  TabManager: vi.fn(),
  fileBrowserCache: new Map(),
}))

// Mock history manager
vi.mock('../../history/manager', () => ({
  historyManager: {
    changeMode: vi.fn(() => Promise.resolve({ success: true })),
    search: vi.fn(() => []),
    getRecent: vi.fn(() => []),
    getTopVisited: vi.fn(() => []),
    getByDateRange: vi.fn(() => []),
    deleteEntry: vi.fn(() => true),
    deleteByPattern: vi.fn(() => 0),
    clear: vi.fn(),
    getStats: vi.fn(() => ({ total: 0, mode: 'memory', isLocked: false })),
    hasPersistentFile: vi.fn(() => false),
  },
  HistoryMode: { MEMORY: 'memory', PERSISTENT: 'persistent' },
}))

vi.mock('../error-handler', () => ({
  ipcErrorHandler: {
    logError: vi.fn(),
  },
}))

// Mock validation
vi.mock('../validation', () => {
  class MockRateLimiter {
    check() {
      return true
    }
  }
  return {
    isValidNavigationUrl: vi.fn((url: string) => {
      try {
        const parsed = new URL(url)
        const blocked = ['javascript:', 'data:', 'file:', 'vbscript:']
        if (blocked.includes(parsed.protocol)) {
          return { valid: false, error: `Blocked scheme: ${parsed.protocol}` }
        }
        return { valid: true }
      } catch {
        return { valid: false, error: 'Invalid URL' }
      }
    }),
    isValidBagId: vi.fn((id: string) => /^[a-fA-F0-9]{64}$/.test(id)),
    isValidDownloadPath: vi.fn(() => ({ valid: true })),
    RateLimiter: MockRateLimiter,
  }
})

// Mock wallet manager
vi.mock('../../wallet/manager', () => ({
  WalletManager: vi.fn(),
  PreviousWalletPasswordRequired: class extends Error {},
  WalletAlreadyRegistered: class extends Error {},
  WalletRecoveryMismatch: class extends Error {},
}))

// Mock wallet history
vi.mock('../../wallet/history', () => ({
  WalletHistoryManager: vi.fn(),
}))

// Mock payment interceptor
vi.mock('../../wallet/payment-interceptor', () => ({
  PaymentInterceptor: vi.fn(),
}))

// Mock payment policy
vi.mock('../../wallet/payment-policy', () => ({
  PaymentPolicyStore: vi.fn(),
}))

// Mock overlay manager
vi.mock('../../windows/overlay-manager', () => ({
  OverlayManager: vi.fn(),
}))

// Mock bridge interceptor
vi.mock('../../bridge/permission-interceptor', () => ({
  BridgePermissionInterceptor: vi.fn(),
}))

// Mock bridge permission store
vi.mock('../../bridge/permission-store', () => ({
  BridgePermissionStore: vi.fn(),
}))

// Mock cocoon wallet module (used by new COCOON_WALLET_* handlers)
vi.mock('../../cocoon/wallet', () => ({
  hasCocoonWallet: vi.fn(() => Promise.resolve(false)),
  generateCocoonWallet: vi.fn(() => Promise.resolve({ ownerAddress: 'EQOwner', nodeAddress: 'EQNode', mnemonic: [] })),
  getCocoonWalletInfo: vi.fn(() => Promise.resolve(null)),
  exportCocoonMnemonic: vi.fn(() => Promise.resolve([])),
  deleteCocoonWallet: vi.fn(() => Promise.resolve()),
  loadCocoonWallet: vi.fn(() => Promise.resolve(null)),
  markSetupComplete: vi.fn(() => Promise.resolve()),
}))

// Mock cocoon setup module (used by COCOON_SETUP_* handlers)
vi.mock('../../cocoon/setup', () => ({
  getOwnerBalance: vi.fn(() => Promise.resolve(0n)),
  getCocoonWalletBalance: vi.fn(() => Promise.resolve(0n)),
  fundCocoonFromOwner: vi.fn(() => Promise.resolve({ bocHash: 'hash', seqno: 0, sentAmount: 0n })),
}))

// Mock cocoon platform (used by COCOON_AVAILABILITY handler)
vi.mock('../../cocoon/platform', () => ({
  checkCocoonAvailability: vi.fn(() => ({ available: false, reason: 'platform', message: 'Linux only' })),
}))

// Import after mocks
import { registerIpcHandlers, _resetHandlersForTesting } from '../handlers'
import { IPC_CHANNELS } from '../../../shared/ipc-channels'
import { getSetting, SettingsRuntimeApplyError } from '../../settings'
import type { ServiceRegistry } from '../../services'
import { DisposableStore } from '../../utils/disposable'
import { generateCocoonWallet, loadCocoonWallet, markSetupComplete } from '../../cocoon/wallet'
import { getOwnerBalance, getCocoonWalletBalance, fundCocoonFromOwner } from '../../cocoon/setup'
import { AppSettingsSchema } from '../../../shared/types'

// Build mock service registry from the mock emitters
const mockProxyManager = (() => {
  const emitter = new EventEmitter()
  return Object.assign(emitter, {
    start: vi.fn(() => Promise.resolve()),
    stop: vi.fn(),
    getStatus: vi.fn(() => ({
      status: 'connected',
      connected: true,
      syncing: false,
      port: 8080,
    })),
    isRunning: vi.fn(() => false),
    applySettingsChange: vi.fn(() => Promise.resolve()),
    restart: vi.fn(() => Promise.resolve()),
    on: emitter.on.bind(emitter),
    emit: emitter.emit.bind(emitter),
  })
})()

const mockStorageManager = (() => {
  const emitter = new EventEmitter()
  return Object.assign(emitter, {
    start: vi.fn(() => Promise.resolve()),
    stop: vi.fn(),
    getStatus: vi.fn(() => ({
      running: true,
      port: 5555,
      storagePath: '/mock/downloads',
    })),
    addBag: vi.fn(() => Promise.resolve({ id: 'test-bag', status: 'downloading' })),
    removeBag: vi.fn(() => Promise.resolve(true)),
    listBags: vi.fn(() => Promise.resolve([])),
    pauseBag: vi.fn(() => Promise.resolve(true)),
    getBagDetails: vi.fn(() => Promise.resolve({ id: 'test-bag', files: [] })),
    on: emitter.on.bind(emitter),
    emit: emitter.emit.bind(emitter),
  })
})()

function createMockRegistry(): ServiceRegistry {
  return {
    ipcRegistrations: new DisposableStore(),
    lifecycleRegistrations: new DisposableStore(),
    secureStorage: { isAvailable: () => false, encrypt: vi.fn(), decrypt: vi.fn(), getBackendName: () => 'mock' },
    proxyManager: mockProxyManager as any,
    storageManager: mockStorageManager as any,
    walletManager: (() => {
      const emitter = new EventEmitter()
      return Object.assign(emitter, {
        getState: vi.fn(() => ({ isCreated: false })),
        getSessionRevision: vi.fn(() => 1),
        getIdentitySnapshot: vi.fn(() => ({
          publicKey: '01'.repeat(32),
          addressRaw: `0:${'02'.repeat(32)}`,
          revision: 1,
        })),
        importWallet: vi.fn(() =>
          Promise.resolve({
            isCreated: true,
            address: 'UQImported',
            addressRaw: '0:imported',
            publicKey: '01',
            balance: '0',
          })
        ),
        authenticatePassword: vi.fn(() => Promise.resolve()),
        archiveTarget: vi.fn(),
        deleteArchive: vi.fn().mockResolvedValue(undefined),
        deleteWallet: vi.fn(() =>
          Promise.resolve({ isCreated: false, address: '', addressRaw: '', publicKey: '', balance: '0' })
        ),
        resolveRecipient: vi.fn((input: string) => Promise.resolve({ address: input })),
        getBalance: vi.fn(() => Promise.resolve('100')),
        preflightTransfer: vi.fn(() =>
          Promise.resolve({ estimatedFee: '1', destinationStatus: 'active', walletBalance: '100' })
        ),
        prepareEncryptedComment: vi.fn(() => Promise.resolve(beginCell().storeUint(1, 1).endCell())),
        send: vi.fn(),
        sendNative: vi.fn(),
        retryOperation: vi.fn(),
        getOperation: vi.fn(),
        snapshot: vi.fn(() => ({
          isCreated: false,
          address: '',
          addressRaw: '',
          publicKey: '',
          balance: '0',
          revision: 0,
          sessionRevision: 0,
          transactions: [],
          operations: [],
        })),
        decryptComment: vi.fn(),
        clearHistory: vi.fn(),
        setAutoLockMinutes: vi.fn(),
        setPageOpen: vi.fn(),
        fetchOnChainHistory: vi.fn(() => []),
        getHistory: vi.fn(() => Promise.resolve([])),
      })
    })() as any,
    tonBridgeCoordinator: {
      whenReady: vi.fn(() => Promise.resolve()),
      waitUntilReady: vi.fn(() => Promise.resolve()),
      destroy: vi.fn(() => Promise.resolve()),
    } as any,
    tonBridgeProviders: {
      wallet: { getBridge: vi.fn(() => null), onBridgeChanged: vi.fn() },
      ton: { getBridge: vi.fn(() => null), onBridgeChanged: vi.fn() },
      messenger: { getBridge: vi.fn(() => null), onBridgeChanged: vi.fn() },
    } as any,
    walletHistoryManager: {
      add: vi.fn(),
      getAll: vi.fn(() => []),
      reconcile: vi.fn((tx) => tx),
      clear: vi.fn(),
    } as any,
    tonIndexerClient: {
      isEnabled: vi.fn(() => false),
      getTransactions: vi.fn(() => Promise.resolve([])),
      getNftItems: vi.fn(() => Promise.resolve([])),
    } as any,
    paymentInterceptor: {
      approvePayment: vi.fn(),
      rejectPayment: vi.fn(),
      registerOnSession: vi.fn(),
      clearAccountState: vi.fn(),
    } as any,
    paymentPolicyStore: { destroy: vi.fn(), init: vi.fn() } as any,
    overlayManager: {
      show: vi.fn(),
      hide: vi.fn(),
      hideAll: vi.fn(),
      updateBounds: vi.fn(),
      isOverlayView: vi.fn(() => false),
      handleAction: vi.fn(() => false),
      getOverlayId: vi.fn(() => null),
      updateTheme: vi.fn(),
      destroy: vi.fn(),
      init: vi.fn(),
    } as any,
    bridgeInterceptor: { handleRequest: vi.fn(), init: vi.fn(), destroy: vi.fn() } as any,
    bridgePermissionStore: { getAllPermissions: vi.fn(() => []), revokePermission: vi.fn() } as any,
    tonConnectService: {
      getFeatures: vi.fn(() => [{ name: 'SendTransaction', maxMessages: 4, itemTypes: ['ton', 'jetton', 'nft'] }]),
      init: vi.fn(),
      isAvailable: vi.fn(() => true),
      handleRequest: vi.fn(),
      getSessions: vi.fn(() => []),
      disconnectSession: vi.fn(),
      clearSessions: vi.fn(),
    } as any,
    tonConnectSessionStore: { init: vi.fn(), list: vi.fn(() => []) } as any,
    historyManager: {
      changeMode: vi.fn(() => Promise.resolve({ success: true })),
      search: vi.fn(() => []),
      getRecent: vi.fn(() => []),
      getTopVisited: vi.fn(() => []),
      getByDateRange: vi.fn(() => []),
      deleteEntry: vi.fn(() => true),
      deleteByPattern: vi.fn(() => 0),
      clear: vi.fn(),
      getStats: vi.fn(() => ({ total: 0, mode: 'memory', isLocked: false })),
      hasPersistentFile: vi.fn(() => false),
    } as any,
    cocoonManager: (() => {
      const emitter = new EventEmitter()
      const startSignal = new AbortController().signal
      return Object.assign(emitter, {
        getState: vi.fn(() => ({ kind: 'stopped' })),
        getHttpPort: vi.fn(() => 10000),
        getStartSignal: vi.fn(() => startSignal),
        start: vi.fn(() => Promise.resolve()),
        stop: vi.fn(() => Promise.resolve()),
        on: emitter.on.bind(emitter),
        emit: emitter.emit.bind(emitter),
      })
    })() as any,
    withdrawDriver: (() => {
      const emitter = new EventEmitter()
      return Object.assign(emitter, {
        start: vi.fn(),
        stop: vi.fn(),
        triggerTick: vi.fn(),
        on: emitter.on.bind(emitter),
        emit: emitter.emit.bind(emitter),
      })
    })() as any,
    recoveryDriver: (() => {
      const emitter = new EventEmitter()
      return Object.assign(emitter, {
        start: vi.fn(),
        stop: vi.fn(),
        triggerTick: vi.fn(),
        on: emitter.on.bind(emitter),
        emit: emitter.emit.bind(emitter),
      })
    })() as any,
    tabManager: {
      sessions: {
        getAllSessions: vi.fn(() => []),
        onPrivacySettingsChanged: vi.fn(),
      },
      storage: {
        storageManager: mockStorageManager,
        storageBagCache: new Map(),
        storageBrowserLoading: new Set(),
        storageBrowserEpochs: new Map(),
        fileBrowserCache: new Map(),
      },
      createTab,
      closeTab,
      switchTab,
      setMenuNavigation: vi.fn(() => true),
      navigateInTab,
      getActiveView,
      getActiveTabId,
      hideAllViews,
      showActiveView,
      loadBagFile: tabsMocks.loadBagFile,
      cancelNavigation: tabsMocks.cancelNavigation,
      reloadActivePage: vi.fn(() => true),
      stopActivePage: vi.fn(() => true),
      updateSidebarWidth: vi.fn(),
      updateBookmarksBarVisibility: vi.fn(),
      updateWalletSidebarWidth: vi.fn(),
      onAppearanceSettingsChanged: vi.fn(),
      updateProxyPort: vi.fn(() => Promise.resolve()),
      resolveSenderIdentity: vi.fn(() => null),
      initialize: vi.fn(),
      dispose: vi.fn(),
    } as any,
    messengerClientManager: new EventEmitter() as any,
    cocoonPersistence: {
      stakeCache: { getPendingWithdraw: vi.fn(() => Promise.resolve(null)) },
      consumedArchive: { list: vi.fn(() => Promise.resolve([])), getByArchivedAt: vi.fn(() => Promise.resolve(null)) },
      recoveryQueue: { list: vi.fn(() => Promise.resolve([])), remove: vi.fn(() => Promise.resolve()) },
    } as any,
    cocoonActivation: {
      cocoonManager: null as any,
      getBridge: vi.fn(() => null),
      getNativeIdentity: vi.fn(() => null),
      getNativeBalance: vi.fn(() => Promise.resolve('0')),
      sendNative: vi.fn(() => Promise.resolve()),
      persistence: null as any,
    },
    settingsCoordinator: {
      apply: vi.fn(() => Promise.resolve(AppSettingsSchema.parse({}))),
      reset: vi.fn(() => Promise.resolve(AppSettingsSchema.parse({}))),
    } as any,
  }
}

// Helper to create a mock IPC event that passes origin verification
const createMockEvent = () => {
  // Event sender must match mainWindow.webContents for origin check
  return { sender: mockMainWindow?.webContents, senderFrame: mockMainWindow?.webContents.mainFrame } as any
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

let mockRegistry: ServiceRegistry

function resetHandlersTestEnv(): void {
  vi.clearAllMocks()
  mockHandlers.clear()
  mockProxyManager.removeAllListeners()
  mockStorageManager.removeAllListeners()
  _resetHandlersForTesting() // Reset guard to allow re-registration
  mockMainWindow = {
    webContents: { send: vi.fn(), mainFrame: { url: 'app://bundle/index.html' } },
    getBounds: vi.fn(() => ({ x: 0, y: 0, width: 1024, height: 768 })),
    getContentBounds: vi.fn(() => ({ x: 0, y: 0, width: 1024, height: 768 })),
    setTitle: vi.fn(),
  }
  settingsMocks.getSetting.mockImplementation((category: string) =>
    category === 'advanced' ? { tonConnectEnabled: false } : category === 'cocoon' ? { enabled: true } : {}
  )
  mockRegistry = createMockRegistry()
  registerIpcHandlers(mockRegistry)
}

describe('IPC Handlers', () => {
  beforeEach(resetHandlersTestEnv)

  it.each([
    ['missing frame', null],
    ['subframe', { url: 'app://bundle/index.html' }],
  ])('rejects privileged IPC from a %s', async (_label, senderFrame) => {
    const result = await mockHandlers.get(IPC_CHANNELS.RELOAD)!({ ...createMockEvent(), senderFrame })
    expect(result).toMatchObject({ ok: false })
    expect(mockRegistry.tabManager.reloadActivePage).not.toHaveBeenCalled()
  })

  it.each(['https://evil.invalid/', 'app://overlay/index.html', 'app://bundle/other.html', 'about:blank'])(
    'rejects privileged IPC after main-frame navigation to %s',
    async (url) => {
      mockMainWindow.webContents.mainFrame.url = url
      expect(await mockHandlers.get(IPC_CHANNELS.RELOAD)!(createMockEvent())).toMatchObject({ ok: false })
      expect(mockRegistry.tabManager.reloadActivePage).not.toHaveBeenCalled()
    }
  )

  it('accepts only a boolean bookmarks-bar update from the browser shell', async () => {
    const update = mockHandlers.get(IPC_CHANNELS.UPDATE_BOOKMARKS_BAR_VISIBILITY)!
    await expect(update(createMockEvent(), true)).resolves.toEqual({ success: true })
    await expect(update(createMockEvent(), 'true')).resolves.toMatchObject({ ok: false })
    mockMainWindow.webContents.mainFrame.url = 'https://example.invalid/'
    await expect(update(createMockEvent(), false)).resolves.toMatchObject({ ok: false })
    expect(mockRegistry.tabManager.updateBookmarksBarVisibility).toHaveBeenCalledExactlyOnceWith(true)
  })

  it('clears TON Connect sessions before tab browsing data', async () => {
    const session = { clearData: vi.fn() }
    vi.mocked(mockRegistry.tabManager.sessions.getAllSessions).mockReturnValue([session] as any)
    await expect(mockHandlers.get('settings:clear-data')!(createMockEvent())).resolves.toEqual({ success: true })
    expect(mockRegistry.tonConnectService.clearSessions).toHaveBeenCalledOnce()
    expect(session.clearData).toHaveBeenCalledOnce()
    expect(vi.mocked(mockRegistry.tonConnectService.clearSessions).mock.invocationCallOrder[0]).toBeLessThan(
      session.clearData.mock.invocationCallOrder[0]
    )
  })

  it('reports TON Connect clear failure instead of claiming success', async () => {
    vi.mocked(mockRegistry.tonConnectService.clearSessions).mockRejectedValueOnce(new Error('write failed'))
    expect(await mockHandlers.get('settings:clear-data')!(createMockEvent())).toMatchObject({ ok: false })
  })

  it('attempts the remaining sessions and reports partial cleanup failures', async () => {
    const clearData = vi.fn().mockRejectedValueOnce(new Error('busy')).mockResolvedValueOnce(undefined)
    vi.mocked(mockRegistry.tabManager.sessions.getAllSessions).mockReturnValue([{ clearData }, { clearData }] as any)
    await expect(mockHandlers.get('settings:clear-data')!(createMockEvent())).resolves.toMatchObject({
      ok: false,
      error: { code: 'BROWSING_DATA_CLEAR_FAILED' },
    })
    expect(clearData).toHaveBeenCalledTimes(2)
  })

  it('propagates an asynchronous history deletion failure', async () => {
    vi.mocked(mockRegistry.historyManager.clear).mockRejectedValueOnce(new Error('disk failure'))
    await expect(mockHandlers.get(IPC_CHANNELS.HISTORY_CLEAR)!(createMockEvent())).resolves.toMatchObject({
      ok: false,
      error: { code: 'HISTORY_CLEAR_FAILED' },
    })
  })

  it('routes Stop through navigation ownership instead of stopping a hidden retained view', async () => {
    const stop = vi.fn()
    getActiveView.mockReturnValueOnce({ webContents: { stop } })
    vi.mocked(mockRegistry.tabManager.stopActivePage).mockReturnValueOnce(false)
    await expect(mockHandlers.get(IPC_CHANNELS.STOP)!(createMockEvent())).resolves.toEqual({ success: false })
    expect(mockRegistry.tabManager.stopActivePage).toHaveBeenCalledOnce()
    expect(stop).not.toHaveBeenCalled()
  })

  it('routes Reload through the cancellation-aware page lifecycle', async () => {
    await expect(mockHandlers.get(IPC_CHANNELS.RELOAD)!(createMockEvent())).resolves.toEqual({ success: true })
    expect(mockRegistry.tabManager.reloadActivePage).toHaveBeenCalledExactlyOnceWith(false)
  })

  it('owns every handler and push listener in a disposable registration scope', () => {
    const handlerCount = mockHandlers.size
    expect(handlerCount).toBeGreaterThan(0)
    expect(mockProxyManager.listenerCount('status')).toBe(1)
    expect(mockStorageManager.listenerCount('bags-updated')).toBe(1)

    mockRegistry.ipcRegistrations.dispose()

    expect(mockHandlers.size).toBe(0)
    expect(mockProxyManager.listenerCount('status')).toBe(0)
    expect(mockStorageManager.listenerCount('bags-updated')).toBe(0)

    const replacement = createMockRegistry()
    registerIpcHandlers(replacement)
    expect(mockHandlers.size).toBe(handlerCount)
    expect(mockProxyManager.listenerCount('status')).toBe(1)
    expect(mockStorageManager.listenerCount('bags-updated')).toBe(1)
    replacement.ipcRegistrations.dispose()
  })

  describe('TON Connect experimental gate', () => {
    const tonsiteEvent = { sender: { id: 42 } } as any

    beforeEach(() => {
      vi.mocked(mockRegistry.tabManager.resolveSenderIdentity).mockReturnValue('webdom.ton')
    })

    it('reports the feature as disabled by default and blocks connect requests', async () => {
      const availability = mockHandlers.get(IPC_CHANNELS.TONCONNECT_AVAILABILITY)!
      const request = mockHandlers.get(IPC_CHANNELS.TONCONNECT_REQUEST)!

      await expect(availability(tonsiteEvent)).resolves.toEqual({ enabled: false })
      await expect(
        request(tonsiteEvent, {
          method: 'connect',
          protocolVersion: 2,
          request: { manifestUrl: 'https://webdom.ton/tonconnect-manifest.json', items: [{ name: 'ton_addr' }] },
        })
      ).resolves.toMatchObject({ event: 'connect_error', payload: { message: 'Experimental feature disabled' } })
      expect(mockRegistry.tonConnectService.handleRequest).not.toHaveBeenCalled()
    })

    it('forwards requests when the experimental feature is enabled', async () => {
      settingsMocks.getSetting.mockImplementation((category: string) =>
        category === 'advanced' ? { tonConnectEnabled: true } : {}
      )
      vi.mocked(mockRegistry.tonConnectService.handleRequest).mockResolvedValueOnce({
        event: 'connect_error',
        id: 0,
        payload: { code: 0, message: 'No wallet available' },
      })
      const request = mockHandlers.get(IPC_CHANNELS.TONCONNECT_REQUEST)!

      await request(tonsiteEvent, {
        method: 'connect',
        protocolVersion: 2,
        request: { manifestUrl: 'https://webdom.ton/tonconnect-manifest.json', items: [{ name: 'ton_addr' }] },
      })

      expect(mockRegistry.tonConnectService.handleRequest).toHaveBeenCalledOnce()
    })

    it('preserves structured item capabilities in the native availability response', async () => {
      settingsMocks.getSetting.mockImplementation((category: string) =>
        category === 'advanced' ? { tonConnectEnabled: true } : {}
      )
      const availability = mockHandlers.get(IPC_CHANNELS.TONCONNECT_AVAILABILITY)!
      expect(await availability(tonsiteEvent)).toEqual({
        enabled: true,
        features: [{ name: 'SendTransaction', maxMessages: 4, itemTypes: ['ton', 'jetton', 'nft'] }],
      })
    })
  })

  describe('Proxy Handlers', () => {
    it('applies the effective proxy port when the runtime connects', async () => {
      vi.mocked(mockRegistry.proxyManager.getStatus).mockReturnValueOnce({
        status: 'connected',
        connected: true,
        syncing: false,
        port: 9090,
      } as never)

      mockProxyManager.emit('status', 'connected')
      await Promise.resolve()

      expect(mockRegistry.tabManager.updateProxyPort).toHaveBeenCalledWith(9090)
    })

    it('does not publish a stale connected status after the runtime stops', async () => {
      const update = deferred<void>()
      vi.mocked(mockRegistry.tabManager.updateProxyPort).mockReturnValueOnce(update.promise)
      vi.mocked(mockRegistry.proxyManager.getStatus)
        .mockReturnValueOnce({ status: 'connected', connected: true, port: 9090 } as never)
        .mockReturnValueOnce({ status: 'stopped', connected: false, port: 9090 } as never)

      mockProxyManager.emit('status', 'connected')
      mockProxyManager.emit('status', 'stopped')
      update.resolve()
      await update.promise
      await Promise.resolve()

      const statusEvents = vi
        .mocked(mockMainWindow.webContents.send)
        .mock.calls.filter((call: unknown[]) => call[0] === IPC_CHANNELS.PROXY_STATUS)
      expect(statusEvents).toEqual([[IPC_CHANNELS.PROXY_STATUS, expect.objectContaining({ status: 'stopped' })]])
    })

    it('PROXY_CONNECT starts proxy and returns success', async () => {
      const handler = mockHandlers.get(IPC_CHANNELS.PROXY_CONNECT)!
      expect(handler).toBeDefined()

      const result = await handler!(createMockEvent())

      expect(result.success).toBe(true)
      expect(mockRegistry.proxyManager.start).toHaveBeenCalled()
    })

    it('PROXY_CONNECT waits for the effective proxy port', async () => {
      const update = deferred<void>()
      vi.mocked(mockRegistry.tabManager.updateProxyPort).mockReturnValueOnce(update.promise)
      const handler = mockHandlers.get(IPC_CHANNELS.PROXY_CONNECT)!

      const result = handler(createMockEvent())
      await vi.waitFor(() => expect(mockRegistry.tabManager.updateProxyPort).toHaveBeenCalledWith(8080))
      let settled = false
      void result.then(() => {
        settled = true
      })
      await Promise.resolve()
      expect(settled).toBe(false)

      update.resolve()
      await expect(result).resolves.toMatchObject({ success: true })
    })

    it('PROXY_CONNECT follows proxy port changes before returning', async () => {
      const firstUpdate = deferred<void>()
      const secondUpdate = deferred<void>()
      vi.mocked(mockRegistry.tabManager.updateProxyPort)
        .mockReturnValueOnce(firstUpdate.promise)
        .mockReturnValueOnce(secondUpdate.promise)
      vi.mocked(mockRegistry.proxyManager.getStatus)
        .mockReturnValueOnce({ status: 'connected', connected: true, port: 8080 } as never)
        .mockReturnValueOnce({ status: 'connected', connected: true, port: 9090 } as never)
        .mockReturnValueOnce({ status: 'connected', connected: true, port: 9090 } as never)
        .mockReturnValueOnce({ status: 'connected', connected: true, port: 9090 } as never)
      const handler = mockHandlers.get(IPC_CHANNELS.PROXY_CONNECT)!

      const result = handler(createMockEvent())
      await vi.waitFor(() => expect(mockRegistry.tabManager.updateProxyPort).toHaveBeenCalledWith(8080))
      firstUpdate.resolve()
      await vi.waitFor(() => expect(mockRegistry.tabManager.updateProxyPort).toHaveBeenCalledWith(9090))
      secondUpdate.resolve()

      await expect(result).resolves.toMatchObject({ success: true, status: 'connected', port: 9090 })
    })

    it('PROXY_CONNECT handles errors gracefully', async () => {
      vi.mocked(mockRegistry.proxyManager.start).mockRejectedValueOnce(new Error('Proxy failed'))

      const handler = mockHandlers.get(IPC_CHANNELS.PROXY_CONNECT)!
      const result = await handler!(createMockEvent())

      expect(result).toEqual({
        ok: false,
        error: { code: 'PROXY_START_FAILED', message: 'Operation failed', retryable: false },
      })
    })

    it('PROXY_DISCONNECT stops both storage and proxy', async () => {
      const handler = mockHandlers.get(IPC_CHANNELS.PROXY_DISCONNECT)!
      const result = await handler!(createMockEvent())

      expect(mockRegistry.storageManager.stop).toHaveBeenCalled()
      expect(mockRegistry.proxyManager.stop).toHaveBeenCalled()
      expect(result.success).toBe(true)
    })

    it('PROXY_STATUS returns current status', async () => {
      const handler = mockHandlers.get(IPC_CHANNELS.PROXY_STATUS)!
      const result = await handler!(createMockEvent())

      expect(result.status).toBe('connected')
      expect(result.port).toBe(8080)
    })

    it('PROXY_STATUS waits for the effective proxy port', async () => {
      const update = deferred<void>()
      vi.mocked(mockRegistry.tabManager.updateProxyPort).mockReturnValueOnce(update.promise)
      const handler = mockHandlers.get(IPC_CHANNELS.PROXY_STATUS)!

      const result = handler(createMockEvent())
      await vi.waitFor(() => expect(mockRegistry.tabManager.updateProxyPort).toHaveBeenCalledWith(8080))
      update.resolve()

      await expect(result).resolves.toMatchObject({ status: 'connected', port: 8080 })
    })

    it('PROXY_STATUS follows proxy port changes before returning', async () => {
      const firstUpdate = deferred<void>()
      const secondUpdate = deferred<void>()
      vi.mocked(mockRegistry.tabManager.updateProxyPort)
        .mockReturnValueOnce(firstUpdate.promise)
        .mockReturnValueOnce(secondUpdate.promise)
      vi.mocked(mockRegistry.proxyManager.getStatus)
        .mockReturnValueOnce({ status: 'connected', connected: true, port: 8080 } as never)
        .mockReturnValueOnce({ status: 'connected', connected: true, port: 9090 } as never)
        .mockReturnValueOnce({ status: 'connected', connected: true, port: 9090 } as never)
        .mockReturnValueOnce({ status: 'connected', connected: true, port: 9090 } as never)
      const handler = mockHandlers.get(IPC_CHANNELS.PROXY_STATUS)!

      const result = handler(createMockEvent())
      await vi.waitFor(() => expect(mockRegistry.tabManager.updateProxyPort).toHaveBeenCalledWith(8080))
      firstUpdate.resolve()
      await vi.waitFor(() => expect(mockRegistry.tabManager.updateProxyPort).toHaveBeenCalledWith(9090))
      secondUpdate.resolve()

      await expect(result).resolves.toMatchObject({ status: 'connected', port: 9090 })
    })
  })

  describe('Tab Handlers', () => {
    it('forwards the selected tab navigation flags for the context menu', async () => {
      const handler = mockHandlers.get(IPC_CHANNELS.TAB_NAVIGATION)!
      await expect(handler(createMockEvent(), 'tab-1', true, false)).resolves.toEqual({ success: true })
      expect(mockRegistry.tabManager.setMenuNavigation).toHaveBeenCalledWith('tab-1', true, false)
    })

    it('TAB_CREATE creates a new tab', async () => {
      const handler = mockHandlers.get(IPC_CHANNELS.TAB_CREATE)!
      const result = await handler!(createMockEvent(), 'new-tab-id', 'ton://start')

      expect(createTab).toHaveBeenCalledWith('new-tab-id', 'ton://start')
      expect(result.success).toBe(true)
    })

    it('TAB_CLOSE closes a tab', async () => {
      const handler = mockHandlers.get(IPC_CHANNELS.TAB_CLOSE)!
      const result = await handler!(createMockEvent(), 'tab-to-close')

      expect(closeTab).toHaveBeenCalledWith('tab-to-close')
      expect(result.success).toBe(true)
    })

    it('TAB_SWITCH switches to a tab', async () => {
      const handler = mockHandlers.get(IPC_CHANNELS.TAB_SWITCH)!
      const result = await handler!(createMockEvent(), 'tab-to-activate')

      expect(switchTab).toHaveBeenCalledWith('tab-to-activate')
      expect(result.success).toBe(true)
    })
  })

  describe('Wallet Handlers', () => {
    it.each([true, false])('updates wallet page presence %s', async (open) => {
      const result = await mockHandlers.get(IPC_CHANNELS.WALLET_PAGE_OPEN)!(createMockEvent(), open)
      expect(result).toEqual({ success: true })
      expect(mockRegistry.walletManager.setPageOpen).toHaveBeenCalledWith(open)
    })

    it('reports a declared error when updating wallet page presence fails', async () => {
      vi.mocked(mockRegistry.walletManager.setPageOpen).mockImplementationOnce(() => {
        throw new Error('internal timer failure')
      })
      const result = await mockHandlers.get(IPC_CHANNELS.WALLET_PAGE_OPEN)!(createMockEvent(), true)
      expect(result).toEqual({
        ok: false,
        error: { code: 'WALLET_PAGE_STATE_FAILED', message: 'Unable to update wallet page state', retryable: false },
      })
    })

    it('rejects invalid wallet page presence before calling the wallet', async () => {
      const result = await mockHandlers.get(IPC_CHANNELS.WALLET_PAGE_OPEN)!(createMockEvent(), 'true')
      expect(result).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } })
      expect(mockRegistry.walletManager.setPageOpen).not.toHaveBeenCalled()
    })

    it('rejects wallet deletion before confirmation when the password is invalid', async () => {
      vi.mocked(mockRegistry.walletManager.getState).mockReturnValue({
        isCreated: true,
        address: 'UQCurrent',
        passwordProtected: true,
      } as never)
      vi.mocked(mockRegistry.walletManager.authenticatePassword).mockRejectedValueOnce(new Error('invalid password'))
      const handler = mockHandlers.get(IPC_CHANNELS.WALLET_DELETE)!

      await expect(handler(createMockEvent(), 'definitely the wrong password')).resolves.toEqual({
        ok: false,
        error: { code: 'INVALID_PASSWORD', message: 'Invalid wallet password', retryable: false },
      })
      expect(mockRegistry.overlayManager.show).not.toHaveBeenCalled()
      expect(mockRegistry.walletManager.deleteWallet).not.toHaveBeenCalled()
    })

    it('revalidates the password and wallet identity after deletion confirmation', async () => {
      const identity = {
        publicKey: '01'.repeat(32),
        addressRaw: `0:${'02'.repeat(32)}`,
        revision: 1,
      }
      vi.mocked(mockRegistry.walletManager.getState).mockReturnValue({
        isCreated: true,
        address: 'UQCurrent',
        passwordProtected: true,
      } as never)
      vi.mocked(mockRegistry.walletManager.getIdentitySnapshot).mockReturnValue(identity)
      vi.mocked(mockRegistry.overlayManager.show).mockImplementation((_id, _bounds, _content, callback) => {
        callback?.('approve', {})
        return true
      })
      const handler = mockHandlers.get(IPC_CHANNELS.WALLET_DELETE)!

      await expect(handler(createMockEvent(), 'correct horse battery staple')).resolves.toMatchObject({
        isCreated: false,
      })
      expect(mockRegistry.walletManager.authenticatePassword).toHaveBeenCalledWith('correct horse battery staple')
      expect(mockRegistry.walletManager.deleteWallet).toHaveBeenCalledWith('correct horse battery staple', identity)
    })

    it('deletes only the confirmed old wallet copy', async () => {
      const reference = { walletId: 'legacy', archiveId: '1780000000000-42c55a1a-069e-448b-8585-529a08a0192c' }
      vi.mocked(mockRegistry.walletManager.archiveTarget).mockResolvedValue({
        archive: { ...reference, address: 'UQBackup', date: 1780000000000 },
        fingerprint: 'old-copy-fingerprint',
      })
      vi.mocked(mockRegistry.overlayManager.show)
        .mockImplementationOnce((_id, _bounds, _content, callback) => {
          callback?.('deny', {})
          return true
        })
        .mockImplementationOnce((_id, _bounds, _content, callback) => {
          callback?.('approve', {})
          return true
        })
      const handler = mockHandlers.get(IPC_CHANNELS.WALLET_DELETE_ARCHIVE)!
      await expect(handler(createMockEvent(), reference)).resolves.toMatchObject({
        ok: false,
        error: { code: 'USER_CANCELLED' },
      })
      expect(mockRegistry.walletManager.deleteArchive).not.toHaveBeenCalled()
      await expect(handler(createMockEvent(), reference)).resolves.toMatchObject({ success: true })
      expect(mockRegistry.walletManager.deleteArchive).toHaveBeenCalledWith(reference, 'old-copy-fingerprint')
      expect(mockRegistry.walletManager.deleteWallet).not.toHaveBeenCalled()
    })

    it('clears account-scoped state after a wallet import succeeds', async () => {
      const mnemonic = await mnemonicNew(24)
      const password = 'correct horse battery staple'
      const handler = mockHandlers.get(IPC_CHANNELS.WALLET_IMPORT)!

      const result = await handler(createMockEvent(), mnemonic, password, 'v5R1')

      expect(result).toMatchObject({ isCreated: true, address: 'UQImported' })
      expect(mockRegistry.walletManager.importWallet).toHaveBeenCalledWith(mnemonic, password, 'v5R1')
      expect(mockRegistry.walletHistoryManager.clear).not.toHaveBeenCalled()
      expect(mockRegistry.tonConnectService.clearSessions).toHaveBeenCalledOnce()
      expect(mockRegistry.paymentInterceptor.clearAccountState).toHaveBeenCalledOnce()
      expect(vi.mocked(mockRegistry.walletManager.importWallet).mock.invocationCallOrder[0]).toBeLessThan(
        vi.mocked(mockRegistry.tonConnectService.clearSessions).mock.invocationCallOrder[0]
      )
    })

    it('keeps account-scoped state when wallet import fails', async () => {
      vi.mocked(mockRegistry.walletManager.importWallet).mockRejectedValueOnce(new Error('Invalid mnemonic phrase'))
      const mnemonic = Array.from({ length: 24 }, (_, index) => `word${index + 1}`)
      const password = 'correct horse battery staple'
      const handler = mockHandlers.get(IPC_CHANNELS.WALLET_IMPORT)!

      const result = await handler(createMockEvent(), mnemonic, password, 'v5R1')

      expect(result).toEqual({
        ok: false,
        error: { code: 'INVALID_MNEMONIC', message: 'Invalid mnemonic phrase', retryable: false },
      })
      expect(mockRegistry.walletHistoryManager.clear).not.toHaveBeenCalled()
      expect(mockRegistry.tonConnectService.clearSessions).not.toHaveBeenCalled()
    })

    it('requires native confirmation before replacing an existing wallet', async () => {
      vi.mocked(mockRegistry.walletManager.getState).mockReturnValue({ isCreated: true, address: 'UQCurrent' } as never)
      vi.mocked(mockRegistry.overlayManager.show).mockImplementation((_id, _bounds, _content, callback) => {
        callback?.('deny', {})
        return true
      })
      const handler = mockHandlers.get(IPC_CHANNELS.WALLET_IMPORT)!
      const mnemonic = await mnemonicNew(24)
      await expect(handler(createMockEvent(), mnemonic, 'correct horse battery staple', 'v5R1')).resolves.toEqual({
        ok: false,
        error: { code: 'USER_CANCELLED', message: 'Wallet import cancelled', retryable: false },
      })
      expect(mockRegistry.overlayManager.show).toHaveBeenCalledWith(
        expect.stringContaining('wallet-replace-'),
        expect.any(Object),
        expect.objectContaining({
          rows: expect.arrayContaining([
            { label: 'Current wallet', value: 'UQCurrent' },
            expect.objectContaining({ label: 'New wallet' }),
            { label: 'New account type', value: 'v5R1 · TON' },
          ]),
        }),
        expect.any(Function),
        { autoDismiss: false }
      )
      expect(mockRegistry.walletManager.importWallet).not.toHaveBeenCalled()
    })

    it.each([
      ['INSUFFICIENT_BALANCE', 'Insufficient balance', false],
      ['TRANSFER_PREFLIGHT_FAILED', 'Unable to prepare the transfer', true],
    ] as const)('preserves engine failure %s at the IPC boundary', async (code, message, retryable) => {
      vi.mocked(mockRegistry.walletManager.getState).mockReturnValue({
        isCreated: true,
        isLocked: false,
        backupVerified: true,
      } as never)
      vi.mocked(mockRegistry.tonBridgeProviders.wallet.getBridge).mockReturnValue({} as never)
      vi.mocked(mockRegistry.walletManager.sendNative).mockRejectedValue(
        new WalletEngineError(code, message, retryable)
      )
      const result = await mockHandlers.get(IPC_CHANNELS.WALLET_SEND)!(createMockEvent(), 'EQRecipient', '11')
      expect(result).toEqual({
        ok: false,
        error: { code, message, retryable },
      })
      expect(mockRegistry.overlayManager.show).not.toHaveBeenCalled()
    })

    it('delegates the complete intent and hosts the engine confirmation', async () => {
      vi.mocked(mockRegistry.walletManager.getState).mockReturnValue({
        isCreated: true,
        isLocked: false,
        backupVerified: true,
      } as never)
      vi.mocked(mockRegistry.tonBridgeProviders.wallet.getBridge).mockReturnValue({} as never)
      vi.mocked(mockRegistry.overlayManager.show).mockImplementation((_id, _bounds, _content, callback) => {
        callback?.('approve', {})
        return true
      })
      vi.mocked(mockRegistry.walletManager.sendNative).mockImplementation(async (input, authorize) => {
        const decision = await authorize({
          operationId: input.operationId,
          identity: mockRegistry.walletManager.getIdentitySnapshot()!,
          messages: [{ address: 'EQRecipient', amount: input.amount }],
          estimatedFee: '1',
          walletBalance: '100',
          validUntil: 2000000000,
          comment: input.comment,
          commentEncrypted: Boolean(input.encrypted),
        })
        expect(decision.action).toBe('approve')
        return {
          id: input.operationId,
          type: 'send',
          address: 'EQRecipient',
          amount: input.amount,
          timestamp: 1,
          status: 'pending',
        }
      })
      const id = '11111111-1111-4111-8111-111111111111'
      const result = await mockHandlers.get(IPC_CHANNELS.WALLET_SEND)!(
        createMockEvent(),
        'example.ton',
        '10',
        'Thanks',
        true,
        id
      )
      expect(result).toMatchObject({ id, status: 'pending' })
      expect(mockRegistry.walletManager.sendNative).toHaveBeenCalledWith(
        { to: 'example.ton', amount: '10', comment: 'Thanks', encrypted: true, operationId: id },
        expect.any(Function)
      )
      expect(mockRegistry.overlayManager.show).toHaveBeenCalledWith(
        expect.stringContaining('wallet-transfer-'),
        expect.any(Object),
        expect.objectContaining({
          rows: expect.arrayContaining([expect.objectContaining({ label: 'Memo', value: 'Thanks' })]),
        }),
        expect.any(Function),
        { autoDismiss: false }
      )
      expect(mockRegistry.walletManager.send).not.toHaveBeenCalled()
    })

    it('shows every recipient and the total before retrying a signed batch', async () => {
      vi.mocked(mockRegistry.overlayManager.show).mockImplementation((_id, _bounds, _content, callback) => {
        callback?.('approve', {})
        return true
      })
      vi.mocked(mockRegistry.walletManager.retryOperation).mockImplementation(async (id, authorize) => {
        expect(
          await authorize({
            operationId: id,
            identity: mockRegistry.walletManager.getIdentitySnapshot()!,
            messages: [
              { address: 'first', amount: '1000000000' },
              { address: 'second', amount: '2000000000' },
            ],
            estimatedFee: '100',
            walletBalance: '5000000000',
            validUntil: 2000000000,
          })
        ).toBe(true)
        return { id, type: 'send', address: 'first', amount: '1000000000', timestamp: 1, status: 'pending' }
      })
      await mockHandlers.get(IPC_CHANNELS.WALLET_RETRY_OPERATION)!(createMockEvent(), 'batch')
      expect(mockRegistry.overlayManager.show).toHaveBeenCalledWith(
        expect.any(String),
        expect.any(Object),
        expect.objectContaining({
          amount: '3 GRAM',
          rows: expect.arrayContaining([
            { label: 'To 1', value: 'first 1 GRAM' },
            { label: 'To 2', value: 'second 2 GRAM' },
          ]),
        }),
        expect.any(Function),
        { autoDismiss: false }
      )
      expect(mockRegistry.walletManager.send).not.toHaveBeenCalled()
    })
  })

  it('promotes a shared jetton prefetch and returns balances before requesting logos', async () => {
    const { walletManager, tonIndexerClient } = mockRegistry
    const addressRaw = '0:' + '11'.repeat(32)
    vi.mocked(walletManager.getState).mockReturnValue({ ...walletManager.getState(), addressRaw })
    vi.mocked(tonIndexerClient.isEnabled).mockReturnValue(true)
    const page = deferred<Awaited<ReturnType<typeof tonIndexerClient.getJettonWallets>>>()
    const getJettons = vi.fn<typeof tonIndexerClient.getJettonWallets>().mockReturnValue(page.promise)
    tonIndexerClient.getJettonWallets = getJettons
    const list = mockHandlers.get(IPC_CHANNELS.WALLET_GET_JETTONS)!
    const thumbnail = mockHandlers.get(IPC_CHANNELS.WALLET_GET_ASSET_THUMBNAIL)!
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(new Uint8Array([1]), { headers: { 'content-type': 'image/png' } }))
    try {
      const query = { offset: 0, session: 1, background: true }
      const warm = list(createMockEvent(), query)
      expect(getJettons.mock.calls[0][4]?.priority).toBeLessThan(0)
      const visible = list(createMockEvent(), { ...query, background: false })
      expect(getJettons.mock.calls[0][4]?.priority).toBeGreaterThan(0)
      expect(getJettons).toHaveBeenCalledOnce()
      page.resolve({
        jettons: [{ master: addressRaw, balance: '100', logoUrl: 'https://proxy.toncenter.com/jetton.png' }],
        nextOffset: null,
      })
      const [before, after] = await Promise.all([warm, visible])
      expect(before).toEqual(after)
      const [item] = after.jettons
      expect(item.balance).toBe('100')
      expect(item).not.toHaveProperty('logoUrl')
      expect(fetch).not.toHaveBeenCalled()
      expect(await thumbnail(createMockEvent(), item.thumbnailKey)).toBe('data:image/png;base64,AQ==')
      vi.mocked(walletManager.getSessionRevision).mockReturnValue(2)
      expect(await thumbnail(createMockEvent(), item.thumbnailKey)).toMatchObject({
        error: { code: 'IDENTITY_CHANGED' },
      })
      expect(await list(createMockEvent(), query)).toMatchObject({ error: { code: 'IDENTITY_CHANGED' } })
      expect(getJettons).toHaveBeenCalledOnce()
    } finally {
      fetch.mockRestore()
    }
  })

  it('keeps DNS images local and limits deferred thumbnails and auctions to the requesting wallet', async () => {
    const addressRaw = '0:' + '11'.repeat(32)
    const previewUrl = 'https://proxy.toncenter.com/example.png'
    const { walletManager, tonIndexerClient } = mockRegistry
    vi.mocked(walletManager.getState).mockReturnValue({ ...walletManager.getState(), addressRaw })
    vi.mocked(tonIndexerClient.isEnabled).mockReturnValue(true)
    vi.mocked(tonIndexerClient.getNftItems).mockResolvedValue({
      nfts: [
        { address: '0:' + '22'.repeat(32), dnsKind: 'ton', name: 'alice.ton', previewUrl },
        { address: '0:' + '33'.repeat(32), previewUrl },
      ],
      nextOffset: null,
    })
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(new Uint8Array([1]), { headers: { 'content-type': 'image/png' } }))
    try {
      const list = mockHandlers.get(IPC_CHANNELS.WALLET_GET_NFTS)!
      const thumbnail = mockHandlers.get(IPC_CHANNELS.WALLET_GET_ASSET_THUMBNAIL)!
      const { nfts, session } = await list(createMockEvent(), 0)
      expect(nfts[0].thumbnailKey).toBeUndefined()
      expect(fetch).not.toHaveBeenCalled()
      expect(await thumbnail(createMockEvent(), nfts[1].thumbnailKey)).toBe('data:image/png;base64,AQ==')
      vi.mocked(walletManager.getSessionRevision).mockReturnValue(session + 1)
      const changed = { ok: false, error: { code: 'IDENTITY_CHANGED' } }
      expect(await thumbnail(createMockEvent(), nfts[1].thumbnailKey)).toMatchObject(changed)
      expect(await list(createMockEvent(), { wonForSession: session })).toMatchObject(changed)
    } finally {
      fetch.mockRestore()
    }
  })

  describe('wallet history', () => {
    const transaction = {
      id: 'current-history',
      type: 'receive' as const,
      amount: '1',
      address: `0:${'11'.repeat(32)}`,
      timestamp: 1,
      status: 'confirmed' as const,
    }

    const address = Address.parseRaw(transaction.address)
    const displayAddress = address.toString({ bounceable: false })
    const displayTransaction = { ...transaction, address: displayAddress }

    it.each([
      ['raw', transaction.address],
      ['EQ', address.toString({ bounceable: true })],
      ['UQ', displayAddress],
    ])('formats %s addresses in history reads and view snapshots', async (_format, inputAddress) => {
      const source = { ...transaction, address: inputAddress }
      vi.mocked(mockRegistry.walletManager.getHistory).mockResolvedValue([source])
      const result = await mockHandlers.get(IPC_CHANNELS.WALLET_GET_HISTORY)!(createMockEvent(), 1)
      expect(result).toEqual([displayTransaction])
      expect(mockRegistry.walletManager.getHistory).toHaveBeenCalledWith(1)
      expect(mockRegistry.walletManager.snapshot).not.toHaveBeenCalled()

      const snapshot = mockRegistry.walletManager.snapshot()
      vi.mocked(mockRegistry.walletManager.snapshot).mockReturnValue({ ...snapshot, transactions: [source] })
      expect(await mockHandlers.get(IPC_CHANNELS.WALLET_GET_SNAPSHOT)!(createMockEvent())).toMatchObject({
        transactions: [displayTransaction],
      })
      expect(source.address).toBe(inputAddress)
    })

    it.each([true, false])(
      'returns the current snapshot after a superseded read (wallet present: %s)',
      async (isCreated) => {
        const pending = deferred<void>()
        vi.mocked(mockRegistry.walletManager.getHistory).mockImplementationOnce(async () => {
          await pending.promise
          throw new WalletEngineError('SUPERSEDED', 'Wallet history request was superseded')
        })
        const loading = mockHandlers.get(IPC_CHANNELS.WALLET_GET_HISTORY)!(createMockEvent(), 1)
        const previous = mockRegistry.walletManager.snapshot()
        vi.mocked(mockRegistry.walletManager.snapshot)
          .mockClear()
          .mockReturnValue({
            ...previous,
            isCreated,
            revision: previous.revision + 1,
            sessionRevision: previous.sessionRevision + 1,
            transactions: isCreated ? [transaction, { ...transaction, id: 'second' }] : [],
          })
        pending.resolve()
        expect(await loading).toEqual(isCreated ? [displayTransaction] : [])
        expect(mockRegistry.walletManager.snapshot).toHaveBeenCalledOnce()
      }
    )

    it.each([
      new Error('Liteserver unavailable'),
      new Error('Wallet history request was superseded'),
      new WalletEngineError('SHUTDOWN', 'Wallet engine is shut down'),
    ])('preserves genuine history failures: %s', async (error) => {
      vi.mocked(mockRegistry.walletManager.getHistory).mockRejectedValue(error)
      expect(await mockHandlers.get(IPC_CHANNELS.WALLET_GET_HISTORY)!(createMockEvent())).toEqual({
        ok: false,
        error: { code: 'WALLET_HISTORY_FAILED', message: 'Unable to load wallet history', retryable: false },
      })
      expect(mockRegistry.walletManager.snapshot).not.toHaveBeenCalled()
    })
  })

  describe('wallet snapshots and comment decryption', () => {
    it('returns a view snapshot without the signed journal', async () => {
      vi.mocked(mockRegistry.walletManager.snapshot).mockReturnValue({
        isCreated: true,
        address: 'wallet',
        addressRaw: 'raw',
        publicKey: 'key',
        balance: '10',
        revision: 5,
        sessionRevision: 2,
        transactions: [],
        operations: [{ boc: 'signed' }],
      } as never)
      const result = await mockHandlers.get(IPC_CHANNELS.WALLET_GET_SNAPSHOT)!(createMockEvent())
      expect(result).toMatchObject({ revision: 5, sessionRevision: 2, transactions: [] })
      expect(result).not.toHaveProperty('operations')
    })

    it('rejects decryption while locked and delegates it to the engine after unlock', async () => {
      const request = { sender: '0:' + '11'.repeat(32), body: 'encoded-comment' }
      const handler = mockHandlers.get(IPC_CHANNELS.WALLET_DECRYPT_COMMENT)!
      vi.mocked(mockRegistry.walletManager.getState).mockReturnValue({ isLocked: true } as never)
      expect(await handler(createMockEvent(), request)).toMatchObject({ ok: false, error: { code: 'WALLET_LOCKED' } })
      expect(mockRegistry.walletManager.decryptComment).not.toHaveBeenCalled()
      vi.mocked(mockRegistry.walletManager.getState).mockReturnValue({ isLocked: false } as never)
      vi.mocked(mockRegistry.walletManager.decryptComment).mockResolvedValue('authenticated comment')
      expect(await handler(createMockEvent(), request)).toBe('authenticated comment')
      expect(mockRegistry.walletManager.decryptComment).toHaveBeenCalledWith(request)
    })
  })

  describe('Storage Handlers', () => {
    it('STORAGE_ADD_BAG forwards a valid bagId to addBag', async () => {
      const handler = mockHandlers.get(IPC_CHANNELS.STORAGE_ADD_BAG)!
      expect(handler).toBeDefined() // Skip if not registered

      // Valid 64-char hex
      const validBagId = 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2'
      await handler(createMockEvent(), validBagId, 'Test Bag')

      expect(mockStorageManager.addBag).toHaveBeenCalledWith(validBagId)
    })

    it('STORAGE_ADD_BAG rejects invalid bagId', async () => {
      const handler = mockHandlers.get(IPC_CHANNELS.STORAGE_ADD_BAG)!
      expect(handler).toBeDefined()

      const invalidBagId = 'invalid-bag-id'
      const result = await handler(createMockEvent(), invalidBagId, 'Test')

      expect(result).toEqual({
        ok: false,
        error: { code: 'INVALID_INPUT', message: 'Invalid request payload', retryable: false },
      })
      expect(mockStorageManager.addBag).not.toHaveBeenCalled()
    })

    it('STORAGE_REMOVE_BAG removes bag by id', async () => {
      const handler = mockHandlers.get(IPC_CHANNELS.STORAGE_REMOVE_BAG)!
      expect(handler).toBeDefined()

      const validBagId = 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2'
      await handler(createMockEvent(), validBagId)

      expect(mockStorageManager.removeBag).toHaveBeenCalledWith(validBagId)
    })
  })

  describe('Settings Handlers', () => {
    it('SETTINGS_SET updates a setting category', async () => {
      const handler = mockHandlers.get(IPC_CHANNELS.SETTINGS_SET)!
      expect(handler).toBeDefined()

      await handler(createMockEvent(), 'network', { proxyPort: 9000 })

      expect(mockRegistry.settingsCoordinator.apply).toHaveBeenCalledWith({ network: { proxyPort: 9000 } })
    })

    it('SETTINGS_APPLY submits one multi-category transaction', async () => {
      const handler = mockHandlers.get(IPC_CHANNELS.SETTINGS_APPLY)!
      const patch = { network: { proxyPort: 9000 }, privacy: { clearOnExit: false } }

      const result = await handler(createMockEvent(), patch)

      expect(mockRegistry.settingsCoordinator.apply).toHaveBeenCalledWith(patch)
      expect(result).toEqual(AppSettingsSchema.parse({}))
    })

    it('SETTINGS_SET reports runtime apply failures', async () => {
      vi.mocked(mockRegistry.settingsCoordinator.apply).mockRejectedValueOnce(
        new SettingsRuntimeApplyError(new Error('port unavailable'))
      )
      const handler = mockHandlers.get(IPC_CHANNELS.SETTINGS_SET)!

      const result = await handler(createMockEvent(), 'network', { proxyPort: 9000 })

      expect(result).toEqual({
        ok: false,
        error: { code: 'RUNTIME_APPLY_FAILED', message: 'Unable to apply settings', retryable: false },
      })
    })

    it('SETTINGS_RESET restores defaults', async () => {
      const handler = mockHandlers.get(IPC_CHANNELS.SETTINGS_RESET)!
      expect(handler).toBeDefined()

      await handler(createMockEvent())

      expect(mockRegistry.settingsCoordinator.reset).toHaveBeenCalled()
    })

    it('flushes native logs before copying the diagnostic report', async () => {
      const handler = mockHandlers.get(IPC_CHANNELS.SETTINGS_DIAGNOSTICS_COPY)!
      await handler(createMockEvent())

      expect(loggingMocks.flushNativeLogs).toHaveBeenCalledOnce()
      expect(loggingMocks.clipboardWriteText).toHaveBeenCalledOnce()
      expect(loggingMocks.flushNativeLogs.mock.invocationCallOrder[0]).toBeLessThan(
        loggingMocks.clipboardWriteText.mock.invocationCallOrder[0]
      )
    })

    it('waits for the diagnostic clipboard write before reporting success', async () => {
      let finishWrite!: () => void
      loggingMocks.clipboardWriteText.mockReturnValueOnce(
        new Promise<void>((resolve) => {
          finishWrite = resolve
        })
      )
      const handler = mockHandlers.get(IPC_CHANNELS.SETTINGS_DIAGNOSTICS_COPY)!
      const settled = vi.fn()
      const result = handler(createMockEvent()).then(settled)

      await vi.waitFor(() => expect(loggingMocks.clipboardWriteText).toHaveBeenCalledOnce())
      expect(settled).not.toHaveBeenCalled()
      finishWrite()
      await result
      expect(settled).toHaveBeenCalledWith({ success: true })
    })

    it('reports diagnostic clipboard write failures through IPC', async () => {
      loggingMocks.clipboardWriteText.mockRejectedValueOnce(new Error('Clipboard unavailable'))
      const handler = mockHandlers.get(IPC_CHANNELS.SETTINGS_DIAGNOSTICS_COPY)!

      expect(await handler(createMockEvent())).toEqual({
        ok: false,
        error: { code: 'IPC_INTERNAL_ERROR', message: 'Operation failed', retryable: false },
      })
    })
  })

  describe('Event Forwarding', () => {
    it('forwards proxy status events to renderer', async () => {
      // Emit event on proxy manager
      ;(mockRegistry.proxyManager as EventEmitter).emit('status', 'connected')

      await vi.waitFor(() =>
        expect(mockMainWindow.webContents.send).toHaveBeenCalledWith(
          'proxy:status',
          expect.objectContaining({ status: 'connected' })
        )
      )
    })

    it('forwards storage bags-updated events to renderer', () => {
      const bags = [
        {
          id: 'bag1',
          name: 'Test',
          size: 100,
          downloaded: 50,
          uploadSpeed: 0,
          downloadSpeed: 10,
          peers: 1,
          filesCount: 2,
          status: 'downloading',
        },
      ]
      ;(mockRegistry.storageManager as EventEmitter).emit('bags-updated', bags)

      expect(mockMainWindow.webContents.send).toHaveBeenCalledWith('storage:bags-updated', bags)
    })

    it('forwards storage started event to renderer', () => {
      ;(mockRegistry.storageManager as EventEmitter).emit('started')

      expect(mockMainWindow.webContents.send).toHaveBeenCalledWith('storage:status', { running: true })
    })

    it('forwards storage stopped event to renderer', () => {
      ;(mockRegistry.storageManager as EventEmitter).emit('stopped')

      expect(mockMainWindow.webContents.send).toHaveBeenCalledWith('storage:status', { running: false })
    })
  })
})

describe('Security - Input Validation', () => {
  beforeEach(resetHandlersTestEnv)

  it('supersedes pending navigation for the requested internal tab', async () => {
    const handler = mockHandlers.get(IPC_CHANNELS.NAVIGATE)!

    await handler(createMockEvent(), 'ton://settings', 'tab-2')

    expect(hideAllViews).toHaveBeenCalledWith('tab-2')
  })

  it('navigation handler rejects javascript: URLs', async () => {
    const handler = mockHandlers.get(IPC_CHANNELS.NAVIGATE)!
    expect(handler).toBeDefined()

    const result = await handler(createMockEvent(), 'javascript:alert(1)')

    expect(result).toMatchObject({
      ok: false,
      error: { code: 'INVALID_URL', message: 'Invalid navigation URL', retryable: false },
    })
    expect(navigateInTab).not.toHaveBeenCalled()
  })

  it('navigation handler rejects data: URLs', async () => {
    const handler = mockHandlers.get(IPC_CHANNELS.NAVIGATE)!
    expect(handler).toBeDefined()

    const result = await handler(createMockEvent(), 'data:text/html,<script>alert(1)</script>')

    expect(result).toMatchObject({ ok: false, error: { code: 'INVALID_URL', retryable: false } })
    expect(navigateInTab).not.toHaveBeenCalled()
  })

  it('navigation handler rejects file: URLs', async () => {
    const handler = mockHandlers.get(IPC_CHANNELS.NAVIGATE)!
    expect(handler).toBeDefined()

    const result = await handler(createMockEvent(), 'file:///etc/passwd')

    expect(result).toMatchObject({ ok: false, error: { code: 'INVALID_URL', retryable: false } })
    expect(navigateInTab).not.toHaveBeenCalled()
  })
})

// ─── Cocoon AI Handlers ──────────────────────────────────────────────────────

/**
 * Wallet data fixture reused across Cocoon handler tests.
 * nodeSecretBase64 maps to nodeWalletKeyBase64 in CocoonConfig (the field rename
 * happens inside the COCOON_START handler before calling cocoonManager.start()).
 */
const MOCK_COCOON_WALLET = {
  ownerMnemonic: ['word1', 'word2'],
  nodeSecretBase64: 'c2VjcmV0YmFzZTY0',
  nodePublicKeyHex: 'aabbccdd',
  ownerAddress: 'EQCns7bYSp0igFvS1wpb5wsZjCKCV19MD5AVzI4EyxsnU73k',
  nodeAddress: 'EQCns7bYSp0igFvS1wpb5wsZjCKCV19MD5AVzI4EyxsnU73k',
  createdAt: 1_700_000_000_000,
}
const MOCK_COCOON_MNEMONIC = Array.from({ length: 24 }, (_, index) => `word${index + 1}`)

const COCOON_ROOT_MAINNET = 'EQCns7bYSp0igFvS1wpb5wsZjCKCV19MD5AVzI4EyxsnU73k'

describe('Cocoon AI Handlers', () => {
  beforeEach(resetHandlersTestEnv)

  it.each([IPC_CHANNELS.COCOON_START, IPC_CHANNELS.COCOON_FLOW_STAKE])(
    'blocks %s while Cocoon is disabled',
    async (channel) => {
      vi.mocked(getSetting).mockReturnValue({ enabled: false, autostart: false })
      const result = await mockHandlers.get(channel)!(createMockEvent())
      expect(result).toMatchObject({ ok: false, error: { code: 'FEATURE_DISABLED' } })
      expect(mockRegistry.cocoonManager.start).not.toHaveBeenCalled()
    }
  )

  it('reports a missing archive entry with its declared business code', async () => {
    const handler = mockHandlers.get(IPC_CHANNELS.COCOON_ARCHIVE_EXPORT_MNEMONIC)!

    const result = await handler(createMockEvent(), { archivedAt: 1_700_000_000_000 })

    expect(result).toEqual({
      ok: false,
      error: { code: 'ARCHIVE_NOT_FOUND', message: 'Archive entry not found', retryable: false },
    })
  })

  // ── COCOON_START ────────────────────────────────────────────────────────────

  describe('COCOON_START', () => {
    it('reads wallet from disk and calls cocoonManager.start with correct params', async () => {
      vi.mocked(loadCocoonWallet).mockResolvedValueOnce(MOCK_COCOON_WALLET)
      const handler = mockHandlers.get(IPC_CHANNELS.COCOON_START)!

      const result = await handler(createMockEvent())

      expect(result.success).toBe(true)
      expect(result.httpPort).toBe(10000)
      expect(mockRegistry.cocoonManager.start).toHaveBeenCalledWith(
        {
          ownerAddress: MOCK_COCOON_WALLET.ownerAddress,
          nodeWalletKeyBase64: MOCK_COCOON_WALLET.nodeSecretBase64,
          rootContractAddress: COCOON_ROOT_MAINNET,
        },
        mockRegistry.cocoonManager.getStartSignal()
      )
    })

    it('does not expose any secret values in the success envelope', async () => {
      vi.mocked(loadCocoonWallet).mockResolvedValueOnce(MOCK_COCOON_WALLET)
      const handler = mockHandlers.get(IPC_CHANNELS.COCOON_START)!

      const result = await handler(createMockEvent())

      expect(result).toEqual({ success: true, httpPort: 10000 })
      expect(JSON.stringify(result)).not.toContain(MOCK_COCOON_WALLET.nodeSecretBase64)
    })

    it('returns error when wallet is not initialized', async () => {
      // loadCocoonWallet returns null by default (factory mock)
      const handler = mockHandlers.get(IPC_CHANNELS.COCOON_START)!

      const result = await handler(createMockEvent())

      expect(result).toEqual({
        ok: false,
        error: { code: 'START_FAILED', message: 'Operation failed', retryable: false },
      })
      expect(loadCocoonWallet).toHaveBeenCalledOnce()
      expect(mockRegistry.cocoonManager.start).not.toHaveBeenCalled()
    })

    it('is idempotent when manager is already in ready state', async () => {
      // Manager already running: don't re-spawn, just return current port.
      vi.mocked(mockRegistry.cocoonManager.getState).mockReturnValueOnce({
        kind: 'ready',
        httpPort: 10000,
      })
      const handler = mockHandlers.get(IPC_CHANNELS.COCOON_START)!

      const result = await handler(createMockEvent())

      expect(result.success).toBe(true)
      expect(result.httpPort).toBe(10000)
      expect(mockRegistry.cocoonManager.start).not.toHaveBeenCalled()
      // loadCocoonWallet is also skipped — no reason to read secrets when
      // we're not starting anything.
      expect(loadCocoonWallet).not.toHaveBeenCalled()
    })

    it('returns error without calling start() when manager is already starting', async () => {
      vi.mocked(mockRegistry.cocoonManager.getState).mockReturnValueOnce({
        kind: 'starting',
        phase: 'client-runner',
      })
      const handler = mockHandlers.get(IPC_CHANNELS.COCOON_START)!

      const result = await handler(createMockEvent())

      expect(result).toMatchObject({
        ok: false,
        error: { code: 'ALREADY_STARTING', message: 'Cocoon is already starting', retryable: true },
      })
      expect(mockRegistry.cocoonManager.start).not.toHaveBeenCalled()
      expect(loadCocoonWallet).not.toHaveBeenCalled()
    })

    it('calls stop() to reset then calls start() when manager is in crashed state', async () => {
      vi.mocked(mockRegistry.cocoonManager.getState).mockReturnValueOnce({
        kind: 'crashed',
        error: 'runner exited (code=1)',
      })
      vi.mocked(loadCocoonWallet).mockResolvedValueOnce(MOCK_COCOON_WALLET)
      const handler = mockHandlers.get(IPC_CHANNELS.COCOON_START)!

      const result = await handler(createMockEvent())

      const signal = mockRegistry.cocoonManager.getStartSignal()
      expect(mockRegistry.cocoonManager.stop).toHaveBeenCalledExactlyOnceWith(signal)
      expect(result.success).toBe(true)
      expect(mockRegistry.cocoonManager.start).toHaveBeenCalledExactlyOnceWith(
        {
          ownerAddress: MOCK_COCOON_WALLET.ownerAddress,
          nodeWalletKeyBase64: MOCK_COCOON_WALLET.nodeSecretBase64,
          rootContractAddress: COCOON_ROOT_MAINNET,
        },
        signal
      )
    })
  })

  // ── COCOON_WALLET_CREATE ────────────────────────────────────────────────────

  describe('COCOON_WALLET_CREATE', () => {
    it('returns ownerAddress, nodeAddress, and mnemonic for one-time display', async () => {
      vi.mocked(generateCocoonWallet).mockResolvedValueOnce({
        ownerAddress: 'EQOwner',
        nodeAddress: 'EQNode',
        mnemonic: MOCK_COCOON_MNEMONIC,
      })
      const handler = mockHandlers.get(IPC_CHANNELS.COCOON_WALLET_CREATE)!

      const result = await handler(createMockEvent())

      expect(result).toEqual({
        ownerAddress: 'EQOwner',
        nodeAddress: 'EQNode',
        mnemonic: MOCK_COCOON_MNEMONIC,
      })
      expect(generateCocoonWallet).toHaveBeenCalledTimes(1)
    })

    it('does not include raw secrets in the result envelope', async () => {
      vi.mocked(generateCocoonWallet).mockResolvedValueOnce({
        ownerAddress: 'EQOwner',
        nodeAddress: 'EQNode',
        mnemonic: MOCK_COCOON_MNEMONIC,
        nodeSecretBase64: 'secret-canary',
        nodePublicKeyHex: 'public-key-canary',
      } as never)
      const handler = mockHandlers.get(IPC_CHANNELS.COCOON_WALLET_CREATE)!

      const result = await handler(createMockEvent())

      expect(result).toEqual({ ownerAddress: 'EQOwner', nodeAddress: 'EQNode', mnemonic: MOCK_COCOON_MNEMONIC })
      expect(JSON.stringify(result)).not.toContain('secret-canary')
      expect(JSON.stringify(result)).not.toContain('public-key-canary')
    })
  })

  // ── COCOON_WALLET_MARK_SETUP_COMPLETE ───────────────────────────────────────

  describe('COCOON_WALLET_MARK_SETUP_COMPLETE', () => {
    it('surfaces underlying errors as IPC envelope', async () => {
      vi.mocked(markSetupComplete).mockRejectedValueOnce(new Error('storage unavailable'))
      const handler = mockHandlers.get(IPC_CHANNELS.COCOON_WALLET_MARK_SETUP_COMPLETE)!

      const result = await handler(createMockEvent())

      expect(result).toEqual({
        ok: false,
        error: { code: 'WALLET_WRITE_FAILED', message: 'Operation failed', retryable: false },
      })
    })
  })

  // ── COCOON_SETUP_OWNER_BALANCE ──────────────────────────────────────────────

  describe('COCOON_SETUP_OWNER_BALANCE', () => {
    it('returns the balance as a decimal nano-TON string', async () => {
      const mockBridge = { getBalance: vi.fn() }
      vi.mocked(mockRegistry.tonBridgeProviders.ton.getBridge).mockReturnValueOnce(mockBridge as any)
      vi.mocked(getOwnerBalance).mockResolvedValueOnce(1_000_000_000n)
      const handler = mockHandlers.get(IPC_CHANNELS.COCOON_SETUP_OWNER_BALANCE)!

      const result = await handler(createMockEvent())

      expect(result).toBe('1000000000')
      expect(getOwnerBalance).toHaveBeenCalledWith(mockBridge)
    })

    it('returns error when bridge is not connected', async () => {
      // The shared Bridge runtime returns null by default.
      const handler = mockHandlers.get(IPC_CHANNELS.COCOON_SETUP_OWNER_BALANCE)!

      const result = await handler(createMockEvent())

      expect(result).toEqual({
        ok: false,
        error: { code: 'BRIDGE_DISCONNECTED', message: 'Bridge not connected', retryable: false },
      })
    })
  })

  // ── COCOON_SETUP_COCOON_BALANCE ─────────────────────────────────────────────

  describe('COCOON_SETUP_COCOON_BALANCE', () => {
    it('returns the cocoon node wallet balance as a decimal nano-TON string', async () => {
      const mockBridge = { getBalance: vi.fn() }
      vi.mocked(mockRegistry.tonBridgeProviders.ton.getBridge).mockReturnValueOnce(mockBridge as any)
      vi.mocked(getCocoonWalletBalance).mockResolvedValueOnce(19_500_000_000n)
      const handler = mockHandlers.get(IPC_CHANNELS.COCOON_SETUP_COCOON_BALANCE)!

      const result = await handler(createMockEvent())

      expect(result).toBe('19500000000')
      expect(getCocoonWalletBalance).toHaveBeenCalledWith(mockBridge)
    })

    it('returns error when bridge is not connected', async () => {
      const handler = mockHandlers.get(IPC_CHANNELS.COCOON_SETUP_COCOON_BALANCE)!

      const result = await handler(createMockEvent())

      expect(result).toEqual({
        ok: false,
        error: { code: 'BRIDGE_DISCONNECTED', message: 'Bridge not connected', retryable: false },
      })
    })
  })

  // ── COCOON_SETUP_FUND_COCOON ────────────────────────────────────────────────

  describe('COCOON_SETUP_FUND_COCOON', () => {
    it("'max' branch: passes 'max' to fundCocoonFromOwner and stringifies sentAmount", async () => {
      const mockBridge = {}
      vi.mocked(mockRegistry.tonBridgeProviders.ton.getBridge).mockReturnValueOnce(mockBridge as any)
      vi.mocked(fundCocoonFromOwner).mockResolvedValueOnce({
        bocHash: 'abc123',
        seqno: 5,
        sentAmount: 1_500_000_000n,
      })
      const handler = mockHandlers.get(IPC_CHANNELS.COCOON_SETUP_FUND_COCOON)!

      const result = await handler(createMockEvent(), { amount: 'max' })

      expect(result).toEqual({ bocHash: 'abc123', seqno: 5, sentAmount: '1500000000' })
      expect(fundCocoonFromOwner).toHaveBeenCalledWith(mockBridge, 'max')
    })

    it('explicit amount: converts decimal string to BigInt before delegating', async () => {
      const mockBridge = {}
      vi.mocked(mockRegistry.tonBridgeProviders.ton.getBridge).mockReturnValueOnce(mockBridge as any)
      vi.mocked(fundCocoonFromOwner).mockResolvedValueOnce({
        bocHash: 'def456',
        seqno: 3,
        sentAmount: 15_000_000_000n,
      })
      const handler = mockHandlers.get(IPC_CHANNELS.COCOON_SETUP_FUND_COCOON)!

      const result = await handler(createMockEvent(), { amount: '15000000000' })

      expect(result).toEqual({ bocHash: 'def456', seqno: 3, sentAmount: '15000000000' })
      expect(fundCocoonFromOwner).toHaveBeenCalledWith(mockBridge, 15_000_000_000n)
    })

    it('returns error for a non-numeric amount string', async () => {
      const mockBridge = {}
      vi.mocked(mockRegistry.tonBridgeProviders.ton.getBridge).mockReturnValueOnce(mockBridge as any)
      const handler = mockHandlers.get(IPC_CHANNELS.COCOON_SETUP_FUND_COCOON)!

      const result = await handler(createMockEvent(), { amount: 'not-a-number' })

      expect(result).toEqual({
        ok: false,
        error: { code: 'INVALID_INPUT', message: 'Invalid request payload', retryable: false },
      })
    })

    it('returns error when bridge is not connected', async () => {
      // The shared Bridge runtime returns null by default.
      const handler = mockHandlers.get(IPC_CHANNELS.COCOON_SETUP_FUND_COCOON)!

      const result = await handler(createMockEvent(), { amount: 'max' })

      expect(result).toEqual({
        ok: false,
        error: { code: 'BRIDGE_DISCONNECTED', message: 'Bridge not connected', retryable: false },
      })
    })
  })
})
