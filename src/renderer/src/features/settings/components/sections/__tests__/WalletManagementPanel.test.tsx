// @vitest-environment happy-dom
import { act, createRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useUIStore } from '@/features/settings/ui-store'
import { WalletManagementPanel } from '../WalletManagementPanel'
import { WalletSection, type WalletSectionHandle } from '../WalletSection'
import { walletClient } from '@/features/wallet/client'
import { stageCreatedWalletBackup } from '@/features/wallet/public'
import type { WalletProfiles } from '@shared/ipc-contract/wallet'

const primary = { id: 'legacy', name: 'Primary', address: 'UQ123example5678', addressRaw: 'primary' }
const second = { id: 'second', name: 'Savings', address: 'UQ456example9012', addressRaw: 'savings' }

const walletManagement = {
  isCreated: false,
  accounts: { activeId: null, profiles: [] } as WalletProfiles,
  passwordProtected: false,
  create: vi.fn(),
  renameAccount: vi.fn(),
  discoverAccounts: vi.fn(),
  importWallet: vi.fn(),
  exportMnemonic: vi.fn(),
  deleteWallet: vi.fn(),
  changePassword: vi.fn(),
  setupPassword: vi.fn(),
  selectAccount: vi.fn().mockResolvedValue(undefined),
  isLoading: false,
  sessionRevision: 1,
}

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

vi.mock('@/features/wallet/public', () => ({
  useWalletManagement: () => walletManagement,
  stageCreatedWalletBackup: vi.fn(),
  getWalletSessionRevision: () => 1,
  discardCreatedWalletBackup: vi.fn(),
}))

vi.mock('@/features/browser/navigation', () => ({
  useOpenOrSwitchBrowserTab: () => vi.fn(),
}))

vi.mock('../ConnectedAppsPanel', () => ({
  ConnectedAppsPanel: () => null,
}))

vi.mock('@/logger', () => ({
  createLogger: () => ({ error: vi.fn() }),
}))

vi.mock('@/features/settings/preferences-store', () => ({
  usePreferencesStore: (select: (state: { saved: { tonConnectEnabled: boolean } }) => unknown) =>
    select({ saved: { tonConnectEnabled: false } }),
}))

vi.mock('@/features/settings/client', () => ({
  settingsClient: { onChanged: vi.fn(() => () => undefined) },
}))

vi.mock('@/features/wallet/client', () => ({
  walletClient: {
    setSensitiveDisplay: vi.fn(() => Promise.resolve()),
    listArchives: vi.fn().mockResolvedValue([]),
    deleteArchive: vi.fn().mockResolvedValue(undefined),
    getSettings: vi.fn(),
    restoreArchive: vi.fn().mockResolvedValue(undefined),
  },
}))

