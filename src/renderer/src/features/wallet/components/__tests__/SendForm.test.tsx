// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { walletClient } from '@/features/wallet/client'
import { SendForm } from '../SendForm'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

vi.mock('@/features/wallet/client', () => ({
  walletClient: { resolveRecipient: vi.fn(), getJettons: vi.fn() },
}))

function setControlValue(
  control: HTMLInputElement | HTMLTextAreaElement,
  value: string,
  inputType = 'insertText'
): void {
  const prototype = control instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(control, value)
  control.dispatchEvent(new InputEvent('input', { bubbles: true, inputType }))
}

describe('SendForm', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.mocked(walletClient.getJettons).mockResolvedValue({ status: 'disabled' })
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
  })

  it('sends the comment as encrypted when its toggle is enabled', async () => {
    const onSend = vi.fn(async () => {})
    await act(async () => {
      root.render(<SendForm onSend={onSend} isSending={false} error={null} balance="5000000000" />)
    })

    const recipient = container.querySelector<HTMLInputElement>('#send-to')
    const amount = container.querySelector<HTMLInputElement>('#send-amount')
    const comment = container.querySelector<HTMLTextAreaElement>('#send-comment')
    const toggle = container.querySelector<HTMLButtonElement>('[role="switch"]')
    if (!recipient || !amount || !comment || !toggle) throw new Error('Expected send form controls')

    await act(async () => {
      setControlValue(recipient, `0:${'11'.repeat(32)}`)
      setControlValue(amount, '1')
      setControlValue(comment, 'private memo')
      toggle.click()
    })
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    expect(container.textContent).toContain('send.encryptedNote')

    const review = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent?.trim() === 'send.reviewButton'
    )
    await act(async () => review?.click())
    expect(container.textContent).toContain('send.privacy')
    expect(container.querySelector('[data-ui-icon="secure-lock"]')).not.toBeNull()

    const confirm = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent?.trim() === 'send.confirm'
    )
    await act(async () => confirm?.click())

    expect(onSend).toHaveBeenCalledWith(`0:${'11'.repeat(32)}`, '1000000000', 'private memo', true)
  })

  it.each([
    { recipient: 'invalid-address', amount: '1', label: 'invalid recipient' },
    { recipient: `0:${'11'.repeat(32)}`, amount: '0', label: 'zero amount' },
    { recipient: `0:${'11'.repeat(32)}`, amount: '0.0000000001', label: 'excess precision' },
    { recipient: `0:${'11'.repeat(32)}`, amount: '0,0000000001', label: 'excess precision with a comma' },
    { recipient: `0:${'11'.repeat(32)}`, amount: '6', label: 'amount above balance' },
  ])('blocks review and sending for $label', async ({ recipient, amount }) => {
    const onSend = vi.fn(async () => {})
    await act(async () => root.render(<SendForm onSend={onSend} isSending={false} error={null} balance="5000000000" />))
    const to = container.querySelector<HTMLInputElement>('#send-to')
    const value = container.querySelector<HTMLInputElement>('#send-amount')
    if (!to || !value) throw new Error('Expected send controls')
    await act(async () => {
      setControlValue(to, recipient)
      setControlValue(value, amount)
    })
    const review = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent?.trim() === 'send.reviewButton'
    )
    if (!review) throw new Error('Expected review action')
    expect(review.disabled).toBe(true)
    await act(async () => review.click())
    expect(container.textContent).not.toContain('send.confirm')
    expect(onSend).not.toHaveBeenCalled()
  })

  function buttonByLabel(label: string) {
    const button = Array.from(container.querySelectorAll('button')).find((item) => item.textContent?.trim() === label)
    if (!button) throw new Error(`Expected button ${label}`)
    return button
  }

  async function setupAmountForm() {
    const onSend = vi.fn(async () => {})
    const recipient = `0:${'11'.repeat(32)}`
    await act(async () =>
      root.render(<SendForm onSend={onSend} isSending={false} error={null} balance="20000000000" />)
    )
    const to = container.querySelector<HTMLInputElement>('#send-to')
    const amount = container.querySelector<HTMLInputElement>('#send-amount')
    if (!to || !amount) throw new Error('Expected send form controls')
    await act(async () => setControlValue(to, recipient))
    return { amount, onSend, recipient }
  }

  it.each([
    { text: '1,5', inputType: 'typed', units: '1500000000' },
    { text: '1.5', inputType: 'typed', units: '1500000000' },
    { text: '1,5', inputType: 'pasted', units: '1500000000' },
    { text: '1.5', inputType: 'pasted', units: '1500000000' },
    { text: '1,000000001', inputType: 'pasted', units: '1000000001' },
  ])('reviews and sends the exact amount for $text ($inputType)', async ({ text, inputType, units }) => {
    const { amount, onSend, recipient } = await setupAmountForm()
    if (inputType === 'typed') {
      for (const char of text) {
        await act(async () => setControlValue(amount, amount.value + char))
      }
    } else {
      await act(async () => setControlValue(amount, text, 'insertFromPaste'))
    }

    expect(amount.value).toBe(text)
    expect(amount.getAttribute('aria-invalid')).not.toBe('true')
    const review = buttonByLabel('send.reviewButton')
    expect(review.disabled).toBe(false)
    await act(async () => review.click())
    expect(container.textContent).toContain(`${text} GRAM`)
    expect(onSend).not.toHaveBeenCalled()
    await act(async () => buttonByLabel('send.confirm').click())
    expect(onSend).toHaveBeenCalledExactlyOnceWith(recipient, units, undefined, false)
  })

  it.each(['1,2,3', '1.2.3', '1,234.56', '1.234,56', '1 500', '1,', '1.'])(
    'leaves an invalid amount (%s) visible and prevents review',
    async (text) => {
      const { amount, onSend } = await setupAmountForm()
      await act(async () => setControlValue(amount, '1'))
      await act(async () => setControlValue(amount, text, 'insertFromPaste'))

      expect(amount.value).toBe(text)
      expect(amount.getAttribute('aria-invalid')).toBe('true')
      expect(container.textContent).toContain('send.invalidAmount')
      const review = buttonByLabel('send.reviewButton')
      expect(review.disabled).toBe(true)
      await act(async () => review.click())
      expect(container.textContent).not.toContain('send.confirm')
      expect(onSend).not.toHaveBeenCalled()
    }
  )

  it('keeps the selected jetton precision when using a comma', async () => {
    const master = `0:${'22'.repeat(32)}`
    vi.mocked(walletClient.getJettons).mockResolvedValue({
      status: 'ready',
      jettons: [{ master, decimals: 2, balance: '10000', symbol: 'TEST' }],
      nextOffset: null,
    })
    const { amount, onSend, recipient } = await setupAmountForm()
    const asset = container.querySelector<HTMLSelectElement>('select[aria-label="send.asset"]')
    if (!asset) throw new Error('Expected asset selector')
    await act(async () => {
      asset.value = master
      asset.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(asset.value).toBe(master)

    await act(async () => setControlValue(amount, '1,234', 'insertFromPaste'))
    expect(amount.value).toBe('1,234')
    expect(buttonByLabel('send.reviewButton').disabled).toBe(true)
    await act(async () => setControlValue(amount, '1,23', 'insertFromPaste'))
    const review = buttonByLabel('send.reviewButton')
    expect(review.disabled).toBe(false)
    await act(async () => review.click())
    expect(container.textContent).toContain('1,23 TEST')
    await act(async () => buttonByLabel('send.confirm').click())
    expect(onSend).toHaveBeenCalledExactlyOnceWith(recipient, '123', undefined, false, { master, decimals: 2 })
  })

  it('requires explicit confirmation and blocks another confirmation while sending', async () => {
    let complete!: () => void
    const onSend = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          complete = resolve
        })
    )
    const render = (isSending: boolean) =>
      root.render(<SendForm onSend={onSend} isSending={isSending} error={null} balance="5000000000" />)
    await act(async () => render(false))
    const recipient = container.querySelector<HTMLInputElement>('#send-to')
    const amount = container.querySelector<HTMLInputElement>('#send-amount')
    if (!recipient || !amount) throw new Error('Expected send controls')
    await act(async () => {
      setControlValue(recipient, `0:${'11'.repeat(32)}`)
      setControlValue(amount, '1')
    })
    const review = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent?.trim() === 'send.reviewButton'
    )
    if (!review) throw new Error('Expected review action')
    await act(async () => review.click())
    expect(onSend).not.toHaveBeenCalled()
    const confirm = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent?.trim() === 'send.confirm'
    )
    if (!confirm) throw new Error('Expected confirmation action')
    await act(async () => confirm.click())
    expect(onSend).toHaveBeenCalledOnce()
    await act(async () => render(true))
    expect(confirm.disabled).toBe(true)
    await act(async () => confirm.click())
    expect(onSend).toHaveBeenCalledOnce()
    await act(async () => complete())
  })
})
