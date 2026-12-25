/**
 * History Manager with 2 privacy modes:
 * - MEMORY: RAM only, cleared on exit (private/live mode)
 * - PERSISTENT: Automatically encrypted disk storage via OS keychain
 */

import { EventEmitter } from 'events'
import { createHash } from 'node:crypto'
import { getSetting } from '../settings'
import { HistoryStorageError, SafeStorageWrapper } from './safe-storage-wrapper'
import { createLogger } from '../../shared/logger'
import type { HistoryEntry, HistoryStats, PrivacySettings } from '../../shared/types'
import { HistoryEntrySchema, type HistoryPersistenceError } from '../../shared/ipc-contract/history'
import { z } from 'zod'
const log = createLogger('history')

const HistoryFileSchema = z.array(HistoryEntrySchema)
const HISTORY_SCHEMA_VERSION = 1
const historyStorageOptions = {
  version: HISTORY_SCHEMA_VERSION,
  migrate: (raw: unknown) => raw,
  parse: (raw: unknown) => HistoryFileSchema.parse(raw),
}

export enum HistoryMode {
  MEMORY = 'memory',
  PERSISTENT = 'persistent',
}

export type { HistoryEntry, HistoryStats }

export class HistoryManager extends EventEmitter {
  private entries: Map<string, HistoryEntry> = new Map()
  private maxEntries: number = 1000
  private mode: HistoryMode = HistoryMode.MEMORY
  private storage: SafeStorageWrapper<HistoryEntry[]> | null = null
  private persistenceError?: HistoryPersistenceError
  private readyPromise: Promise<void>
  private isReady: boolean = false
  private pendingEntries: Array<{ url: string; title: string; favicon?: string; countVisit: boolean }> = []
  private transitionEntries: Array<{
    url: string
    title: string
    favicon?: string
    countVisit: boolean
  }> | null = null
  private transitionPromise: Promise<unknown> | null = null
  private saveInFlight: Promise<void> | null = null
  private saveTimer: ReturnType<typeof setTimeout> | null = null
  private lastVisitKey: string = ''
  private lastVisitTime: number = 0
  private static readonly SAVE_DEBOUNCE_MS = 500
  private static readonly VISIT_DEDUP_MS = 1000

  constructor() {
    super()
    this.readyPromise = this.loadSettings().then(() => {
      this.isReady = true
      // Flush buffered entries that arrived before initialization completed
      if (this.pendingEntries.length > 0) {
        log.debug(`Flushing ${this.pendingEntries.length} buffered history entries`)
        for (const entry of this.pendingEntries) {
          this.addEntry(entry.url, entry.title, entry.favicon, entry.countVisit)
        }
        this.pendingEntries = []
      }
    })
  }

  async ready(): Promise<void> {
    return this.readyPromise
  }

  private createStorage(): SafeStorageWrapper<HistoryEntry[]> {
    return new SafeStorageWrapper('history', historyStorageOptions)
  }

  private async loadPersistedEntries(): Promise<void> {
    const storage = this.createStorage()
    if (!storage.isAvailable())
      throw new HistoryStorageError('encryption-unavailable', 'History encryption is unavailable')
    const data = await storage.read()
    const entries = new Map<string, HistoryEntry>()
    if (data && Array.isArray(data)) {
      data.forEach((entry) => {
        entries.set(entry.id, entry)
      })
      if (entries.size > this.maxEntries) {
        this.enforceLimitOn(entries, this.maxEntries)
        await storage.write([...entries.values()])
      }
      log.info(`Loaded ${entries.size} entries from persistent storage`)
    }
    this.entries = entries
    this.storage = storage
  }

  private async loadSettings(): Promise<void> {
    const settings = getSetting('privacy')
    this.mode = (settings.historyMode as HistoryMode) || HistoryMode.MEMORY
    this.maxEntries = settings.historyMaxEntries || 1000

    log.debug(`Mode: ${this.mode}, Max entries: ${this.maxEntries}`)

    // Initialize persistent storage if needed
    if (this.mode === HistoryMode.PERSISTENT) {
      try {
        await this.loadPersistedEntries()
      } catch (error) {
        log.error('Failed to load persistent history:', error)
        this.suspendPersistence(error)
      }
    }
  }

  private suspendPersistence(error: unknown): void {
    this.persistenceError = error instanceof HistoryStorageError ? error.code : 'io-error'
    this.mode = HistoryMode.MEMORY
    this.storage = null
    this.cancelSaveTimer()
    this.emit('persistence-failed', this.persistenceError)
  }

