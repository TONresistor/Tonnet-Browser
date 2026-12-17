// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { createThemeFromBase } from '@/lib/theme-utils'
import { customThemeValue } from '../../model'
import { useThemeStore } from '../../store'
import { useThemeWorkspaceStore } from '../../workspace-store'
import { ThemePage } from '../ThemePage'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))
vi.mock('@/logger', () => ({ createLogger: () => ({ error: vi.fn() }) }))

vi.mock('../ThemeLibrary', () => ({
  ThemeLibrary: ({
    disabled,
    choices,
    selectedTheme,
    onSelect,
    onCreate,
    onImport,
  }: {
    disabled?: boolean
    choices: { value: string }[]
    selectedTheme: string
    onSelect: (theme: 'resistance-dog') => void
    onCreate: () => void
    onImport: () => void
  }) => (
    <div
      data-testid="theme-library"
      data-disabled={String(Boolean(disabled))}
      data-selected={selectedTheme}
      data-choices={choices.map((choice) => choice.value).join(',')}
    >
      <button type="button" onClick={() => onSelect('resistance-dog')}>
        select-default
      </button>
      <button type="button" onClick={onCreate}>
        create-theme
      </button>
      <button type="button" onClick={onImport}>
        import-theme
      </button>
    </div>
  ),
}))
vi.mock('../ThemeWorkbench', () => ({
  ThemeWorkbench: ({
    choice,
    theme,
    isPreviewing,
    onPreview,
    onDelete,
  }: {
    choice: { customTheme?: { id: string } }
    theme: { name: string }
    isPreviewing: boolean
    onPreview: () => void
    onDelete: () => void
  }) => (
    <div
      data-testid="theme-workbench"
      data-theme-name={theme.name}
      data-previewing={String(isPreviewing)}
      data-menu-theme={choice.customTheme?.id ?? ''}
    >
      <button type="button" onClick={onPreview}>
        preview-theme
      </button>
      <button type="button" onClick={onDelete}>
        request-delete
      </button>
    </div>
  ),
}))
vi.mock('../ThemeImportPanel', () => ({ ThemeImportPanel: () => <div data-testid="theme-import" /> }))

