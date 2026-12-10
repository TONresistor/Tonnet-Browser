import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AppSettingsSchema } from '@shared/types'

const mocks = vi.hoisted(() => ({
  apply: vi.fn(),
  getAll: vi.fn(),
  isAvailable: vi.fn(() => false),
  onChanged: vi.fn(() => vi.fn()),
}))

vi.mock('@/features/settings/client', () => ({
  settingsClient: {
    apply: mocks.apply,
    getAll: mocks.getAll,
    isAvailable: mocks.isAvailable,
    onChanged: mocks.onChanged,
  },
}))

vi.mock('@/logger', () => ({
  createLogger: () => ({ error: vi.fn() }),
}))

describe('preferences store', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
  })

  it('saves a custom TON homepage as a navigation URL', async () => {
    const { usePreferencesStore } = await import('../preferences-store')
    const homepage = 'http://example.ton/path'
    mocks.apply.mockResolvedValueOnce(AppSettingsSchema.parse({ general: { homepage } }))

    usePreferencesStore.getState().setDraft('homepage', ' example.ton/path ')
    await usePreferencesStore.getState().save()

    expect(mocks.apply).toHaveBeenCalledWith({ general: { homepage } })
    expect(usePreferencesStore.getState()).toMatchObject({
      saved: { homepage },
      draft: { homepage },
      hasChanges: false,
    })
  })

  it.each(['', 'https://', 'file:///tmp/home.html'])(
    'keeps an invalid homepage %j out of saved settings',
    async (value) => {
      const { usePreferencesStore } = await import('../preferences-store')

      usePreferencesStore.getState().setDraft('homepage', value)

      await expect(usePreferencesStore.getState().save()).rejects.toThrow('Invalid homepage address')
      expect(mocks.apply).not.toHaveBeenCalled()
      expect(usePreferencesStore.getState()).toMatchObject({
        saved: { homepage: 'ton://start' },
        draft: { homepage: value },
        hasChanges: true,
        isSaving: false,
      })
    }
  )

  it('defaults Cocoon off, preserves explicit choices, and saves its toggle in the Cocoon category', async () => {
    const { defaultPreferences, usePreferencesStore } = await import('../preferences-store')
    expect(AppSettingsSchema.parse({}).cocoon.enabled).toBe(false)
    expect(AppSettingsSchema.parse({ cocoon: { autostart: true } }).cocoon.enabled).toBe(false)
    expect(AppSettingsSchema.parse({ cocoon: { enabled: true } }).cocoon.enabled).toBe(true)
    expect(AppSettingsSchema.parse({ cocoon: { enabled: false } }).cocoon.enabled).toBe(false)
    usePreferencesStore.setState({ saved: { ...defaultPreferences }, draft: { ...defaultPreferences }, isLoaded: true })
    usePreferencesStore.getState().setDraft('cocoonEnabled', true)
    expect(usePreferencesStore.getState().saved.cocoonEnabled).toBe(false)
    mocks.apply.mockResolvedValueOnce(AppSettingsSchema.parse({ cocoon: { enabled: true } }))
    await usePreferencesStore.getState().save()
    expect(mocks.apply).toHaveBeenCalledWith({ cocoon: { enabled: true } })
    expect(usePreferencesStore.getState().saved.cocoonEnabled).toBe(true)
  })

  it('preserves edits made while a save is in flight', async () => {
    let resolveApply!: (settings: ReturnType<typeof AppSettingsSchema.parse>) => void
    mocks.apply.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveApply = resolve
      })
    )
    const { defaultPreferences, usePreferencesStore } = await import('../preferences-store')
    usePreferencesStore.setState({
      saved: { ...defaultPreferences },
      draft: { ...defaultPreferences, proxyPort: 9000 },
      isLoaded: true,
      hasChanges: true,
      isSaving: false,
    })

    const saving = usePreferencesStore.getState().save()
    usePreferencesStore.getState().setDraft('proxyPort', 9100)
    resolveApply(AppSettingsSchema.parse({ network: { proxyPort: 9000 } }))
    await saving

    const state = usePreferencesStore.getState()
    expect(state.saved.proxyPort).toBe(9000)
    expect(state.draft.proxyPort).toBe(9100)
    expect(state.hasChanges).toBe(true)
    expect(state.isSaving).toBe(false)
  })

  it('rejects a failed batch so later save stages can stop', async () => {
    mocks.apply.mockRejectedValueOnce(new Error('runtime failed'))
    const { defaultPreferences, usePreferencesStore } = await import('../preferences-store')
    usePreferencesStore.setState({
      saved: { ...defaultPreferences },
      draft: { ...defaultPreferences, proxyPort: 9000 },
      isLoaded: true,
      hasChanges: true,
      isSaving: false,
    })

    await expect(usePreferencesStore.getState().save()).rejects.toThrow('runtime failed')
    expect(usePreferencesStore.getState().hasChanges).toBe(true)
    expect(usePreferencesStore.getState().isSaving).toBe(false)
  })

  it('persists the Unicode-domain display preference under advanced settings', async () => {
    mocks.apply.mockResolvedValueOnce(AppSettingsSchema.parse({ advanced: { displayUnicodeDomains: true } }))
    const { defaultPreferences, usePreferencesStore } = await import('../preferences-store')
    usePreferencesStore.setState({
      saved: { ...defaultPreferences },
      draft: { ...defaultPreferences, displayUnicodeDomains: true },
      isLoaded: true,
      hasChanges: true,
      isSaving: false,
    })

    await usePreferencesStore.getState().save()

    expect(mocks.apply).toHaveBeenCalledWith({ advanced: { displayUnicodeDomains: true } })
    expect(usePreferencesStore.getState().saved.displayUnicodeDomains).toBe(true)
    expect(usePreferencesStore.getState().hasChanges).toBe(false)
  })

  it('keeps already-loaded preferences visible while refreshing from main', async () => {
    let resolveGetAll!: (settings: ReturnType<typeof AppSettingsSchema.parse>) => void
    mocks.getAll.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveGetAll = resolve
      })
    )
    const { defaultPreferences, usePreferencesStore } = await import('../preferences-store')
    usePreferencesStore.setState({
      saved: { ...defaultPreferences },
      draft: { ...defaultPreferences },
      isLoaded: true,
      hasChanges: false,
      isSaving: false,
    })

    const loading = usePreferencesStore.getState().loadFromMain()
    expect(usePreferencesStore.getState().isLoaded).toBe(true)

    resolveGetAll(AppSettingsSchema.parse({ general: { homepage: 'ton://storage' } }))
    await loading

    expect(usePreferencesStore.getState().isLoaded).toBe(true)
    expect(usePreferencesStore.getState().saved.homepage).toBe('ton://storage')
    expect(usePreferencesStore.getState().draft.homepage).toBe('ton://storage')
  })

  it('persists the experimental TON Connect preference under advanced settings', async () => {
    mocks.apply.mockResolvedValueOnce(AppSettingsSchema.parse({ advanced: { tonConnectEnabled: true } }))
    const { defaultPreferences, usePreferencesStore } = await import('../preferences-store')
    usePreferencesStore.setState({
      saved: { ...defaultPreferences },
      draft: { ...defaultPreferences, tonConnectEnabled: true },
      isLoaded: true,
      hasChanges: true,
      isSaving: false,
    })

    await usePreferencesStore.getState().save()

    expect(mocks.apply).toHaveBeenCalledWith({ advanced: { tonConnectEnabled: true } })
    expect(usePreferencesStore.getState().saved.tonConnectEnabled).toBe(true)
    expect(usePreferencesStore.getState().hasChanges).toBe(false)
  })
})