  // Keep new visits separate until a settings change or deletion commits.
  private async runTransition<T>(change: () => Promise<T>): Promise<T> {
    if (!this.isReady) await this.readyPromise
    if (this.transitionPromise) throw new Error('History settings transition in progress')
    this.transitionEntries = []
    const operation = change()
    this.transitionPromise = operation
    try {
      return await operation
    } finally {
      this.transitionPromise = null
      const pending = this.transitionEntries
      this.transitionEntries = null
      for (const entry of pending) this.addEntry(entry.url, entry.title, entry.favicon, entry.countVisit)
    }
  }

  applySettings(settings: PrivacySettings): Promise<void> {
    return this.runTransition(() => this.applySettingsOnce(settings))
  }

  private async applySettingsOnce(settings: PrivacySettings): Promise<void> {
    const nextMode = settings.historyMode as HistoryMode
    const previousMode = this.mode
    let nextEntries = this.entries
    let nextStorage = this.storage
    try {
      if (nextMode !== previousMode) {
        if (nextMode === HistoryMode.PERSISTENT) {
          const storage = this.createStorage()
          if (!storage.isAvailable())
            throw new HistoryStorageError('encryption-unavailable', 'History encryption is unavailable')
          const persisted = await storage.read()
          const entries = new Map<string, HistoryEntry>()
          for (const entry of persisted ?? []) entries.set(entry.id, entry)
          for (const entry of this.entries.values()) {
            const existing = entries.get(entry.id)
            if (!existing || entry.visitedAt >= existing.visitedAt) {
              entries.set(entry.id, {
                ...existing,
                ...entry,
                visitCount: Math.max(existing?.visitCount ?? 0, entry.visitCount),
              })
            }
          }
          this.enforceLimitOn(entries, settings.historyMaxEntries)
          await storage.write([...entries.values()])
          nextEntries = entries
          nextStorage = storage
        } else {
          await this.flushSave()
          nextStorage = null
        }
      }

      if (settings.historyMaxEntries < nextEntries.size) {
        if (nextMode === HistoryMode.PERSISTENT && previousMode === HistoryMode.PERSISTENT) {
          await this.flushSave()
        }
        const entries = new Map(nextEntries)
        this.enforceLimitOn(entries, settings.historyMaxEntries)
        if (nextMode === HistoryMode.PERSISTENT) {
          if (!nextStorage) throw new Error('Persistent history storage is unavailable')
          await nextStorage.write([...entries.values()])
        }
        nextEntries = entries
      }

      this.entries = nextEntries
      this.storage = nextStorage
      this.mode = nextMode
      this.maxEntries = settings.historyMaxEntries
      if (nextMode === HistoryMode.PERSISTENT) this.persistenceError = undefined
      if (nextMode !== previousMode) {
        this.emit('mode-changed', nextMode)
        log.info(`Mode changed: ${previousMode} → ${nextMode}`)
      }
    } catch (error) {
      if (nextStorage && nextStorage === this.storage) this.suspendPersistence(error)
      else this.persistenceError = error instanceof HistoryStorageError ? error.code : 'io-error'
      throw error
    }
  }

  /**
   * Add or update a history entry.
   * @param countVisit - if false, only updates title/favicon without incrementing visitCount
   */
  addEntry(url: string, title: string, favicon?: string, countVisit: boolean = true): void {
    // Buffer entry if manager not yet ready (readyPromise not resolved)
    if (!this.isReady) {
      log.debug(`HistoryManager not ready, buffering entry: ${url}`)
      this.pendingEntries.push({ url, title, favicon, countVisit })
      return
    }
    if (this.transitionEntries) {
      this.transitionEntries.push({ url, title, favicon, countVisit })
      return
    }

    // Don't record internal pages
    if (url.startsWith('ton://') || url.startsWith('about:') || url.startsWith('data:')) {
      return
    }

    // Don't record empty/invalid URLs
    if (!url || url.length < 5 || url.length > 16_384) {
      return
    }

    const id = this.generateId(url)
    const existing = this.entries.get(id)

    if (existing) {
      // A title update from another tab can share the same path but refer to an older visit.
      const sameUrl = existing.url === url
      if (!countVisit && !sameUrl) return
      existing.title = (title || (sameUrl ? existing.title : url)).slice(0, 4_096)
      if (countVisit) {
        existing.url = url
        const now = Date.now()
        const isDuplicate = id === this.lastVisitKey && now - this.lastVisitTime < HistoryManager.VISIT_DEDUP_MS
        if (!isDuplicate) {
          existing.visitedAt = now
          existing.visitCount++
          this.lastVisitKey = id
          this.lastVisitTime = now
        }
      }
      if (favicon) {
        existing.favicon = favicon
      }

      log.debug(`Updated: ${url} (visits: ${existing.visitCount})`)
    } else {
      // A late title update must not recreate a deleted visit.
      if (!countVisit) return
      // Create new entry
      const entry: HistoryEntry = {
        id,
        url,
        title: (title || url).slice(0, 4_096),
        visitedAt: Date.now(),
        visitCount: 1,
        favicon,
      }

      this.entries.set(id, entry)
      log.debug(`Added: ${url}`)

      // Enforce limit
      this.enforceLimit()
    }

    this.emit('entry-added', url)

    // Auto-save if persistent mode (debounced to batch rapid writes)
    if (this.mode === HistoryMode.PERSISTENT) {
      this.debouncedSave()
    }
  }

