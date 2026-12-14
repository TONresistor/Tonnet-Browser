/**
 * Bookmarks store.
 * Persists to main-process JSON file via IPC (same pattern as settings).
 * Supports hierarchical folders (max 3 levels).
 */

import { create } from 'zustand'
import { bookmarksClient } from './client'
import { newId } from '@/lib/id'
import type { Bookmark, BookmarkFolder } from '@shared/ipc-contract/bookmarks'

export type { Bookmark, BookmarkFolder } from '@shared/ipc-contract/bookmarks'

interface BookmarksState {
  bookmarks: Bookmark[]
  folders: BookmarkFolder[]

  // Folder operations
  addFolder: (name: string, parentId: string | null) => string | null
  updateFolder: (id: string, data: { name?: string; parentId?: string | null }) => void
  removeFolder: (id: string) => void
  getFolderDepth: (folderId: string | null, visited?: Set<string>) => number
  getSubfolders: (parentId: string | null) => BookmarkFolder[]
  reorderFolders: (folderId: string, newIndex: number, parentId: string | null) => void

  // Bookmark operations
  addBookmark: (url: string, title: string, folderId?: string | null, favicon?: string) => void
  updateBookmark: (
    id: string,
    data: { url?: string; title?: string; folderId?: string | null; favicon?: string }
  ) => void
  removeBookmark: (id: string) => void
  moveBookmark: (bookmarkId: string, folderId: string | null) => void
  getBookmarksByFolder: (folderId: string | null) => Bookmark[]
  isBookmarked: (url: string) => boolean
  searchBookmarks: (query: string) => Bookmark[]
  reorderBookmarks: (bookmarkId: string, targetFolderId: string | null, newIndex: number) => void

  // Reset
  resetBookmarks: () => void
}

function moveInOrder<T extends { id: string; order: number }>(
  items: T[],
  id: string,
  index: number,
  belongsToTarget: (item: T) => boolean,
  move: (item: T) => T
): T[] {
  const item = items.find((candidate) => candidate.id === id)
  if (!item) return items
  const siblings = items
    .filter((candidate) => candidate.id !== id && belongsToTarget(candidate))
    .sort((a, b) => a.order - b.order)
  siblings.splice(index, 0, move(item))
  const updated = new Map(siblings.map((sibling, order) => [sibling.id, { ...sibling, order }]))
  return items.map((candidate) => updated.get(candidate.id) ?? candidate)
}

export const useBookmarksStore = create<BookmarksState>((set, get) => ({
  bookmarks: [],
  folders: [],

  // Folder operations
  addFolder: (name, parentId) => {
    const depth = get().getFolderDepth(parentId)
    if (depth >= 3) return null

    const folder: BookmarkFolder = {
      id: `folder-${newId()}`,
      name,
      parentId,
      createdAt: Date.now(),
      order: get().getSubfolders(parentId).length,
    }

    set((state) => ({
      folders: [...state.folders, folder],
    }))

    return folder.id
  },

  updateFolder: (id, data) => {
    set((state) => ({
      folders: state.folders.map((f) => (f.id === id ? { ...f, ...data } : f)),
    }))
  },

  removeFolder: (id) => {
    set((state) => {
      const removed = new Set([id])
      // Collect the whole subtree first so descendant bookmarks survive too.
      let changed = true
      while (changed) {
        changed = false
        for (const folder of state.folders) {
          if (folder.parentId && removed.has(folder.parentId) && !removed.has(folder.id)) {
            removed.add(folder.id)
            changed = true
          }
        }
      }
      return {
        bookmarks: state.bookmarks.map((b) => (b.folderId && removed.has(b.folderId) ? { ...b, folderId: null } : b)),
        folders: state.folders.filter((f) => !removed.has(f.id)),
      }
    })
  },

  getFolderDepth: (folderId, visited: Set<string> = new Set()) => {
    if (!folderId) return 0
    if (visited.has(folderId)) return 10
    visited.add(folderId)
    const folder = get().folders.find((f) => f.id === folderId)
    if (!folder) return 0
    const depth = 1 + get().getFolderDepth(folder.parentId, visited)
    return depth > 10 ? 10 : depth
  },

  getSubfolders: (parentId) => {
    return get()
      .folders.filter((f) => f.parentId === parentId)
      .sort((a, b) => a.order - b.order)
  },

  addBookmark: (url, title, folderId = null, favicon) => {
    if (get().isBookmarked(url)) return

    const bookmark: Bookmark = {
      id: newId(),
      url,
      title,
      favicon,
      folderId,
      createdAt: Date.now(),
      order: get().getBookmarksByFolder(folderId).length,
    }

    set((state) => ({
      bookmarks: [...state.bookmarks, bookmark],
    }))
  },

  updateBookmark: (id, data) => {
    set((state) => ({
      bookmarks: state.bookmarks.map((b) => (b.id === id ? { ...b, ...data } : b)),
    }))
  },

  removeBookmark: (id) => {
    set((state) => ({
      bookmarks: state.bookmarks.filter((b) => b.id !== id),
    }))
  },

  moveBookmark: (bookmarkId, folderId) => {
    set((state) => ({
      bookmarks: state.bookmarks.map((b) => (b.id === bookmarkId ? { ...b, folderId } : b)),
    }))
  },

  getBookmarksByFolder: (folderId) => {
    return get()
      .bookmarks.filter((b) => b.folderId === folderId)
      .sort((a, b) => a.order - b.order)
  },

  isBookmarked: (url) => {
    return get().bookmarks.some((b) => b.url === url)
  },

  searchBookmarks: (query) => {
    if (!query.trim()) return get().bookmarks
    const q = query.toLowerCase()
    return get().bookmarks.filter((b) => b.title.toLowerCase().includes(q) || b.url.toLowerCase().includes(q))
  },

  resetBookmarks: () => {
    set({
      bookmarks: [],
      folders: [],
    })
  },

  reorderBookmarks: (id, folderId, index) => {
    set(({ bookmarks }) => ({
      bookmarks: moveInOrder(
        bookmarks,
        id,
        index,
        (item) => item.folderId === folderId,
        (item) => ({ ...item, folderId })
      ),
    }))
  },

  reorderFolders: (id, index, parentId) => {
    set(({ folders }) => ({
      folders: moveInOrder(
        folders,
        id,
        index,
        (item) => item.parentId === parentId,
        (item) => ({ ...item, parentId })
      ),
    }))
  },
}))

// Load persisted data from main process (called once on app startup from App.tsx)
export async function loadBookmarksFromMain(): Promise<void> {
  try {
    const data = await bookmarksClient.load()
    if (data) {
      useBookmarksStore.setState({
        bookmarks: data.bookmarks,
        folders: data.folders ?? [],
      })
    }
  } catch (e) {
    console.error('Failed to load bookmarks:', e)
  }
}

// Persist to main process on every state change (debounced)
let saveTimer: ReturnType<typeof setTimeout> | null = null
useBookmarksStore.subscribe((state) => {
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    saveTimer = null
    bookmarksClient
      .save({
        bookmarks: state.bookmarks,
        folders: state.folders,
      })
      .catch(() => {})
  }, 300)
})

// Flush pending save before app exit
window.addEventListener('beforeunload', () => {
  if (saveTimer) {
    clearTimeout(saveTimer)
    saveTimer = null
    const state = useBookmarksStore.getState()
    // Use navigator.sendBeacon as last resort, but for Electron IPC just fire and forget
    bookmarksClient
      .save({
        bookmarks: state.bookmarks,
        folders: state.folders,
      })
      .catch(() => {})
  }
})
