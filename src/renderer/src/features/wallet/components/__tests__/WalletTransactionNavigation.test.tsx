// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WalletTransaction } from '@shared/types'

const walletMock = vi.hoisted(() => ({
  state: {} as Record<string, unknown>,
  getJettons: vi.fn(),
  nftDns: vi.fn(),
  changeNftDns: vi.fn(),
  getSwapAssets: vi.fn(),
  getNfts: vi.fn(),
  getWonDnsAuctions: vi.fn(),
  getAssetThumbnail: vi.fn(),
  cancelCreation: vi.fn().mockResolvedValue(undefined),
  takeCreatedWalletBackup: vi.fn(),
}))

const walletMenu = vi.hoisted(() => ({
  show: vi.fn(),
  hide: vi.fn(),
  onAction: undefined as ((action: string) => void) | undefined,
}))

vi.mock('@/hooks/useOverlay', () => ({
  useOverlay: (_id: string, handler?: (action: string) => void) => {
    walletMenu.onAction = handler
    return { show: walletMenu.show, hide: walletMenu.hide }
  },
}))

vi.mock('zustand/react/shallow', () => ({
  useShallow: <T,>(selector: T) => selector,
}))

vi.mock('@/features/wallet/store', () => ({
  takeCreatedWalletBackup: walletMock.takeCreatedWalletBackup,
  useWalletStore: Object.assign((selector: (state: Record<string, unknown>) => unknown) => selector(walletMock.state), {
    getState: () => walletMock.state,
  }),
}))

vi.mock('@/features/wallet/client', () => ({
  walletClient: {
    resolveRecipient: vi.fn(),
    cancelCreation: walletMock.cancelCreation,
    setSensitiveDisplay: vi.fn(),
    getJettons: walletMock.getJettons,
    nftDns: walletMock.nftDns,
    changeNftDns: walletMock.changeNftDns,
    getSwapAssets: walletMock.getSwapAssets,
    getNfts: walletMock.getNfts,
    getWonDnsAuctions: walletMock.getWonDnsAuctions,
    getAssetThumbnail: walletMock.getAssetThumbnail,
  },
}))

vi.mock('@/features/browser/navigation', () => ({
  useNavigateActiveBrowserTab: () => vi.fn(),
  useOpenOrSwitchBrowserTab: () => vi.fn(),
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key,
    i18n: { language: 'en' },
  }),
}))

vi.mock('lottie-react', () => ({ default: () => null }))

vi.mock('electron-log/renderer', () => ({
  default: {
    scope: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
  },
}))

const transaction: WalletTransaction = {
  id: 'tx-navigation',
  type: 'send',
  amount: '2500000000',
  address: `0:${'11'.repeat(32)}`,
  timestamp: 1_750_000_000_000,
  status: 'confirmed',
  hash: 'navigation-hash',
}

function storeState(): Record<string, unknown> {
  return {
    accounts: { activeId: null, profiles: [] },
    assetCache: { revision: 0, pages: new Map() },
    isCreated: true,
    address: `0:${'22'.repeat(32)}`,
    balance: '5000000000',
    transactions: [transaction],
    isLoading: false,
    isSending: false,
    error: null,
    decryptFailed: false,
    weakEncryption: false,
    isLocked: false,
    sessionRevision: 1,
    needsPasswordSetup: false,
    passwordProtected: false,
    backupVerified: true,
    init: vi.fn(),
    create: vi.fn(),
    importWallet: vi.fn(),
    discoverAccounts: vi.fn(),
    send: vi.fn(),
    loadHistory: vi.fn(),
    refreshBalance: vi.fn(),
    unlock: vi.fn(),
    setupPassword: vi.fn(),
    markBackupVerified: vi.fn(),
    createBackupChallenge: vi.fn(),
    exportMnemonic: vi.fn(),
    lock: vi.fn(),
  }
}

