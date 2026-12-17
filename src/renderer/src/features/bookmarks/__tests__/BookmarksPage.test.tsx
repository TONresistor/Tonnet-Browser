// @vitest-environment happy-dom
import { createInstance } from 'i18next'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nextProvider } from 'react-i18next'
import { expect, it, vi } from 'vitest'
import english from '@/locales/en/settings.json'
import french from '@/locales/fr/settings.json'
import { BookmarksPage } from '../components/BookmarksPage'

const resetBookmarks = vi.hoisted(() => vi.fn())

vi.mock('../store', () => {
  const state = { bookmarks: [], folders: [], resetBookmarks }
  return { useBookmarksStore: (selector: (value: typeof state) => unknown) => selector(state) }
})

vi.mock('@/features/browser/navigation', () => ({
  useAddBrowserTab: () => vi.fn(),
  useNavigateActiveBrowserTab: () => vi.fn(),
}))

it.each([
  {
    language: 'en',
    settings: english,
    open: 'Reset',
    title: 'Delete all bookmarks and folders',
    warning: 'This action cannot be undone.',
    cancel: 'Cancel',
    confirm: 'Delete all',
  },
  {
    language: 'fr',
    settings: french,
    open: 'Réinitialiser',
    title: 'Supprimer tous les favoris et dossiers',
    warning: 'Cette action est définitive.',
    cancel: 'Annuler',
    confirm: 'Tout supprimer',
  },
])('requires explicit confirmation before deleting all bookmarks and folders ($language)', async (copy) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const i18n = createInstance()
  await i18n.init({ lng: copy.language, resources: { [copy.language]: { settings: copy.settings } } })
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)

  const click = (label: string) => {
    const button = [...container.querySelectorAll('button')].find((item) => item.textContent?.trim() === label)
    if (!button) throw new Error(`Expected button "${label}"`)
    act(() => button.click())
  }

  try {
    act(() => {
      root.render(
        <I18nextProvider i18n={i18n}>
          <BookmarksPage />
        </I18nextProvider>
      )
    })

    click(copy.open)
    expect(container.querySelector('h3')?.textContent).toBe(copy.title)
    expect(container.textContent).toContain(copy.warning)
    expect(container.textContent).not.toContain(copy.settings.bookmarks.deleteFolderConfirm)
    expect(resetBookmarks).not.toHaveBeenCalled()

    click(copy.cancel)
    expect(container.querySelector('h3')).toBeNull()
    expect(resetBookmarks).not.toHaveBeenCalled()

    click(copy.open)
    click(copy.confirm)
    expect(resetBookmarks).toHaveBeenCalledExactlyOnceWith()
    expect(container.querySelector('h3')).toBeNull()
  } finally {
    act(() => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
  }
})
