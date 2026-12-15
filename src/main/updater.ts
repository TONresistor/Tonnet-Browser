/**
 * Update checker.
 * Fetches a version manifest from the project's HTTPS endpoint and, if a newer
 * release is available, opens the download page in the user's external browser.
 *
 * Uses node:https directly so the request is not subject to Chromium's
 * `host-resolver-rules` switch, which blocks all clearnet DNS for the main
 * browser session. The update check is the one explicit exception.
 */

import https from 'node:https'
import { app, shell } from 'electron'
import { createLogger } from '../shared/logger'
import { ipcFailure, secureContractHandle } from './ipc/contract-handler'
import {
  updaterCheckContract,
  updaterOpenDownloadPageContract,
  type UpdateCheckResult,
} from '../shared/ipc-contract/updater'

const log = createLogger('updater')

const MANIFEST_URL = 'https://tonnet.resistance.dog/updates.json'
const DOWNLOAD_PAGE_URL = 'https://tonnet.resistance.dog/download'
const FETCH_TIMEOUT_MS = 10_000
/** Hard cap on the manifest body so a hostile/broken server can't grow memory. */
const MANIFEST_MAX_BYTES = 64 * 1024

interface UpdateManifest {
  version: string
  releaseDate?: string
}

export function initUpdater(): void {
  secureContractHandle(updaterCheckContract, async (): Promise<UpdateCheckResult> => {
    if (!app.isPackaged) {
      return { updateAvailable: false, reason: 'dev-mode' }
    }
    try {
      const { version, releaseDate } = await fetchManifest()
      return { updateAvailable: compareSemver(version, app.getVersion()) > 0, version, releaseDate }
    } catch (error) {
      ipcFailure('UPDATE_CHECK_FAILED', 'Unable to check for updates', false, error)
    }
  })

  secureContractHandle(updaterOpenDownloadPageContract, async () => {
    try {
      await shell.openExternal(DOWNLOAD_PAGE_URL)
      return { success: true as const }
    } catch (error) {
      ipcFailure('OPEN_DOWNLOAD_PAGE_FAILED', 'Unable to open download page', false, error)
    }
  })

  log.info('Update checker initialized')
}

function parseManifest(body: string): UpdateManifest {
  const data: unknown = JSON.parse(body)
  if (!data || typeof data !== 'object' || !('version' in data) || typeof data.version !== 'string') {
    throw new Error('Update manifest missing version field')
  }
  const releaseDate = 'releaseDate' in data ? data.releaseDate : undefined
  if (releaseDate !== undefined && typeof releaseDate !== 'string') throw new Error('Invalid update release date')
  return { version: data.version, releaseDate }
}

function fetchManifest(): Promise<UpdateManifest> {
  return new Promise((resolve, reject) => {
    // No custom User-Agent: node:https sends none by default, so the update
    // check does not leak the app identity or installed version to the server
    // or any on-path observer. The server compares versions client-side.
    const req = https.get(MANIFEST_URL, { timeout: FETCH_TIMEOUT_MS }, (res) => {
      if (res.statusCode !== 200) {
        res.resume()
        reject(new Error(`Update server returned HTTP ${res.statusCode}`))
        return
      }
      const chunks: Buffer[] = []
      let received = 0
      res.on('data', (chunk: Buffer) => {
        received += chunk.length
        if (received > MANIFEST_MAX_BYTES) {
          req.destroy(new Error('Update manifest exceeds size cap'))
          return
        }
        chunks.push(chunk)
      })
      res.on('end', () => {
        try {
          resolve(parseManifest(Buffer.concat(chunks).toString('utf8')))
        } catch (err) {
          reject(err instanceof Error ? err : new Error(String(err)))
        }
      })
      res.on('error', reject)
    })
    req.on('error', reject)
    req.on('timeout', () => {
      req.destroy(new Error('Update check timed out'))
    })
  })
}

/**
 * Compare two semver-like version strings. Returns >0 if a>b, <0 if a<b, 0 if equal.
 * Supports major.minor.patch only. Pre-release suffixes are ignored.
 */
function compareSemver(a: string, b: string): number {
  const parse = (v: string): number[] =>
    v
      .split('-')[0]
      .split('.')
      .map((n) => Number.parseInt(n, 10) || 0)
  const pa = parse(a)
  const pb = parse(b)
  for (let i = 0; i < 3; i++) {
    const da = pa[i] ?? 0
    const db = pb[i] ?? 0
    if (da !== db) return da - db
  }
  return 0
}
