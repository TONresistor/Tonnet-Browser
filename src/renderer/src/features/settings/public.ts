import { settingsClient } from './client'
import { usePreferencesStore } from './preferences-store'
import { useUIStore } from './ui-store'

export function openStorageSettings() {
  useUIStore.getState().setSettingsActiveSection('storage')
}

export function openWalletRecoverySettings() {
  const state = useUIStore.getState()
  state.setSettingsActiveSection('wallet')
  state.setWalletManagementIntent('recover')
}

export const useSeedingEnabled = () => usePreferencesStore((state) => state.saved.seedingEnabled)
export const setSeedingEnabled = (seedingEnabled: boolean) => settingsClient.set('storage', { seedingEnabled })
export const useSetPreferenceDraft = () => usePreferencesStore((state) => state.setDraft)
export const useShowBookmarksBar = () => usePreferencesStore((state) => state.saved.showBookmarksBar)
export const useShowStatusBar = () => usePreferencesStore((state) => state.saved.showStatusBar)
export const useTabOrientation = () => usePreferencesStore((state) => state.saved.tabOrientation)
export const useSavedSidebarWidth = () => usePreferencesStore((state) => state.saved.sidebarWidth)

export const useCocoonEnabled = () => usePreferencesStore((state) => state.isLoaded && state.saved.cocoonEnabled)