describe('wallet transaction navigation', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    walletMock.state = storeState()
    walletMock.getJettons.mockReset().mockResolvedValue({ status: 'disabled' })
    walletMock.nftDns.mockReset()
    walletMock.changeNftDns.mockReset()
    walletMock.getSwapAssets.mockReset().mockResolvedValue([])
    walletMock.getNfts.mockReset().mockResolvedValue({ status: 'disabled' })
    walletMock.getWonDnsAuctions.mockReset()
    walletMock.getAssetThumbnail.mockReset()
    walletMock.cancelCreation.mockClear()
    walletMock.takeCreatedWalletBackup.mockReset()
    walletMenu.show.mockClear()
    walletMenu.hide.mockClear()
    walletMenu.onAction = undefined
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it.each(['page', 'sidebar'])(
    'shows Receive in the %s card slot and keeps the actions and history',
    async (surface) => {
      const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined)
      if (surface === 'page') {
        const { WalletPage } = await import('../WalletPage')
        await act(async () => root.render(<WalletPage />))
      } else {
        const { WalletSidebar } = await import('../WalletSidebar')
        await act(async () => root.render(<WalletSidebar onClose={vi.fn()} />))
      }

      expect(walletMock.state.init).toHaveBeenCalledOnce()
      expect(walletMock.state.loadHistory).toHaveBeenCalledOnce()
      const refresh = container.querySelector<HTMLButtonElement>('button[aria-label="page.refresh"]')
      await act(async () => refresh?.click())
      expect(walletMock.state.refreshBalance).toHaveBeenCalledOnce()
      expect(walletMock.state.loadHistory).toHaveBeenCalledTimes(2)

      const address = container.querySelector<HTMLButtonElement>('button[aria-label="receive.copyAria"]')
      const qr = container.querySelector<HTMLButtonElement>('button[aria-label="tabs.receive"]')
      if (!address || !qr) throw new Error('Expected balance card actions')
      const historyRow = Array.from(container.querySelectorAll('button')).find((button) =>
        button.textContent?.includes('history.types.send')
      )
      const send = Array.from(container.querySelectorAll('button')).find((button) => button.textContent === 'tabs.send')
      const receive = Array.from(container.querySelectorAll('button')).find(
        (button) => button.textContent === 'tabs.receive'
      )
      if (!historyRow || !send || !receive) throw new Error('Expected wallet actions and history')
      expect(container.textContent).toContain('5 GRAM')

      await act(async () => address.click())
      expect(writeText).toHaveBeenCalledWith(walletMock.state.address)
      expect(address.textContent).toContain('receive.copied')

      await act(async () => qr.click())
      expect(container.querySelector('[role="dialog"]')).toBeNull()
      expect(container.textContent).toContain('receive.addressLabel')
      const qrCanvas = container.querySelector('canvas[width="200"][height="200"]')
      if (!qrCanvas) throw new Error('Expected a receive QR canvas')
      expect(qrCanvas.compareDocumentPosition(send) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(historyRow.isConnected).toBe(true)
      expect(qr.isConnected).toBe(false)
      expect(send.isConnected).toBe(true)
      expect(receive.isConnected).toBe(true)
      expect(receive.getAttribute('aria-expanded')).toBe('true')

      const receiveAddress = container.querySelector<HTMLElement>(
        'button[aria-label="receive.copyAria"] span[dir="ltr"]'
      )
      if (!receiveAddress) throw new Error('Expected the address text inside the receive copy button')
      await act(async () => receiveAddress.click())
      expect(writeText).toHaveBeenNthCalledWith(2, walletMock.state.address)
      expect(container.querySelector('[aria-live="polite"]')?.textContent).toBe('receive.copied')

      await act(async () => receive.click())
      expect(container.querySelector('canvas[width="200"][height="200"]')).toBeNull()
      expect(container.querySelector('button[aria-label="tabs.receive"]')).not.toBeNull()
      expect(historyRow.isConnected).toBe(true)
      expect(receive.getAttribute('aria-expanded')).toBe('false')
    }
  )

  it('keeps the send draft with either confirmation Back action without changing the surrounding navigation', async () => {
    const { WalletSidebar } = await import('../WalletSidebar')
    const onClose = vi.fn()
    walletMock.getJettons.mockResolvedValue({ status: 'ready', jettons: [], nextOffset: null })
    const render = () => root.render(<WalletSidebar onClose={onClose} />)
    await act(async () => render())
    const caption = (label: string) =>
      Array.from(container.querySelectorAll('button')).find((button) => button.textContent === label)!
    const named = (label: string) => container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!
    const input = (id: string) => container.querySelector<HTMLInputElement | HTMLTextAreaElement>(`#${id}`)!
    const set = (field: HTMLInputElement | HTMLTextAreaElement, value: string) => {
      const prototype =
        field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
      Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(field, value)
      field.dispatchEvent(new Event('input', { bubbles: true }))
    }

    await act(async () => caption('tabs.send').click())
    const destination = `0:${'88'.repeat(32)}`
    await act(async () => {
      set(input('send-to'), destination)
      set(input('send-amount'), '0.02')
      set(input('send-comment'), 'Draft memo')
    })
    await act(async () => caption('send.reviewButton').click())
    expect(caption('send.confirm')).toBeTruthy()
    walletMock.state.isSending = true
    await act(async () => render())
    await act(async () => named('send.back').click())
    expect(caption('send.sending')).toBeTruthy()
    walletMock.state.isSending = false
    await act(async () => render())

    for (const back of [() => named('send.back'), () => caption('send.back')]) {
      await act(async () => back().click())
      expect(input('send-to').value).toBe(destination)
      expect(input('send-amount').value).toBe('0.02')
      expect(input('send-comment').value).toBe('Draft memo')
      await act(async () => caption('send.reviewButton').click())
      expect(caption('send.confirm')).toBeTruthy()
    }

    await act(async () => named('common:buttons.close').click())
    expect(onClose).toHaveBeenCalledOnce()
    await act(async () => named('send.back').click())
    await act(async () => named('send.back').click())
    expect(input('send-to')).toBeNull()
    expect(caption('tabs.send')).toBeTruthy()
    expect(walletMock.state.send).not.toHaveBeenCalled()
  })

  it('keeps the Swap settings and picker actions in the same sidebar navigation as Send', async () => {
    const { WalletSidebar } = await import('../WalletSidebar')
    const onClose = vi.fn()
    walletMock.getJettons.mockResolvedValue({ status: 'ready', jettons: [], nextOffset: null })
    await act(async () => root.render(<WalletSidebar onClose={onClose} />))
    const caption = (label: string) =>
      Array.from(container.querySelectorAll('button')).find((button) => button.textContent === label)!
    const named = (label: string) => container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!
    const back = () => named('send.back')
    const row = () => back().parentElement!.parentElement!

    await act(async () => caption('tabs.send').click())
    const sendLayout = row().className
    expect(row().textContent).toBe('tabs.send')
    await act(async () => back().click())
    await act(async () => caption('tabs.swap').click())
    const settings = named('swap.settings')
    const close = named('common:buttons.close')
    expect(row().className).toBe(sendLayout)
    expect(row().textContent).toBe('tabs.swap')
    expect(settings.parentElement).toBe(close.parentElement)
    expect(settings.getAttribute('aria-expanded')).toBe('false')

    await act(async () => settings.click())
    expect(row().textContent).toBe('swap.settings')
    expect(settings.getAttribute('aria-expanded')).toBe('true')
    await act(async () => back().click())
    expect(row().textContent).toBe('tabs.swap')
    expect(settings.getAttribute('aria-expanded')).toBe('false')

    await act(async () => named('swap.payAsset: GRAM').click())
    expect(row().textContent).toBe('swap.payAsset')
    expect(row().querySelector('[aria-label="swap.settings"]')).toBeNull()
    expect(walletMock.getSwapAssets).toHaveBeenCalledOnce()
    await act(async () => back().click())
    expect(row().textContent).toBe('tabs.swap')
    await act(async () => named('swap.receiveAsset').click())
    expect(row().textContent).toBe('swap.receiveAsset')
    expect(row().querySelector('[aria-label="swap.settings"]')).toBeNull()
    await act(async () => back().click())
    await act(async () => close.click())
    expect(onClose).toHaveBeenCalledOnce()
    await act(async () => back().click())
    expect(container.textContent).toContain('page.openFull')
    expect(walletMock.state.send).not.toHaveBeenCalled()
  })

  it('ignores stale discovery results after editing a recovery phrase', async () => {
    const { WalletPage } = await import('../WalletPage')
    const candidate = { version: 'v4R2', address: 'fixture-address', balance: null }
    let resolveFirst!: (accounts: (typeof candidate)[]) => void
    const pending = new Promise<(typeof candidate)[]>((resolve) => {
      resolveFirst = resolve
    })
    const discoverAccounts = vi
      .fn()
      .mockReturnValueOnce(pending)
      .mockResolvedValueOnce([{ ...candidate, version: 'v5R1' }])
    walletMock.state = { ...walletMock.state, decryptFailed: true, discoverAccounts }
    await act(async () => root.render(<WalletPage />))
    const phrase = container.querySelector('textarea')
    if (!phrase) throw new Error('Expected recovery input')
    const changePhrase = (word: string) => {
      const value = Array(24).fill(word).join(' ')
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(phrase, value)
      phrase.dispatchEvent(new Event('input', { bubbles: true }))
    }
    const find = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent === 'accounts.find'
    )
    if (!find) throw new Error('Expected account discovery')
    expect(find.disabled).toBe(true)
    await act(async () => changePhrase('first-fixture'))
    await act(async () => find.click())
    expect(find.disabled).toBe(true)
    await act(async () => changePhrase('second-fixture'))
    await act(async () => find.click())
    expect(container.textContent).toContain('v5R1')
    await act(async () => resolveFirst([candidate]))
    expect(container.textContent).not.toContain('v4R2')
    expect(container.textContent).toContain('v5R1')
    expect(walletMock.state.importWallet).not.toHaveBeenCalled()
  })

  it('drills into transaction details inside the sidebar and returns to its overview', async () => {
    const { WalletSidebar } = await import('../WalletSidebar')
    await act(async () => root.render(<WalletSidebar onClose={vi.fn()} />))
    expect(container.querySelector('summary')?.textContent).toBe('reserveKeys.prepare')

    const transactionRow = Array.from(container.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('history.types.send')
    )
    await act(async () => transactionRow?.click())

    expect(container.querySelector('section[aria-label="history.types.send"]')).not.toBeNull()
    expect(container.textContent).not.toContain('page.openFull')
    expect(document.querySelector('[role="dialog"]')).toBeNull()

    const back = container.querySelector<HTMLButtonElement>('button[aria-label="send.back"]')
    await act(async () => back?.click())

    expect(container.textContent).toContain('page.openFull')
    expect(container.querySelector('summary')?.textContent).toBe('reserveKeys.prepare')
    expect(container.querySelector('section[aria-label="history.types.send"]')).toBeNull()
  })

  it('drills into transaction details inside the full wallet page and returns to its overview', async () => {
    const { WalletPage } = await import('../WalletPage')
    await act(async () => root.render(<WalletPage />))

    const transactionRow = Array.from(container.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('history.types.send')
    )
    await act(async () => transactionRow?.click())

    expect(container.querySelector('section[aria-label="history.types.send"]')).not.toBeNull()
    expect(document.querySelector('[role="dialog"]')).toBeNull()

    const back = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent?.trim() === 'send.back'
    )
    await act(async () => back?.click())

    expect(container.textContent).toContain('tabs.transactions')
    expect(container.querySelector('section[aria-label="history.types.send"]')).toBeNull()
  })

  it('shows a received jetton amount in both the transaction list and details', async () => {
    const { WalletPage } = await import('../WalletPage')
    walletMock.state.transactions = [
      {
        ...transaction,
        type: 'receive',
        amount: '1',
        jetton: {
          master: `0:${'33'.repeat(32)}`,
          sender: `0:${'44'.repeat(32)}`,
          amount: '1000000',
          symbol: 'TESTJET',
          decimals: 6,
        },
      } satisfies WalletTransaction,
    ]
    await act(async () => root.render(<WalletPage />))
    const row = Array.from(container.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('+1 TESTJET')
    )
    expect(row).toBeDefined()
    await act(async () => row?.click())
    const detail = container.querySelector('section[aria-label="history.types.receive"]')
    expect(detail?.textContent).toContain('+1TESTJET')
  })

  it('preloads jettons, reuses the first page and keeps exact balances', async () => {
    const { WalletPage } = await import('../WalletPage')
    walletMock.getJettons
      .mockResolvedValueOnce({
        status: 'ready',
        jettons: [
          {
            master: `0:${'33'.repeat(32)}`,
            balance: '9007199254740993123456',
            decimals: 6,
            name: 'Test Jetton',
            symbol: 'TESTJET',
          },
        ],
        nextOffset: 50,
      })
      .mockResolvedValueOnce({ status: 'ready', jettons: [], nextOffset: null })
    await act(async () => root.render(<WalletPage />))
    expect(walletMock.getJettons).toHaveBeenCalledWith({ offset: 0, session: 1, background: true })

    const [transactionsTab, jettonsTab] = container.querySelectorAll<HTMLButtonElement>('button[role="tab"]')
    expect(transactionsTab.getAttribute('aria-selected')).toBe('true')
    await act(async () => jettonsTab.click())
    expect(jettonsTab.getAttribute('aria-selected')).toBe('true')
    expect(walletMock.getJettons).toHaveBeenCalledOnce()
    expect(container.textContent).toContain('9007199254740993.123456 TESTJET')

    const more = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent?.trim() === 'jettons.more'
    )
    expect(more).toBeDefined()
    await act(async () => more?.click())
    expect(walletMock.getJettons).toHaveBeenCalledWith({ offset: 50, session: 1, background: false })
    expect(container.querySelector('[title="Test Jetton"]')?.textContent).toBe('TESTJET')

    await act(async () => transactionsTab.click())
    expect(container.textContent).toContain('history.types.send')
  })

  it('shows warm balances during refresh and never blocks rows on token logos', async () => {
    const { WalletAssetList } = await import('../WalletAssetList')
    const page = (balance: string) => ({
      status: 'ready',
      nextOffset: null,
      jettons: [{ master: 'A', symbol: 'TEST', balance, decimals: 0, thumbnailKey: 'A-logo' }],
    })
    let finishRefresh!: (value: unknown) => void
    let finishLogo!: (value: string) => void
    walletMock.getJettons.mockResolvedValueOnce(page('25')).mockReturnValueOnce(
      new Promise((resolve) => {
        finishRefresh = resolve
      })
    )
    walletMock.getAssetThumbnail.mockReturnValue(
      new Promise<string>((resolve) => {
        finishLogo = resolve
      })
    )
    const list = <WalletAssetList kind="jettons" active refresh={0} />
    await act(async () => root.render(list))
    expect(container.textContent).toContain('25 TEST')
    expect(container.querySelector('img')).toBeNull()
    await act(async () => root.render(null))
    await act(async () => root.render(list))
    expect(walletMock.getJettons).toHaveBeenCalledTimes(2)
    expect(container.textContent).toContain('25 TEST')
    expect(container.textContent).not.toContain('jettons.loading')
    await act(async () => finishRefresh(page('30')))
    expect(container.textContent).toContain('30 TEST')
    await act(async () => finishLogo('data:image/png;base64,AQID'))
    expect(container.querySelector('img')?.getAttribute('src')).toEqual('data:image/png;base64,AQID')
  })

  it('ignores late asset responses and stops refreshing hidden pages', async () => {
    vi.useFakeTimers()
    try {
      const { WalletAssetList } = await import('../WalletAssetList')
      let finish!: (value: unknown) => void
      const page = (symbol: string) => ({
        status: 'ready',
        nextOffset: null,
        jettons: [{ master: 'A', symbol, balance: '1', decimals: 0 }],
      })
      walletMock.getJettons
        .mockReturnValueOnce(
          new Promise((resolve) => {
            finish = resolve
          })
        )
        .mockResolvedValueOnce(page('NEW'))
        .mockResolvedValue(page('UPDATED'))
      const render = (active: boolean) =>
        act(async () => root.render(<WalletAssetList active={active} kind="jettons" refresh={0} />))
      await render(true)
      walletMock.state.assetCache = { revision: 1, pages: new Map() }
      walletMock.state.sessionRevision = 2
      await render(true)
      await act(async () => finish(page('OLD')))
      expect(container.textContent).toContain('NEW')
      expect(container.textContent).not.toContain('OLD')
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000)
      })
      expect(container.textContent).toContain('UPDATED')
      await render(false)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000)
      })
      expect(walletMock.getJettons).toHaveBeenCalledTimes(3)
    } finally {
      vi.useRealTimers()
    }
  })

  it('shows the DNS name and bid or refund label in history', async () => {
    const { TransactionList } = await import('../TransactionList')
    const bid = { ...transaction, dnsAuctionDomain: 'alice.ton' }
    await act(async () =>
      root.render(<TransactionList compact transactions={[bid, { ...bid, id: 'refund', type: 'receive' }]} />)
    )
    const rows = container.querySelectorAll('button')
    expect(rows[0].querySelector('[title="history.auction"]')?.textContent).toBe('history.dnsBid')
    expect(rows[1].querySelector('[title="history.auctionRefund"]')?.textContent).toBe('history.dnsRefund')
    for (const row of rows) {
      expect(row.textContent).toContain('alice.ton')
      expect(row.querySelector('svg[viewBox="0 0 28 28"]')).toBeTruthy()
    }
  })

  it('shows an NFT receipt in Transactions and a thumbnail and collection in NFTs', async () => {
    const { WalletPage } = await import('../WalletPage')
    const nft = {
      address: `0:${'33'.repeat(32)}`,
      name: 'Example #7',
      collection: 'Example Collection',
    }
    walletMock.state.transactions = [
      {
        ...transaction,
        type: 'receive',
        amount: '1',
        nft: { ...nft, sender: transaction.address },
      } satisfies WalletTransaction,
    ]
    const domain = { address: 'owned', name: 'alice.ton', dnsKind: 'ton' }
    let resolveAuctions!: (value: unknown) => void
    let resolveThumbnail!: (value: string) => void
    walletMock.getWonDnsAuctions.mockReturnValue(
      new Promise((resolve) => {
        resolveAuctions = resolve
      })
    )
    walletMock.getAssetThumbnail.mockReturnValue(
      new Promise<string>((resolve) => {
        resolveThumbnail = resolve
      })
    )
    walletMock.getNfts.mockResolvedValue({
      status: 'ready',
      session: 1,
      nfts: [{ ...nft, thumbnailKey: 'image' }, domain],
      nextOffset: null,
    })
    await act(async () => root.render(<WalletPage />))
    expect(walletMock.getNfts).toHaveBeenCalledWith({ offset: 0, session: 1, background: true })
    expect(walletMock.getAssetThumbnail).not.toHaveBeenCalled()
    expect(walletMock.getWonDnsAuctions).not.toHaveBeenCalled()
    const receipt = Array.from(container.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('nfts.received')
    )
    expect(receipt?.textContent).toContain(nft.name)
    expect(receipt?.textContent).not.toContain('GRAM')

    const tabs = container.querySelectorAll<HTMLButtonElement>('button[role="tab"]')
    expect(tabs).toHaveLength(3)
    await act(async () => tabs[2].click())
    expect(walletMock.getNfts).toHaveBeenCalledOnce()
    const panel = container.querySelector('[role="tabpanel"]:not([hidden])')!
    const item = panel.querySelector('li')
    expect(walletMock.getWonDnsAuctions).toHaveBeenCalledWith(1)
    expect(walletMock.getAssetThumbnail).toHaveBeenCalledWith('image')
    expect(panel.querySelector('.ton-dns-artwork text')?.textContent).toBe('alice.ton')
    expect(item?.querySelector('img')).toBeNull()
    expect(item?.textContent).toContain(nft.name)
    expect(item?.textContent).toContain(nft.collection)
    await act(async () => resolveThumbnail('data:image/png;base64,AQID'))
    expect(item?.querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,AQID')
    await act(async () =>
      resolveAuctions({ status: 'ready', session: 1, nfts: [domain, { ...domain, address: 'won', name: 'other.ton' }] })
    )
    expect(panel.querySelectorAll('li')).toHaveLength(3)
    expect(panel.textContent).toContain('other.ton')
  })

  it('renders local artwork by label length only for TON DNS NFTs', async () => {
    const { AssetThumbnail } = await import('../AssetThumbnail')
    const names = ['abcd.ton', 'alice.ton', 'abcdefgh.ton', 'abcdefghijk.ton', 'a'.repeat(126) + '.ton']
    await act(async () =>
      root.render(
        <>
          {names.map((name) => (
            <AssetThumbnail key={name} nft={{ address: 'item', name, dnsKind: 'ton' }} />
          ))}
          <AssetThumbnail nft={{ address: 'other', name: 'alice.ton' }} />
        </>
      )
    )
    const cards = Array.from(container.querySelectorAll('.ton-dns-artwork'))
    expect(cards.map((card) => card.getAttribute('data-tier'))).toEqual(['super', 'rare', 'medium', 'normal', 'normal'])
    expect(cards[0].querySelector('text')?.textContent).toBe('abcd.ton')
    expect(cards[4].querySelector('text')?.textContent).toMatch(/^a+\.\.\.a+\.ton$/)
    expect(container.querySelector('img')).toBeNull()
  })

  it('allows transfer and DNS edits alongside the optional claim for a won domain', async () => {
    const { WalletNftDetail } = await import('../WalletNftDetail')
    const refresh = vi.fn()
    const nft = { address: 'item', dnsKind: 'ton' as const, name: 'alice.ton' }
    walletMock.nftDns.mockResolvedValue({
      name: 'alice.ton',
      kind: 'ton',
      claimable: true,
      editable: true,
      session: 1,
      revision: 'empty',
      records: [],
    })
    walletMock.changeNftDns.mockResolvedValueOnce('confirmed')
    await act(async () => root.render(<WalletNftDetail nft={nft} onBack={vi.fn()} onTransferred={refresh} />))
    expect(container.querySelector('.ton-dns-artwork text')?.textContent).toBe(nft.name)
    const transfer = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'nftDns.transfer')
    expect(transfer?.disabled).toBe(false)
    expect(container.querySelector<HTMLInputElement>('input[placeholder="nftDns.hints.wallet"]')?.readOnly).toBe(false)
    expect(container.textContent).not.toContain('nftDns.renew')
    const claim = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'nftDns.claim')
    await act(async () => claim!.click())
    expect(walletMock.changeNftDns).toHaveBeenCalledWith({
      address: 'item',
      session: 1,
      revision: 'empty',
      action: { op: 'claim', name: 'alice.ton' },
    })
    expect(refresh).toHaveBeenCalledOnce()
  })

  it('uses the verified domain for both the artwork and the owned NFT title', async () => {
    const { WalletNftDetail } = await import('../WalletNftDetail')
    const nft = { address: 'item', dnsKind: 'ton' as const, name: 'wrong.ton' }
    walletMock.nftDns.mockResolvedValue({ name: 'alice.ton', kind: 'ton', records: [], claimable: false })
    await act(async () => root.render(<WalletNftDetail nft={nft} onBack={vi.fn()} onTransferred={vi.fn()} />))
    expect(container.querySelector('h2')?.textContent).toBe('alice.ton')
    expect(container.querySelector('.ton-dns-artwork text')?.textContent).toBe('alice.ton')
  })

  it('keeps the compact NFT back control focused and guards both Back and Escape during a transfer', async () => {
    const { WalletNftDetail } = await import('../WalletNftDetail')
    const onBack = vi.fn()
    const onClose = vi.fn()
    const nft = { address: 'item', dnsKind: 'ton' as const, name: 'alice.ton' }
    walletMock.nftDns.mockResolvedValue({
      name: nft.name,
      kind: 'ton',
      editable: true,
      session: 1,
      revision: 'rev',
      records: [],
    })
    let finishTransfer!: (result: 'cancelled') => void
    walletMock.changeNftDns.mockReturnValue(
      new Promise<'cancelled'>((resolve) => {
        finishTransfer = resolve
      })
    )
    await act(async () =>
      root.render(<WalletNftDetail compact nft={nft} onBack={onBack} onClose={onClose} onTransferred={vi.fn()} />)
    )
    const detail = container.querySelector('section[aria-labelledby]')!
    const header = detail.querySelector('header')!
    const back = header.querySelector<HTMLButtonElement>('button[aria-label="send.back"]')!
    const button = (label: string) =>
      Array.from(detail.querySelectorAll('button')).find((item) => item.textContent === label)!
    const escape = () => detail.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(header.textContent).toBe('tabs.nfts')
    expect(container.querySelector('h2')?.textContent).toBe(nft.name)
    expect(document.activeElement).toBe(back)

    await act(async () => button('nftDns.transfer').click())
    expect(detail.getAttribute('aria-label')).toBe('nftDns.transfer')
    expect(document.activeElement).toBe(back)
    const recipient = detail.querySelector<HTMLInputElement>('#send-to')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(recipient, '0:' + '88'.repeat(32))
      recipient.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => button('send.reviewButton').click())
    expect(back.disabled).toBe(true)
    await act(async () => {
      back.click()
      escape()
    })
    expect(detail.querySelector('#send-to')).toBe(recipient)
    expect(onBack).not.toHaveBeenCalled()
    await act(async () => finishTransfer('cancelled'))
    expect(back.disabled).toBe(false)
    await act(async () => {
      escape()
    })
    expect(detail.querySelector('#send-to')).toBeNull()
    expect(onBack).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(back)
    await act(async () => {
      escape()
    })
    expect(onBack).toHaveBeenCalledOnce()
    await act(async () => header.querySelector<HTMLButtonElement>('button[aria-label="common:buttons.close"]')!.click())
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('shows verified subdomain artwork and warns when the parent points elsewhere', async () => {
    const { WalletNftDetail } = await import('../WalletNftDetail')
    const nft = { address: 'item', dnsKind: 'subdomain' as const, name: 'wrong.example.ton' }
    const name = 'alice.some_user.t.me'
    walletMock.nftDns.mockResolvedValue({ name, kind: 'subdomain', delegated: false, editable: true, records: [] })
    await act(async () => root.render(<WalletNftDetail nft={nft} onBack={vi.fn()} onTransferred={vi.fn()} />))
    expect(container.querySelector('h2')?.textContent).toBe(name)
    expect(container.querySelector('.ton-dns-artwork text')?.textContent).toBe(name)
    expect(container.textContent).toContain('nftDns.disconnected')
    expect(container.textContent).not.toContain('nftDns.renew')
    expect(container.textContent).not.toContain('nftDns.claim')
    expect(container.querySelector<HTMLInputElement>('input[placeholder="nftDns.hints.wallet"]')?.readOnly).toBe(false)
  })

  it.each(['ton', 'telegram', 'subdomain'] as const)(
    'manages %s records in the existing NFT view and preserves them on cancellation',
    async (kind) => {
      const { WalletNftDetail } = await import('../WalletNftDetail')
      const nft = {
        address: 'item',
        description: 'Name description',
        thumbnail: 'data:image/png;base64,AQID',
        dnsKind: kind,
        ownerAddress: 'owner',
        onSale: false,
      }
      const key = 'a'.repeat(64)
      walletMock.nftDns.mockResolvedValue({
        name: 'alice',
        kind,
        delegated: kind === 'subdomain' ? true : undefined,
        session: 1,
        revision: 'rev',
        editable: true,
        renewAt: kind === 'ton' ? 1900000000 : null,
        records: [
          { key, kind: 'wallet', value: 'before' },
          { key: 'b'.repeat(64), kind: 'resolver', value: 'resolver-address' },
          { key: 'c'.repeat(64), kind: 'text', value: 'custom-value' },
          { key: 'd'.repeat(64), kind: 'unknown', value: 'raw-value' },
        ],
      })
      walletMock.changeNftDns.mockResolvedValueOnce('cancelled')
      await act(async () =>
        root.render(
          <WalletNftDetail nft={nft} compact={kind === 'telegram'} onBack={vi.fn()} onTransferred={vi.fn()} />
        )
      )
      const button = (label: string) =>
        Array.from(container.querySelectorAll('button')).find((b) => b.textContent === label)
      const records = container.querySelector('section[aria-label="nftDns.title"]')!
      expect(records.querySelector('details')).toBeNull()
      const fields = Array.from(records.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input,textarea'))
      expect(fields.map((field) => field.value)).toEqual(
        expect.arrayContaining(['before', 'resolver-address', 'custom-value', 'raw-value'])
      )
      expect(fields.find((field) => field.value === 'raw-value')?.readOnly).toBe(true)
      const wallet = records.querySelector<HTMLInputElement>('input[placeholder="nftDns.hints.wallet"]')!
      const save = wallet.form!.querySelector<HTMLButtonElement>('button[type="submit"]')!
      expect(save.disabled).toBe(true)
      expect(button('common:buttons.edit')).toBeUndefined()
      const transfer = button('nftDns.transfer')!
      expect(transfer.previousElementSibling?.textContent).toContain(nft.description)
      const details = transfer.nextElementSibling!
      expect(details.textContent).toContain('nfts.saleStatus')
      if (kind === 'ton') {
        expect(details.nextElementSibling?.textContent).toContain('nftDns.renewBy')
        expect(details.nextElementSibling?.querySelector('button')?.textContent).toBe('nftDns.renew')
        expect(details.nextElementSibling?.nextElementSibling).toBe(records)
      } else {
        expect(button('nftDns.renew')).toBeUndefined()
        expect(details.nextElementSibling).toBe(records)
      }
      expect(records.textContent).not.toContain('alice')
      expect(records.querySelector('[aria-label="nftDns.refresh"]')).toBeNull()
      const change = async (field: HTMLInputElement, value: string) =>
        act(async () => {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value)
          field.dispatchEvent(new Event('input', { bubbles: true }))
        })
      await act(async () => transfer.click())
      expect(records.closest('[hidden]')).not.toBeNull()
      const recipient = container.querySelector<HTMLInputElement>('#send-to')!
      const review = button('send.reviewButton')!
      expect(review.disabled).toBe(true)
      expect(container.querySelector('#send-amount')).toBeNull()
      expect(container.querySelector('[title="alice"]')?.textContent).toBe('alice')
      expect(container.querySelector('img:not([hidden])')?.getAttribute('src')).toBe(nft.thumbnail)
      const target = '0:' + '88'.repeat(32)
      await change(recipient, target)
      await act(async () => review.click())
      expect(walletMock.changeNftDns).toHaveBeenLastCalledWith(
        expect.objectContaining({ action: { op: 'transfer', recipient: target } })
      )
      const memo = container.querySelector<HTMLTextAreaElement>('#send-comment')!
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(memo, 'hello')
        memo.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await act(async () => container.querySelector<HTMLButtonElement>('[role="switch"]')!.click())
      walletMock.changeNftDns.mockResolvedValueOnce('cancelled')
      await act(async () => review.click())
      expect(walletMock.changeNftDns).toHaveBeenLastCalledWith(
        expect.objectContaining({ action: { op: 'transfer', recipient: target, comment: 'hello', encrypted: true } })
      )
      expect(recipient.value).toBe(target)
      const back =
        container.querySelector<HTMLButtonElement>('header button[aria-label="send.back"]') ?? button('send.back')
      await act(async () => back!.click())
      expect(records.closest('[hidden]')).toBeNull()
      expect(container.querySelector('#send-to')).toBeNull()
      walletMock.changeNftDns.mockResolvedValueOnce('cancelled')
      await act(async () =>
        wallet.form!.querySelector<HTMLButtonElement>('button[aria-label="nftDns.remove"]')!.click()
      )
      expect(walletMock.changeNftDns).toHaveBeenCalledWith({
        address: 'item',
        action: { op: 'delete', key },
        revision: 'rev',
        session: 1,
      })
      expect(wallet.value).toBe('before')
      walletMock.changeNftDns.mockResolvedValueOnce('cancelled')
      await change(wallet, 'after')
      expect(save.disabled).toBe(false)
      await act(async () => save.click())
      expect(walletMock.changeNftDns).toHaveBeenLastCalledWith(
        expect.objectContaining({ action: { op: 'set', kind: 'wallet', key, value: 'after' } })
      )
      expect(wallet.value).toBe('after')
      const hosting = records.querySelector<HTMLInputElement>('input[type="checkbox"]')!
      const storage = records.querySelector<HTMLInputElement>('input[placeholder="nftDns.hints.storageBag"]')!
      await change(storage, 'cd'.repeat(32))
      expect(hosting.checked).toBe(false)
      await act(async () => hosting.click())
      const site = records.querySelector<HTMLInputElement>('input[placeholder="nftDns.hints.siteStorage"]')!
      await change(site, 'ab'.repeat(32))
      walletMock.changeNftDns.mockResolvedValueOnce('cancelled')
      await act(async () => site.form!.querySelector<HTMLButtonElement>('button[type="submit"]')!.click())
      expect(walletMock.changeNftDns).toHaveBeenLastCalledWith(
        expect.objectContaining({ action: { op: 'set', kind: 'siteStorage', value: 'ab'.repeat(32) } })
      )
      expect(storage.value).toBe('cd'.repeat(32))
      walletMock.changeNftDns.mockResolvedValueOnce('cancelled')
      await act(async () => storage.form!.querySelector<HTMLButtonElement>('button[type="submit"]')!.click())
      expect(walletMock.changeNftDns).toHaveBeenLastCalledWith(
        expect.objectContaining({ action: { op: 'set', kind: 'storageBag', value: 'cd'.repeat(32) } })
      )
      expect(hosting.checked).toBe(true)
      expect(site.value).toBe('ab'.repeat(32))
      expect(wallet.value).toBe('after')
      expect(walletMock.nftDns).toHaveBeenCalledTimes(1)
      walletMock.changeNftDns.mockResolvedValueOnce('confirmed')
      await act(async () => save.click())
      expect(walletMock.nftDns).toHaveBeenCalledTimes(2)
      expect(records.querySelector('[role="status"]')).toBeNull()
    }
  )

  it('returns to the sidebar overview when the selected transaction disappears', async () => {
    const { WalletSidebar } = await import('../WalletSidebar')
    const onClose = vi.fn()
    await act(async () => root.render(<WalletSidebar onClose={onClose} />))

    const transactionRow = Array.from(container.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('history.types.send')
    )
    await act(async () => transactionRow?.click())
    expect(container.querySelector('section[aria-label="history.types.send"]')).not.toBeNull()

    walletMock.state = { ...walletMock.state, transactions: [] }
    await act(async () => root.render(<WalletSidebar onClose={onClose} />))

    expect(container.textContent).toContain('page.openFull')
    expect(container.querySelector('section[aria-label="history.types.send"]')).toBeNull()
  })
  it('locks through the page action and replaces the overview with the unlock gate', async () => {
    const lock = vi.fn(async () => {
      walletMock.state = { ...walletMock.state, isLocked: true }
    })
    walletMock.state = { ...walletMock.state, passwordProtected: true, lock }
    const { WalletPage } = await import('../WalletPage')
    await act(async () => root.render(<WalletPage />))
    const lockButton = container.querySelector<HTMLButtonElement>('button[aria-label="Lock wallet"]')
    if (!lockButton) throw new Error('Expected wallet lock action')
    await act(async () => lockButton.click())
    expect(lock).toHaveBeenCalledOnce()
    await act(async () => root.render(<WalletPage />))
    expect(container.querySelector('input[type="password"]')).not.toBeNull()
    expect(container.querySelector('button[aria-label="Lock wallet"]')).toBeNull()
    expect(container.textContent).not.toContain('tabs.transactions')
  })

  it('places the name-only wallet switcher in the overview titles and leaves it out of unlock', async () => {
    const selectAccount = vi.fn().mockResolvedValue(undefined)
    const accounts = {
      activeId: 'first',
      profiles: [
        { id: 'first', name: 'Everyday', address: 'UQ-visible-only-on-receive' },
        { id: 'second', name: 'Savings', address: 'UQ-other-address' },
      ],
    }
    walletMock.state = { ...walletMock.state, accounts, selectAccount }
    const { WalletPage } = await import('../WalletPage')
    const { WalletSidebar } = await import('../WalletSidebar')
    await act(async () => root.render(<WalletPage />))
    const pageTrigger = container.querySelector<HTMLButtonElement>('h1 button[aria-haspopup="menu"]')
    expect(pageTrigger?.textContent?.trim()).toBe('Everyday')
    await act(async () => {
      pageTrigger?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    })
    expect(pageTrigger?.getAttribute('aria-expanded')).toBe('true')
    expect(walletMenu.show).toHaveBeenCalledWith(expect.any(Object), {
      type: 'menu',
      surface: expect.objectContaining({ background: expect.any(String), foreground: expect.any(String) }),
      items: [
        { id: 'wallet:first', label: 'Everyday', icon: '✓', disabled: true },
        { id: 'wallet:second', label: 'Savings' },
      ],
    })
    await act(async () => walletMenu.onAction?.('dismiss'))
    expect(pageTrigger?.getAttribute('aria-expanded')).toBe('false')
    expect(selectAccount).not.toHaveBeenCalled()

    const onClose = vi.fn()
    await act(async () => root.render(<WalletSidebar onClose={onClose} />))
    const sidebarTrigger = container.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')
    expect(sidebarTrigger?.textContent?.trim()).toBe('Everyday')
    await act(async () => sidebarTrigger?.click())
    expect(walletMenu.show).toHaveBeenCalledTimes(2)
    await act(async () => walletMenu.onAction?.('wallet:second'))
    expect(selectAccount).toHaveBeenCalledWith('second')
    expect(sidebarTrigger?.getAttribute('aria-expanded')).toBe('false')

    walletMock.state = { ...walletMock.state, accounts: { ...accounts, activeId: 'second' }, isLocked: true }
    await act(async () => root.render(<WalletSidebar onClose={onClose} />))
    expect(container.textContent).toContain('Savings')
    expect(container.querySelector('button[aria-haspopup="menu"]')).toBeNull()
    await act(async () => root.render(<WalletPage />))
    expect(container.textContent).toContain('Savings')
    expect(container.querySelector('button[aria-haspopup="menu"]')).toBeNull()
  })

  it('shows empty transaction history directly in the panel', async () => {
    walletMock.state = { ...walletMock.state, transactions: [] }
    const { WalletSidebar } = await import('../WalletSidebar')
    await act(async () => root.render(<WalletSidebar onClose={vi.fn()} />))

    const panel = container.querySelector('[role="tabpanel"]:not([hidden])')
    expect(panel?.textContent).toContain('history.empty')
    expect(panel?.querySelector('section')).toBeNull()
  })

  it('shows the backup after creating a wallet in Settings without requesting the password again', async () => {
    const mnemonic = Array.from({ length: 24 }, (_, index) => `created-word-${index}`)
    walletMock.state = { ...walletMock.state, backupVerified: true, passwordProtected: true }
    walletMock.takeCreatedWalletBackup.mockReturnValueOnce({
      creationId: 'fixture-creation',
      mnemonic,
      password: 'fixture-wallet-password',
      sessionRevision: 1,
    })
    const { WalletPage } = await import('../WalletPage')
    await act(async () => root.render(<WalletPage />))
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))

    expect(container.querySelector('input[type="password"]')).toBeNull()
    expect(walletMock.state.exportMnemonic).not.toHaveBeenCalled()
    expect(container.textContent).not.toContain(mnemonic[0])
    const reveal = Array.from(container.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('export.showButton')
    )
    await act(async () => reveal?.click())
    expect(container.textContent).toContain(mnemonic[0])
    const shownWord = mnemonic[0]
    const cancel = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent?.trim() === 'common:buttons.cancel'
    )
    expect(cancel).toBeDefined()
    await act(async () => cancel?.click())
    expect(walletMock.cancelCreation).toHaveBeenCalledWith('fixture-creation')
    expect(container.textContent).not.toContain(shownWord)
    expect(container.textContent).toContain('tabs.transactions')
  })

  it('removes displayed recovery words when the full wallet advances to its backup challenge', async () => {
    const words = Array.from({ length: 24 }, (_, index) => `recovery-secret-${index}`)
    const createBackupChallenge = vi.fn(async () => ({ challengeId: 'test-challenge', indexes: [0, 4, 9] }))
    walletMock.state = {
      ...walletMock.state,
      backupVerified: false,
      exportMnemonic: vi.fn(async () => words),
      createBackupChallenge,
    }
    const { WalletPage } = await import('../WalletPage')
    await act(async () => root.render(<WalletPage />))
    const form = container.querySelector('form')
    if (!form) throw new Error('Expected wallet backup gate')
    await act(async () => form.requestSubmit())
    const reveal = Array.from(container.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('export.showButton')
    )
    if (!reveal) throw new Error('Expected recovery phrase reveal action')
    await act(async () => reveal.click())
    expect(container.textContent).toContain(words[0])
    const acknowledgement = container.querySelector<HTMLInputElement>('input[type="checkbox"]')
    const proceed = Array.from(container.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('I saved it')
    )
    if (!acknowledgement || !proceed) throw new Error('Expected recovery phrase acknowledgement')
    expect(proceed.disabled).toBe(true)
    expect(createBackupChallenge).not.toHaveBeenCalled()
    await act(async () => acknowledgement.click())
    await act(async () => proceed.click())
    expect(createBackupChallenge).toHaveBeenCalledWith(undefined)
    expect(container.querySelectorAll('input')).toHaveLength(3)
    for (const word of words) expect(container.textContent).not.toContain(word)
  })
})