describe('WalletManagementPanel', () => {
  let container: HTMLDivElement
  let root: Root

  const clickButton = (label: string, rootNode: ParentNode = container) => {
    const button = Array.from(rootNode.querySelectorAll('button')).find((item) => item.textContent?.trim() === label)
    if (!button) throw new Error(`Missing Wallet action: ${label}`)
    return act(async () => button.click())
  }
  const activeDialog = () => {
    const dialog = container.querySelector<HTMLDialogElement>('#wallet-settings-dialog')
    if (!dialog?.open) throw new Error('Expected an open Wallet dialog')
    return dialog
  }
  const fill = (selector: string, value: string) => {
    const input = container.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)
    if (!input) throw new Error('Expected a field')
    const prototype = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.mocked(walletClient.listArchives).mockReset().mockResolvedValue([])
    walletManagement.isCreated = false
    walletManagement.passwordProtected = false
    walletManagement.accounts = { activeId: null, profiles: [] }
    useUIStore.setState({ settingsActiveSection: 'wallet', walletManagementIntent: 'import' })
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    vi.clearAllMocks()
    vi.unstubAllGlobals()
  })

  it('opens the import dialog when requested by another Wallet surface', async () => {
    await act(async () => root.render(<WalletManagementPanel />))

    expect(container.querySelector('input[placeholder="passwordFields.password"]')).not.toBeNull()
    expect(container.querySelector('input[placeholder="passwordFields.confirmation"]')).not.toBeNull()
    expect(useUIStore.getState().walletManagementIntent).toBeNull()
  })

  it.each(['import', 'recover'] as const)('keeps the correct wallet target for %s', async (intent) => {
    walletManagement.isCreated = true
    walletManagement.accounts = { activeId: second.id, profiles: [primary, second] }
    useUIStore.setState({ walletManagementIntent: intent })
    const words = Array.from({ length: 24 }, (_, index) => `fixture-${index}`)
    walletManagement.discoverAccounts.mockResolvedValueOnce([{ ...second, version: 'v4R2', balance: null }])
    await act(async () => root.render(<WalletManagementPanel />))
    const dialog = activeDialog()
    await act(async () => fill('dialog textarea', words.join(', ')))
    await clickButton('accounts.find', dialog)
    expect(walletManagement.discoverAccounts).toHaveBeenCalledWith(words)
    const candidate = Array.from(dialog.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('v4R2')
    )
    if (!candidate) throw new Error('Expected a discovered wallet')
    await act(async () => candidate.click())
    await act(async () => fill('#wallet-import-panel input', 'fixture-password'))
    if (intent === 'recover') {
      await clickButton('accounts.recover', dialog)
      expect(dialog.querySelector('[role="alert"]')?.textContent).toBe('accounts.newPasswordRequired')
      expect(walletManagement.importWallet).not.toHaveBeenCalled()
      await act(async () => fill('dialog input[placeholder="passwordFields.confirmation"]', 'fixture-password'))
    } else {
      expect(dialog.querySelectorAll('input')).toHaveLength(1)
    }
    await clickButton(intent === 'recover' ? 'accounts.recover' : 'import.title', dialog)
    expect(walletManagement.importWallet).toHaveBeenCalledWith(
      words,
      'fixture-password',
      'v4R2',
      intent === 'recover' ? second.id : true
    )
    expect(dialog.open).toBe(false)
  })

  it('asks for the current Wallet password once when adding a wallet', async () => {
    walletManagement.isCreated = true
    walletManagement.passwordProtected = true
    useUIStore.setState({ walletManagementIntent: null })
    await act(async () => root.render(<WalletManagementPanel />))

    await clickButton('accounts.create')
    expect(activeDialog().querySelector('h2')?.textContent).toBe('accounts.create')

    expect(container.querySelector('input[placeholder="accounts.currentPassword"]')).not.toBeNull()
    expect(container.querySelector('input[placeholder="passwordFields.confirmation"]')).toBeNull()
    const backup = { creationId: 'fixture-creation', sessionRevision: 1, mnemonic: ['fixture-word'] }
    walletManagement.create.mockResolvedValueOnce(backup)
    await act(async () => fill('#wallet-create-panel input', 'fixture-password'))
    await act(async () => activeDialog().querySelector('form')?.requestSubmit())
    expect(walletManagement.create).toHaveBeenCalledWith({ additional: true, password: 'fixture-password' })
    expect(stageCreatedWalletBackup).toHaveBeenCalledWith(backup, 'fixture-password')
    expect(container.querySelector('dialog[open]')).toBeNull()
  })

  it('shows a single wallet as a settings row alongside the add actions', async () => {
    walletManagement.isCreated = true
    walletManagement.accounts = { activeId: primary.id, profiles: [primary] }
    useUIStore.setState({ walletManagementIntent: null })
    await act(async () => root.render(<WalletManagementPanel />))

    const walletGroup = container.querySelector('[data-setting-label="Primary"]')?.closest('.settings-group')
    const title = Array.from(container.querySelectorAll('h4')).find(
      (heading) => heading.textContent === 'accounts.title'
    )
    const header = title?.parentElement?.parentElement
    expect(Array.from(header?.querySelectorAll('button') ?? [], (button) => button.textContent?.trim())).toEqual([
      'accounts.create',
      'import.title',
    ])
    expect(walletGroup?.textContent).toContain('UQ123…5678')
    expect(walletGroup?.querySelector('select')).toBeNull()
    const row = walletGroup?.querySelector('[data-setting-label="Primary"]')
    expect(row?.querySelectorAll('[aria-haspopup="dialog"]')).toHaveLength(2)
    expect(row?.textContent).not.toContain('accounts.manage')
    expect(row?.textContent).not.toContain('accounts.recover')
    expect(row?.textContent).not.toContain('accounts.archive')
    expect(container.querySelector('dialog[open]')).toBeNull()
  })

  it('marks the active wallet and selects another wallet from its row', async () => {
    walletManagement.isCreated = true
    walletManagement.accounts = { activeId: primary.id, profiles: [primary, second] }
    useUIStore.setState({ walletManagementIntent: null })
    await act(async () => root.render(<WalletManagementPanel />))

    expect(container.querySelector('[data-setting-label="Primary"]')?.textContent).toContain('accounts.activeStatus')
    const button = container.querySelector<HTMLButtonElement>(
      '[data-setting-label="Savings"] [aria-label="accounts.useNamedWallet"]'
    )
    expect(button?.textContent?.trim()).toBe('accounts.useWallet')
    expect(container.textContent).not.toContain('accounts.switchDisconnect')
    await act(async () => button?.click())
    expect(walletManagement.selectAccount).toHaveBeenCalledWith(second.id)
  })

  it('opens the inactive wallet by name and passes its ID to the phrase and delete actions', async () => {
    walletManagement.isCreated = true
    walletManagement.passwordProtected = true
    walletManagement.accounts = { activeId: primary.id, profiles: [primary, second] }
    walletManagement.exportMnemonic.mockResolvedValue(['fixture-word'])
    walletManagement.deleteWallet.mockResolvedValue(undefined)
    useUIStore.setState({ walletManagementIntent: null })
    await act(async () => root.render(<WalletManagementPanel />))
    const row = container.querySelector('[data-setting-label="Savings"]')
    if (!row) throw new Error('Missing savings row')
    const groups = container.querySelectorAll('.settings-group').length
    await clickButton('accounts.phrase', row)
    expect(activeDialog().querySelector('h2')?.textContent).toBe('export.title')
    expect(activeDialog().textContent).toContain('Savings')
    expect(container.querySelectorAll('.settings-group')).toHaveLength(groups)
    await act(async () => fill('#wallet-recovery-panel input', 'fixture-password'))
    await act(async () => container.querySelector<HTMLFormElement>('#wallet-recovery-panel form')?.requestSubmit())
    expect(walletManagement.exportMnemonic).toHaveBeenCalledWith('fixture-password', second.id)
    expect(activeDialog().textContent).toContain('fixture-word')

    await act(async () => activeDialog().dispatchEvent(new Event('cancel', { cancelable: true })))
    expect(container.querySelector('dialog[open]')).toBeNull()
    expect(container.textContent).not.toContain('fixture-word')
    expect(walletClient.setSensitiveDisplay).toHaveBeenLastCalledWith(false)

    expect(row.querySelector('[title="delete.button"]')?.className).toContain(
      'bg-destructive text-destructive-foreground'
    )
    await clickButton('delete.button', row)
    expect(activeDialog().textContent).toContain(second.address)
    await act(async () => fill('#wallet-delete-panel input', 'fixture-password'))
    await act(async () => container.querySelector<HTMLFormElement>('#wallet-delete-panel')?.requestSubmit())
    expect(walletManagement.deleteWallet).toHaveBeenCalledWith('fixture-password', second.id)
    expect(walletManagement.selectAccount).not.toHaveBeenCalled()
  })

  it('edits a wallet name in its row and only saves on submit', async () => {
    walletManagement.isCreated = true
    walletManagement.accounts = { activeId: primary.id, profiles: [primary, second] }
    walletManagement.renameAccount.mockResolvedValue(undefined)
    useUIStore.setState({ walletManagementIntent: null })
    await act(async () => root.render(<WalletManagementPanel />))
    const row = container.querySelector('[data-setting-label="Savings"]')
    if (!row) throw new Error('Missing savings row')
    await clickButton('Savings', row)
    expect(container.querySelector('dialog[open]')).toBeNull()
    const input = row.querySelector('input')
    expect(input?.value).toBe('Savings')
    await act(async () => input?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    expect(row.querySelector('input')).toBeNull()
    expect(walletManagement.renameAccount).not.toHaveBeenCalled()

    await clickButton('Savings', row)
    await act(async () => fill('[data-setting-label="Savings"] input', 'Long-term'))
    expect(row.querySelector('input')?.value).toBe('Long-term')
    await act(async () => row.querySelector('form')?.requestSubmit())
    expect(walletManagement.renameAccount).toHaveBeenCalledWith(second.id, 'Long-term')
    expect(row.querySelector('input')).toBeNull()
    expect(walletManagement.selectAccount).not.toHaveBeenCalled()
  })

  it('opens seed recovery from a recovery intent and groups the password with auto-lock', async () => {
    walletManagement.isCreated = true
    walletManagement.passwordProtected = true
    walletManagement.accounts = { activeId: primary.id, profiles: [primary] }
    useUIStore.setState({ walletManagementIntent: 'recover' })
    await act(async () => root.render(<WalletManagementPanel autoLock={<div>Fixture auto-lock</div>} />))

    const dialog = activeDialog()
    expect(dialog.querySelector('h2')?.textContent).toBe('accounts.recover')
    expect(dialog.querySelector('input[placeholder="accounts.newPassword"]')).not.toBeNull()
    expect(dialog.textContent).toContain('Primary')
    expect(useUIStore.getState().walletManagementIntent).toBeNull()
    await act(async () => dialog.querySelector<HTMLButtonElement>('[aria-label="common:buttons.close"]')?.click())

    const security = container
      .querySelector('[data-setting-label="settings.management.passwordTitle"]')
      ?.closest('.settings-group')
    expect(security?.textContent).toContain('Fixture auto-lock')
    if (!security) throw new Error('Missing security settings')
    await clickButton('settings.management.change', security)
    expect(activeDialog().querySelector('input[placeholder="Current password"]')).not.toBeNull()
    expect(activeDialog().querySelector('input[placeholder="New password"]')).not.toBeNull()
  })

  it('lists old copies with the wallets and offers restoration or deletion on their rows', async () => {
    const archive = { walletId: 'legacy', archiveId: 'backup', address: 'Archived address', date: 0 }
    const other = { ...archive, archiveId: 'other', address: 'Other address' }
    vi.mocked(walletClient.listArchives).mockResolvedValueOnce([archive, other])
    useUIStore.setState({ walletManagementIntent: null })
    await act(async () => root.render(<WalletManagementPanel />))
    const restoreRow = container.querySelector('[data-setting-label="Archi…ress"]')
    const deleteRow = container.querySelector('[data-setting-label="Other…ress"]')
    if (!restoreRow || !deleteRow) throw new Error('Expected visible wallet backups')
    expect(container.querySelector('dialog[open]')).toBeNull()
    expect(deleteRow.querySelector('[title="delete.button"]')?.className).toContain(
      'bg-destructive text-destructive-foreground'
    )
    await clickButton('delete.button', deleteRow)
    expect(walletClient.deleteArchive).toHaveBeenCalledWith(other)
    expect(container.querySelector('[data-setting-label="Other…ress"]')).toBeNull()
    await clickButton('accounts.restore', restoreRow)
    const dialog = activeDialog()
    expect(dialog.querySelector('h2')?.textContent).toBe('accounts.restore')
    await act(async () => fill('dialog input[placeholder="accounts.archivePassword"]', 'old-fixture-password'))
    await act(async () => fill('dialog input[placeholder="accounts.newPassword"]', 'new-fixture-password'))
    await act(async () => dialog.querySelector('form')?.requestSubmit())
    expect(walletClient.restoreArchive).toHaveBeenCalledWith(archive, 'old-fixture-password', 'new-fixture-password')
    expect(container.querySelector('[data-setting-label="Archi…ress"]')).toBeNull()
    expect(container.querySelector('dialog[open]')).toBeNull()
  })

  it('allows clearing the right-aligned auto-lock field before saving a replacement', async () => {
    vi.mocked(walletClient.getSettings).mockResolvedValueOnce({
      autoLockMinutes: 1,
      indexerEnabled: false,
      indexerEndpoint: '',
      indexerApiKey: '',
      notificationStyle: 'popup',
      paymentMode: 'off',
      limits: { perRequest: '0', perDay: '0', perSitePerMonth: '0' },
      sitePolicies: [],
      autoPayDomains: [],
    })
    const sectionRef = createRef<WalletSectionHandle>()
    useUIStore.setState({ walletManagementIntent: null })
    await act(async () => root.render(<WalletSection sectionRef={sectionRef} />))
    const selector = 'input[aria-label="Wallet auto-lock minutes"]'
    const input = container.querySelector<HTMLInputElement>(selector)
    expect(input?.classList.contains('text-right')).toBe(true)
    expect(input?.value).toBe('1')
    await act(async () => fill(selector, ''))
    expect(input?.value).toBe('')
    expect(sectionRef.current?.hasChanges).toBe(false)
    await act(async () => fill(selector, '12'))
    expect(input?.value).toBe('12')
    expect(sectionRef.current?.hasChanges).toBe(true)
    expect(sectionRef.current?.settings.autoLockMinutes).toBe(12)
  })
})