describe('ThemePage layout', () => {
  let container: HTMLDivElement
  let root: Root
  let themeId: string
  let theme: ReturnType<typeof createThemeFromBase>
  let deleteTheme: Mock<(themeId: string) => Promise<void>>
  let applyTheme: Mock<(theme: string) => Promise<void>>

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    theme = createThemeFromBase('resistance-dog', 'Inline editor')
    themeId = theme.id
    const value = customThemeValue(theme.id)
    deleteTheme = vi.fn().mockResolvedValue(undefined)
    applyTheme = vi.fn().mockResolvedValue(undefined)
    useThemeStore.setState({
      activeTheme: value,
      customThemes: [theme],
      isLoaded: true,
      loadError: '',
      isSaving: false,
      deleteTheme,
      applyTheme,
    })
    useThemeWorkspaceStore.setState({
      selectedTheme: value,
      selectionInitialized: true,
      workspace: 'library',
      editorDraft: theme,
      importJson: '',
    })
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
  })

  it('opens the selected theme directly in the editor and keeps the library enabled', async () => {
    await act(async () => root.render(<ThemePage />))

    expect(container.querySelector('[data-testid="theme-library"]')).not.toBeNull()
    expect(container.querySelector('[data-testid="theme-library"]')?.getAttribute('data-disabled')).toBe('false')
    expect(container.querySelector('[data-testid="theme-workbench"]')).not.toBeNull()
  })

  it('keeps light as an editor starter, not a selectable preset', async () => {
    await act(async () => root.render(<ThemePage />))
    expect(container.querySelector('[data-testid="theme-library"]')?.getAttribute('data-choices')).toBe(
      ['resistance-dog', customThemeValue(theme.id)].join(',')
    )
    const create = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent === 'create-theme'
    )
    if (!create) throw new Error('Missing create theme control')
    await act(async () => create.click())
    const light = Array.from(container.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('themeEditor.list.lightTheme')
    )
    if (!light) throw new Error('Missing light starter')
    await act(async () => light.click())
    const draft = useThemeWorkspaceStore.getState().editorDraft
    expect(draft?.isDark).toBe(false)
    expect(draft?.id).not.toBe(theme.id)
    expect(useThemeStore.getState().activeTheme).toBe(customThemeValue(theme.id))
    expect(applyTheme).not.toHaveBeenCalled()
  })

  it('switches directly to another editable theme from the sidebar', async () => {
    await act(async () => root.render(<ThemePage />))
    const selectDefault = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent === 'select-default'
    )
    if (!selectDefault) throw new Error('Missing theme selection control')
    await act(async () => selectDefault.click())

    expect(container.querySelector('[data-testid="theme-library"]')?.getAttribute('data-selected')).toBe(
      'resistance-dog'
    )
    expect(container.querySelector('[data-testid="theme-workbench"]')?.getAttribute('data-theme-name')).toContain(
      'appearance.theme.resistanceDog'
    )
  })

  it('confirms before a sidebar selection discards unsaved changes', async () => {
    await act(async () => root.render(<ThemePage />))
    await act(async () => useThemeWorkspaceStore.getState().updateEditorDraft({ ...theme, name: 'Unsaved theme name' }))

    const selectDefault = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent === 'select-default'
    )
    if (!selectDefault) throw new Error('Missing theme selection control')
    await act(async () => selectDefault.click())

    expect(container.querySelector('[data-testid="theme-library"]')?.getAttribute('data-selected')).toBe(
      customThemeValue(theme.id)
    )
    const dialog = container.querySelector('[role="dialog"]')
    expect(dialog?.textContent).toContain('actions.unsavedChanges')

    const discard = Array.from(dialog?.querySelectorAll('button') ?? []).find(
      (button) => button.textContent === 'actions.discard'
    )
    if (!discard) throw new Error('Missing discard confirmation control')
    await act(async () => discard.click())

    expect(container.querySelector('[data-testid="theme-library"]')?.getAttribute('data-selected')).toBe(
      'resistance-dog'
    )
  })

  it('uses the same discard guard before starting a new theme', async () => {
    await act(async () => root.render(<ThemePage />))
    await act(async () =>
      useThemeWorkspaceStore.getState().updateEditorDraft({ ...theme, description: 'Unsaved description' })
    )

    const createTheme = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent === 'create-theme'
    )
    if (!createTheme) throw new Error('Missing create theme control')
    await act(async () => createTheme.click())

    expect(container.querySelector('.theme-base-grid')).toBeNull()
    const discard = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')).find(
      (button) => button.textContent === 'actions.discard'
    )
    if (!discard) throw new Error('Missing discard confirmation control')
    await act(async () => discard.click())

    expect(container.querySelector('.theme-base-grid')).not.toBeNull()
  })

  it('does not expose persisted-theme menu actions for a transient edit draft', async () => {
    useThemeWorkspaceStore.setState({ workspace: 'edit', editorDraft: { ...theme, colors: { ...theme.colors } } })
    await act(async () => root.render(<ThemePage />))

    expect(container.querySelector('[data-testid="theme-workbench"]')?.getAttribute('data-menu-theme')).toBe('')
  })

  it('toggles temporary preview without persisting the active theme', async () => {
    await act(async () => root.render(<ThemePage />))
    const preview = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent === 'preview-theme'
    )
    if (!preview) throw new Error('Missing preview control')
    await act(async () => preview.click())

    expect(container.querySelector('[data-testid="theme-workbench"]')?.getAttribute('data-previewing')).toBe('true')
    expect(applyTheme).not.toHaveBeenCalled()
  })

  it('opens the existing modal pattern and deletes after explicit confirmation', async () => {
    await act(async () => root.render(<ThemePage />))

    const requestDelete = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent === 'request-delete'
    )
    if (!requestDelete) throw new Error('Missing delete request control')
    await act(async () => requestDelete.click())

    const dialog = container.querySelector('[role="dialog"]')
    expect(dialog).not.toBeNull()
    expect(deleteTheme).not.toHaveBeenCalled()
    expect(dialog?.textContent).toContain('appearance.customThemes.deleteConfirm')
    expect(dialog?.querySelector('h2')?.className).toContain('text-center')
    expect(dialog?.querySelector('p')?.className).toContain('text-center')
    expect(dialog?.querySelector('svg')).toBeNull()

    const confirm = Array.from(dialog?.querySelectorAll('button') ?? []).find(
      (button) => button.textContent === 'common:buttons.delete'
    )
    if (!confirm) throw new Error('Missing delete confirmation control')
    await act(async () => confirm.click())

    expect(deleteTheme).toHaveBeenCalledWith(themeId)
    expect(container.querySelector('[role="dialog"]')).toBeNull()
  })
})