  private generateId(url: string): string {
    // Use URL as ID (remove fragments and query for deduplication)
    let cleanUrl = url
    try {
      const parsed = new URL(url)
      cleanUrl = `${parsed.protocol}//${parsed.host}${parsed.pathname}`
    } catch {
      /* Preserve the existing normalization for nonstandard URLs. */
    }
    const legacyId = Buffer.from(cleanUrl).toString('base64url')
    return legacyId.length <= 256 ? legacyId : `sha256:${createHash('sha256').update(cleanUrl).digest('hex')}`
  }

  private enforceLimit(): void {
    this.enforceLimitOn(this.entries, this.maxEntries)
  }

  private enforceLimitOn(entries: Map<string, HistoryEntry>, maxEntries: number): void {
    if (entries.size <= maxEntries) {
      return
    }

    const sorted = Array.from(entries.values()).sort((a, b) => a.visitedAt - b.visitedAt)

    const toRemove = sorted.slice(0, sorted.length - maxEntries)
    toRemove.forEach((entry) => {
      entries.delete(entry.id)
    })

    log.info(`Enforced limit: removed ${toRemove.length} old entries`)
  }

  private newestFirst(matches?: (entry: HistoryEntry) => boolean): HistoryEntry[] {
    const entries = Array.from(this.entries.values())
    return (matches ? entries.filter(matches) : entries).sort((a, b) => b.visitedAt - a.visitedAt)
  }

  async search(query: string, limit = 50): Promise<HistoryEntry[]> {
    await this.readyPromise
    const lowerQuery = query.toLowerCase()
    return this.newestFirst(
      (entry) => entry.url.toLowerCase().includes(lowerQuery) || entry.title.toLowerCase().includes(lowerQuery)
    ).slice(0, limit)
  }

  async getRecent(limit = 100): Promise<HistoryEntry[]> {
    await this.readyPromise
    return this.newestFirst().slice(0, limit)
  }

  /**
   * Get top visited sites
   */
  getTopVisited(limit: number = 20): HistoryEntry[] {
    return Array.from(this.entries.values())
      .filter((entry) => entry.visitCount > 1)
      .sort((a, b) => b.visitCount - a.visitCount)
      .slice(0, limit)
  }

  /**
   * Get entries by date range
   */
  getByDateRange(startDate: number, endDate: number): HistoryEntry[] {
    return this.newestFirst((entry) => entry.visitedAt >= startDate && entry.visitedAt <= endDate)
  }

  deleteByDateRange(startDate: number, endDate: number): Promise<number> {
    return this.deleteMatching((entry) => entry.visitedAt >= startDate && entry.visitedAt <= endDate)
  }

  async deleteEntry(id: string): Promise<boolean> {
    return (await this.deleteMatching((entry) => entry.id === id)) > 0
  }

  async deleteByPattern(pattern: string): Promise<number> {
    // Anti-ReDoS protection: validate pattern complexity
    if (!pattern || pattern.length > 500) {
      return 0
    }

    // Detect potentially dangerous patterns (catastrophic backtracking)
    const dangerousPatterns = [
      /(\*|\+|\{[0-9,]+\}){3,}/, // Multiple quantifiers in a row
      /(\(.*\+.*\))\1/, // Nested repeating groups
      /(.+\*){2,}/, // Multiple greedy quantifiers
    ]

    for (const dangerous of dangerousPatterns) {
      if (dangerous.test(pattern)) {
        throw new Error('Pattern contains potentially dangerous constructs')
      }
    }

    let regex: RegExp
    try {
      regex = new RegExp(pattern, 'i')
    } catch (err) {
      throw new Error(`Invalid regex pattern: ${err instanceof Error ? err.message : String(err)}`)
    }

    return this.deleteMatching((entry) => regex.test(entry.url) || regex.test(entry.title), true)
  }

