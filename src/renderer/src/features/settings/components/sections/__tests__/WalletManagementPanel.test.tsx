// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useUIStore } from '@/features/settings/ui-store'
import { WalletManagementPanel } from '../WalletManagementPanel'
import type { WalletProfiles } from '@shared/ipc-contract/wallet'

const primary = { id: 'legacy', name: 'Primary', address: 'UQ123example5678', addressRaw: 'primary' }
const second = { id: 'second', name: 'Savings', address: 'UQ456example9012', addressRaw: 'savings' }

const walletManagement = {
  isCreated: false,
  accounts: { activeId: null, profiles: [] } as WalletProfiles,
  passwordProtected: false,
  discoverAccounts: vi.fn(),
  importWallet: vi.fn(),
  exportMnemonic: vi.fn(),
  deleteWallet: vi.fn(),
  changePassword: vi.fn(),
  setupPassword: vi.fn(),
  selectAccount: vi.fn().mockResolvedValue(undefined),
  isLoading: false,
}

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

vi.mock('@/features/wallet/public', () => ({
  useWalletManagement: () => walletManagement,
  stageCreatedWalletBackup: vi.fn(),
  discardCreatedWalletBackup: vi.fn(),
}))

vi.mock('@/features/browser/navigation', () => ({
  useOpenOrSwitchBrowserTab: () => vi.fn(),
}))

vi.mock('@/features/wallet/client', () => ({
  walletClient: { setSensitiveDisplay: vi.fn(() => Promise.resolve()) },
}))

describe('WalletManagementPanel', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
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

  it('shows the new password fields immediately when recovery opens import', async () => {
    await act(async () => root.render(<WalletManagementPanel />))

    expect(container.querySelector('input[placeholder="passwordFields.password"]')).not.toBeNull()
    expect(container.querySelector('input[placeholder="passwordFields.confirmation"]')).not.toBeNull()
    expect(useUIStore.getState().walletManagementIntent).toBeNull()
  })

  it('asks for the current Wallet password once when adding a wallet', async () => {
    walletManagement.isCreated = true
    walletManagement.passwordProtected = true
    useUIStore.setState({ walletManagementIntent: null })
    await act(async () => root.render(<WalletManagementPanel />))

    const createButton = container.querySelector<HTMLButtonElement>('[aria-controls="wallet-create-panel"]')
    await act(async () => createButton?.click())

    expect(container.querySelector('input[placeholder="accounts.currentPassword"]')).not.toBeNull()
    expect(container.querySelector('input[placeholder="passwordFields.confirmation"]')).toBeNull()
  })

  it('shows a single wallet as a settings row alongside the add actions', async () => {
    walletManagement.isCreated = true
    walletManagement.accounts = { activeId: primary.id, profiles: [primary] }
    useUIStore.setState({ walletManagementIntent: null })
    await act(async () => root.render(<WalletManagementPanel />))

    const walletGroup = container.querySelector('[data-setting-label="Primary"]')?.closest('.settings-group')
    expect(walletGroup?.textContent).toContain('UQ123…5678')
    expect(walletGroup?.querySelector('select')).toBeNull()
    expect(walletGroup?.querySelector('[aria-controls="wallet-rename-panel"]')).not.toBeNull()
    expect(walletGroup?.querySelector('[aria-controls="wallet-create-panel"]')).not.toBeNull()
    expect(walletGroup?.querySelector('[aria-controls="wallet-import-panel"]')).not.toBeNull()
  })

  it('marks the active wallet and selects another wallet from its row', async () => {
    walletManagement.isCreated = true
    walletManagement.accounts = { activeId: primary.id, profiles: [primary, second] }
    useUIStore.setState({ walletManagementIntent: null })
    await act(async () => root.render(<WalletManagementPanel />))

    expect(container.querySelector('[data-setting-label="Primary"]')?.textContent).toContain('accounts.activeStatus')
    const select = container.querySelector<HTMLButtonElement>('[data-setting-label="Savings"] button')
    await act(async () => select?.click())
    expect(walletManagement.selectAccount).toHaveBeenCalledWith(second.id)
  })

  it('keeps recovery and password forms collapsed until their action is selected', async () => {
    walletManagement.isCreated = true
    walletManagement.passwordProtected = true
    useUIStore.setState({ walletManagementIntent: null })
    await act(async () => root.render(<WalletManagementPanel />))

    const recoveryButton = container.querySelector<HTMLButtonElement>('[aria-controls="wallet-recovery-panel"]')
    const passwordButton = container.querySelector<HTMLButtonElement>('[aria-controls="wallet-password-panel"]')
    expect(recoveryButton?.getAttribute('aria-expanded')).toBe('false')
    expect(passwordButton?.getAttribute('aria-expanded')).toBe('false')
    expect(container.querySelector('input[placeholder="passwordFields.password"]')).toBeNull()

    await act(async () => recoveryButton?.click())
    expect(recoveryButton?.getAttribute('aria-expanded')).toBe('true')
    expect(container.querySelector('input[placeholder="passwordFields.password"]')).not.toBeNull()

    await act(async () => passwordButton?.click())
    expect(recoveryButton?.getAttribute('aria-expanded')).toBe('false')
    expect(passwordButton?.getAttribute('aria-expanded')).toBe('true')
    expect(container.querySelector('input[placeholder="Current password"]')).not.toBeNull()
    expect(container.querySelector('input[placeholder="New password"]')).not.toBeNull()
  })
})
