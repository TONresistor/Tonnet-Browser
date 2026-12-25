/**
 * App-exit cleanup. Extracted from index.ts (OPP-65).
 *
 * Clears browsing data/traces on exit when the user enabled clearOnExit, then
 * tears down tab views and services. Guarded against re-entry so the
 * window-all-closed and before-quit paths can both invoke it safely.
 */
import log from '../shared/logger'
import { clearBrowsingData } from './windows/browsing-data'
import { getSetting, loadSettings } from './settings'
import { destroyServices, type ServiceRegistry } from './services'
import { flushNativeLogs } from './logging/native-log-router'

let isCleaningUp = false

/** True once runCleanup has started, so callers can avoid racing it. */
export function isCleanupInProgress(): boolean {
  return isCleaningUp
}

export async function runCleanup(services: ServiceRegistry): Promise<void> {
  if (isCleaningUp) return
  isCleaningUp = true

  // Clear browsing data on exit if enabled
  const { clearOnExit } = getSetting('privacy')
  if (clearOnExit) {
    log.info('Clearing browsing data on exit...')
    try {
      await clearBrowsingData(services.tabManager.sessions.getAllSessions(), true)
    } catch (error) {
      log.error(`Failed to clear browsing data: ${String(error)}`)
    }

    // Clear domain lists passively accumulated from prompts (permissions,
    // payment policies). User-configured preferences stay untouched.
    try {
      const settings = loadSettings()
      const hasTraces =
        settings.bridge.permissions.length > 0 ||
        settings.wallet.sitePolicies.length > 0 ||
        settings.wallet.autoPayDomains.length > 0
      if (hasTraces) {
        await services.settingsCoordinator.apply({
          bridge: { permissions: [] },
          wallet: { sitePolicies: [], autoPayDomains: [] },
        })
        log.info('Cleared browsing traces from settings file')
      }
    } catch (error) {
      log.error(`Failed to clear browsing traces from settings: ${String(error)}`)
    }

    try {
      await services.tonConnectService.clearSessions()
      log.info('Cleared TON Connect sessions')
    } catch (error) {
      log.error(`Failed to clear TON Connect sessions: ${String(error)}`)
    }
  }

  try {
    await destroyServices(services)
  } finally {
    await flushNativeLogs(1_000)
  }
}
