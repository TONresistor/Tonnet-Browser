import { app, session } from 'electron'
import { readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { isEnoent } from '../utils/errors'
import { SESSION_PARTITION } from './constants'

const DOMAIN_PREFIX = 'ton-domain-'
const BAG_PREFIX = 'ton-bag-'

export function partitionForIdentity(identity: string): string {
  if (identity.startsWith('bag:')) return `persist:${BAG_PREFIX}${identity.slice(4).toLowerCase()}`
  return `persist:${DOMAIN_PREFIX}${identity}`
}

// Cookie expiry evicts sessions from the tab cache, and a previous run may
// have left partitions that have never been opened in this process.
export async function clearBrowsingData(live: Electron.Session[], onExit = false): Promise<void> {
  const directory = join(app.getPath('sessionData'), 'Partitions')
  const failures: unknown[] = []
  const entries = await readdir(directory, { withFileTypes: true }).catch((error) => {
    if (!isEnoent(error)) failures.push(error)
    return []
  })
  const cleared = new Set<Electron.Session>()
  async function clear(target: Electron.Session): Promise<void> {
    if (cleared.has(target)) return
    cleared.add(target)
    try {
      await target.clearData()
    } catch (error) {
      failures.push(error)
    }
  }

  for (const target of live) await clear(target)
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const named = entry.name.startsWith(DOMAIN_PREFIX) || entry.name.startsWith(BAG_PREFIX)
    const partition = `persist:${entry.name}`
    if (!named && partition !== SESSION_PARTITION) continue
    try {
      await clear(session.fromPartition(partition))
      // Chromium keeps the hostname / bag ID in the empty directory name.
      if (onExit && named) await rm(join(directory, entry.name), { recursive: true, force: true })
    } catch (error) {
      failures.push(error)
    }
  }
  if (failures.length) throw new AggregateError(failures, 'Failed to clear browsing data')
}