  private deleteMatching(matches: (entry: HistoryEntry) => boolean, grouped = false): Promise<number> {
    return this.runTransition(async () => {
      const ids = new Set<string>()
      for (const entry of this.entries.values()) {
        if (matches(entry)) ids.add(entry.id)
      }
      if (this.storage) {
        if (!ids.size) return 0
        this.cancelSaveTimer()
        try {
          await this.storage.write([...this.entries.values()].filter((entry) => !ids.has(entry.id)))
        } catch (error) {
          this.suspendPersistence(error)
          throw error
        }
      } else {
        // Filter the dormant file independently. Never copy memory-only visits to disk.
        const storage = this.createStorage()
        const persisted = await storage.read()
        if (persisted) {
          const remaining = persisted.filter((entry) => !ids.has(entry.id) && !matches(entry))
          if (remaining.length !== persisted.length) await storage.write(remaining)
        }
      }

      for (const id of ids) {
        this.entries.delete(id)
        if (!grouped) this.emit('entry-deleted', id)
      }
      if (grouped && ids.size) this.emit('entries-deleted', ids.size)
      return ids.size
    })
  }

  clear(): Promise<void> {
    return this.runTransition(async () => {
      const storage = this.storage ?? this.createStorage()
      this.cancelSaveTimer()
      await storage.delete()
      this.entries.clear()
      this.lastVisitKey = ''
      this.persistenceError = undefined
      this.emit('cleared')
    })
  }

  /**
   * Get statistics
   */
  async getStats(): Promise<HistoryStats> {
    await this.readyPromise
    const entries = Array.from(this.entries.values())

    return {
      total: entries.length,
      mode: this.mode,
      oldestEntry: entries.length > 0 ? Math.min(...entries.map((e) => e.visitedAt)) : undefined,
      newestEntry: entries.length > 0 ? Math.max(...entries.map((e) => e.visitedAt)) : undefined,
      isLocked: false,
      ...(this.persistenceError ? { persistenceError: this.persistenceError } : {}),
    }
  }

  /**
   * Check if persistent file exists
   */
  async hasPersistentFile(): Promise<boolean> {
    if (!this.storage) {
      const tempStorage = new SafeStorageWrapper('history', historyStorageOptions)
      return tempStorage.exists()
    }
    return this.storage.exists()
  }

  /**
   * Debounce save: batches rapid writes into a single disk write
   */
  private cancelSaveTimer(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer)
    this.saveTimer = null
  }

  private debouncedSave(): void {
    this.cancelSaveTimer()
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null
      const save = this.savePersistent()
      this.saveInFlight = save
      void save
        .catch((err) => log.error('Auto-save failed:', err))
        .finally(() => {
          if (this.saveInFlight === save) this.saveInFlight = null
        })
    }, HistoryManager.SAVE_DEBOUNCE_MS)
  }

  /**
   * Flush any pending debounced save immediately
   */
  private async flushSave(): Promise<void> {
    if (this.saveTimer) {
      this.cancelSaveTimer()
      await this.savePersistent()
    } else {
      await this.saveInFlight
    }
  }

  /**
   * Save to persistent storage (automatic encryption)
   */
  private async savePersistent(): Promise<void> {
    const storage = this.storage
    if (!storage || this.mode !== HistoryMode.PERSISTENT) {
      return
    }

    const entries = Array.from(this.entries.values())
    try {
      await storage.write(entries)
    } catch (error) {
      if (this.storage === storage) this.suspendPersistence(error)
      throw error
    }
    log.debug(`Saved ${entries.length} entries to persistent storage`)
  }

  /**
   * Called on app exit
   */
  async onAppExit(): Promise<void> {
    await this.readyPromise
    await this.transitionPromise?.catch(() => undefined)
    if (this.mode === HistoryMode.MEMORY) {
      // Closing a private session preserves any dormant encrypted history.
      this.entries.clear()
      log.info('Memory cleared on exit')
    } else if (this.mode === HistoryMode.PERSISTENT) {
      // Flush debounced save + final save
      await this.flushSave()
      await this.savePersistent()
      log.info('Persistent history saved on exit')
    }
  }
}

// Singleton removed: use ServiceRegistry from services.ts
