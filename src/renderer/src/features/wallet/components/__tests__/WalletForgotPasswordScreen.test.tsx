// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WalletForgotPasswordScreen } from '../WalletForgotPasswordScreen'

vi.mock('react-i18next', async () => {
  const { default: wallet } = await import('@/locales/en/wallet.json')
  return {
    useTranslation: () => ({
      t: (key: string) =>
        key
          .split('.')
          .reduce<unknown>((value, part) => (value as Readonly<Record<string, unknown>> | undefined)?.[part], wallet) ??
        key,
    }),
  }
})

describe('WalletForgotPasswordScreen', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
  })

  it('offers recovery with the existing 24 words', async () => {
    const onRecover = vi.fn()
    const onBack = vi.fn()
    await act(async () => {
      root.render(<WalletForgotPasswordScreen onRecover={onRecover} onBack={onBack} />)
    })

    const recover = Array.from(container.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('Recover with 24 words')
    )
    expect(recover).toBeDefined()
    await act(async () => recover?.click())
    expect(onRecover).toHaveBeenCalledOnce()
    expect(onBack).not.toHaveBeenCalled()
  })

  it('offers seed recovery without creating a hidden local copy', async () => {
    await act(async () => root.render(<WalletForgotPasswordScreen onRecover={vi.fn()} onBack={vi.fn()} />))
    expect(container.textContent).toContain('Use your 24 recovery words to set a new Wallet password.')
    expect(container.querySelectorAll('button')).toHaveLength(2)
    expect(container.textContent).not.toContain('Remove from this device')
  })
})
