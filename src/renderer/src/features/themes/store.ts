import { create } from 'zustand'
import type { AppearanceSettings, CustomTheme } from '@shared/types'
import type { ThemeType } from '@shared/defaults'
import { errorMessage } from '@shared/errors'
import { createLogger } from '@/logger'
import { parseCustomThemeId } from '@/lib/theme-utils'
import { themeClient } from './client'
import { removeTheme, upsertTheme } from './model'

const log = createLogger('themes')
let loadRequest: Promise<void> | null = null

interface ThemeState {
  activeTheme: ThemeType
  customThemes: CustomTheme[]
  isLoaded: boolean
  loadError: string | null
  isSaving: boolean
  load: () => Promise<void>
  applyTheme: (theme: ThemeType) => Promise<void>
  saveTheme: (theme: CustomTheme) => Promise<void>
  deleteTheme: (themeId: string) => Promise<void>
}

function savedAppearance(appearance: AppearanceSettings) {
  return {
    activeTheme: appearance.theme as ThemeType,
    customThemes: appearance.customThemes,
    isLoaded: true,
    loadError: null,
  }
}

export const useThemeStore = create<ThemeState>()((set, get) => {
  async function persist(patch: Partial<AppearanceSettings>) {
    set({ isSaving: true })
    try {
      set(savedAppearance(await themeClient.applyAppearance(patch)))
    } finally {
      set({ isSaving: false })
    }
  }
  return {
    activeTheme: 'resistance-dog',
    customThemes: [],
    isLoaded: false,
    loadError: null,
    isSaving: false,

    load: async () => {
      if (get().isLoaded) return
      if (loadRequest) return loadRequest
      set({ loadError: null })
      loadRequest = (async () => {
        try {
          set(savedAppearance(await themeClient.getAppearance()))
        } catch (error) {
          log.error('Failed to load themes:', error)
          set({ isLoaded: false, loadError: errorMessage(error) })
        } finally {
          loadRequest = null
        }
      })()
      return loadRequest
    },

    applyTheme: async (theme) => {
      const customId = parseCustomThemeId(theme)
      if (customId && !get().customThemes.some((candidate) => candidate.id === customId)) {
        throw new Error('Cannot apply a custom theme that is not in the library')
      }
      await persist({ theme })
    },

    saveTheme: (theme) => persist({ customThemes: upsertTheme(get().customThemes, theme) }),

    deleteTheme: (themeId) => {
      const { customThemes, activeTheme } = get()
      const next = removeTheme(customThemes, activeTheme, themeId)
      return persist({
        customThemes: next.customThemes,
        ...(next.activeTheme === activeTheme ? {} : { theme: next.activeTheme }),
      })
    },
  }
})

if (themeClient.isAvailable()) {
  const unsubscribe = themeClient.onChanged((change) => {
    if (!change.settings) {
      void useThemeStore.getState().load()
      return
    }
    if (!change.reset && change.category !== 'appearance') return
    useThemeStore.setState(savedAppearance(change.settings.appearance))
  })
  const hot = import.meta.hot
  if (hot) hot.dispose(() => unsubscribe())
}
