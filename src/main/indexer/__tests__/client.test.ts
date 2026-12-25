import { describe, expect, it, vi } from 'vitest'
import { TonIndexerClient, TonIndexerDisabledError } from '../client'
import { enrichReceivedAssets, enrichReceivedJettons } from '../../wallet/indexer-client'
import type { WalletTransaction } from '../../../shared/types'

const jettonOwner = `0:${'11'.repeat(32)}`
const jettonMaster = `0:${'22'.repeat(32)}`

const transaction = {
  hash: Buffer.alloc(32, 7).toString('base64'),
  lt: '42',
  now: 1,
  total_fees: '2',
  block_ref: { seqno: 10, shard: '8000000000000000', workchain: 0 },
  description: { aborted: false },
  in_msg: null,
  out_msgs: [],
}

describe('TonIndexerClient', () => {
  it('promotes a queued wallet page during the anonymous interval without bypassing it', async () => {
    vi.useFakeTimers()
    try {
      const start = Date.now()
      const calls: [string, number][] = []
      const fetch = async (input: string | URL) => {
        calls.push([new URL(input).pathname, Date.now() - start])
        return Response.json({ transactions: [], nft_items: [], jetton_wallets: [] })
      }
      const client = new TonIndexerClient(() => ({ enabled: true, endpoint: 'https://indexer.example' }), { fetch })
      const page = { priority: -1, isCurrent: () => true }
      await client.getTransactions({ account: jettonOwner, limit: 10 })
      const history = client.getTransactions({ account: jettonOwner, limit: 10 })
      const tokens = client.getJettonWallets(jettonOwner, 0, 50, undefined, { ...page })
      const nfts = client.getNftItems({ ownerAddress: jettonOwner, limit: 50 }, page)
      await vi.advanceTimersByTimeAsync(500)
      page.priority = 1
      await vi.advanceTimersByTimeAsync(2800)
      await Promise.all([history, tokens, nfts])
      expect(calls).toEqual([
        ['/transactions', 0],
        ['/nft/items', 1100],
        ['/transactions', 2200],
        ['/jetton/wallets', 3300],
      ])
    } finally {
      vi.useRealTimers()
    }
  })

  it('bounds keyed reads and shares the retry cooldown between slots', async () => {
    vi.useFakeTimers()
    try {
      let count = 0
      const fetch = vi.fn(async () => {
        const sequence = ++count
        await new Promise((resolve) => setTimeout(resolve, sequence === 1 ? 10 : 20))
        return sequence === 1
          ? new Response(null, { status: 429, headers: { 'retry-after': '1' } })
          : Response.json({ transactions: [] })
      })
      const client = new TonIndexerClient(
        () => ({ enabled: true, endpoint: 'https://indexer.example', apiKey: 'test' }),
        { fetch }
      )
      const reads = Array.from({ length: 3 }, () => client.getTransactions({ account: jettonOwner, limit: 10 }))
      await vi.advanceTimersByTimeAsync(1000)
      expect(fetch).toHaveBeenCalledTimes(2)
      await vi.advanceTimersByTimeAsync(50)
      await Promise.all(reads)
      expect(fetch).toHaveBeenCalledTimes(4)
    } finally {
      vi.useRealTimers()
    }
  })

  it('drops a queued prefetch after the wallet session changes', async () => {
    let current = true
    const fetch = vi.fn(async () => Response.json({ transactions: [] }))
    const client = new TonIndexerClient(() => ({ enabled: true, endpoint: 'https://indexer.example' }), {
      fetch,
      sleep: async () => {
        current = false
      },
    })
    await client.getTransactions({ account: jettonOwner, limit: 10 })
    await expect(
      client.getNftItems({ ownerAddress: jettonOwner, limit: 50 }, { priority: -1, isCurrent: () => current })
    ).rejects.toThrow('superseded')
    expect(fetch).toHaveBeenCalledOnce()
  })

  it('does not make clearnet requests while the fallback is disabled', async () => {
    const fetchFn = vi.fn()
    const client = new TonIndexerClient(() => ({ enabled: false, endpoint: 'https://toncenter.com/api/v3' }), {
      fetch: fetchFn,
    })

    await expect(client.getTransactions({ account: 'EQAccount', limit: 10 })).rejects.toBeInstanceOf(
      TonIndexerDisabledError
    )
    await expect(client.getJettonWallets(jettonOwner, 0, 50)).rejects.toBeInstanceOf(TonIndexerDisabledError)
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('uses the configured endpoint, key and LT cursor', async () => {
    const fetchFn = vi.fn(async (_input: string | URL, _init?: RequestInit) =>
      Response.json({ transactions: [transaction] })
    )
    const client = new TonIndexerClient(
      () => ({ enabled: true, endpoint: 'https://indexer.example/api/v3/', apiKey: 'secret' }),
      { fetch: fetchFn }
    )

    const result = await client.getTransactions({ account: 'EQAccount', limit: 100, beforeLt: '42' })

    const [input, init] = fetchFn.mock.calls[0]
    const url = input as URL
    expect(url.origin + url.pathname).toBe('https://indexer.example/api/v3/transactions')
    expect(url.searchParams.get('account')).toBe('EQAccount')
    expect(url.searchParams.get('end_lt')).toBe('41')
    expect(init?.headers).toMatchObject({ 'X-Api-Key': 'secret' })
    expect(result).toHaveLength(1)
  })

  it('lists nonzero jetton balances for the owner and preserves raw precision', async () => {
    const fetchFn = vi.fn(async (_url: URL | string) =>
      Response.json({
        jetton_wallets: [
          { owner: jettonOwner, jetton: jettonMaster, balance: '9007199254740993123456' },
          { owner: jettonMaster, jetton: jettonOwner, balance: '100' },
        ],
        metadata: {
          [jettonMaster]: {
            token_info: [{ type: 'jetton_masters', valid: true, symbol: 'TESTJET', extra: { decimals: '6' } }],
          },
        },
      })
    )
    const client = new TonIndexerClient(() => ({ enabled: true, endpoint: 'https://indexer.example/api/v3' }), {
      fetch: fetchFn,
    })

    await expect(client.getJettonWallets(jettonOwner, 50, 2)).resolves.toEqual({
      jettons: [{ master: jettonMaster, balance: '9007199254740993123456', symbol: 'TESTJET', decimals: 6 }],
      nextOffset: 52,
    })
    const url = fetchFn.mock.calls[0][0] as URL
    expect(url.pathname).toBe('/api/v3/jetton/wallets')
    expect(Object.fromEntries(url.searchParams)).toEqual({
      owner_address: jettonOwner,
      exclude_zero_balance: 'true',
      offset: '50',
      limit: '2',
    })
  })

  it('enriches the matching jetton notification without duplicating or changing the native fee', async () => {
    const sender = `0:${'33'.repeat(32)}`
    const receiverJettonWallet = `0:${'44'.repeat(32)}`
    const hex = Buffer.from(transaction.hash, 'base64').toString('hex')
    const notice: WalletTransaction = {
      id: hex,
      hash: hex,
      address: receiverJettonWallet,
      type: 'receive',
      amount: '1',
      fee: '2901',
      status: 'confirmed',
      timestamp: 1000,
    }
    const otherReceipt = { ...notice, address: sender, id: 'other' }
    const details = {
      asset: jettonMaster,
      sender,
      receiver: jettonOwner,
      receiver_jetton_wallet: receiverJettonWallet,
      amount: '1000000',
    }
    const client = new TonIndexerClient(() => ({ enabled: true, endpoint: 'https://indexer.example/api/v3' }), {
      fetch: vi.fn(async () =>
        Response.json({
          actions: [
            {
              type: 'jetton_transfer',
              success: false,
              details: { ...details, amount: '9000000' },
              transactions: [transaction.hash],
            },
            { type: 'jetton_transfer', success: true, details, transactions: [transaction.hash] },
          ],
          metadata: {
            [jettonMaster]: { token_info: [{ type: 'jetton_masters', symbol: 'TESTJET', extra: { decimals: '6' } }] },
          },
        })
      ),
    })

    const result = await enrichReceivedJettons(client, jettonOwner, [notice, otherReceipt])
    expect(result).toHaveLength(2)
    expect(result[0]).toMatchObject({
      id: hex,
      fee: '2901',
      jetton: { master: jettonMaster, amount: '1000000', symbol: 'TESTJET', decimals: 6 },
    })
    expect(result[1]).toEqual(otherReceipt)
  })

  it('lists the active owner’s NFTs with collection metadata and without a collection filter', async () => {
    const item = `0:${'33'.repeat(32)}`
    const fetchFn = vi.fn(async (_url: URL | string) =>
      Response.json({
        nft_items: [
          { address: item, owner_address: jettonOwner, collection_address: jettonMaster },
          { address: jettonOwner, owner_address: jettonMaster },
        ],
        metadata: {
          [item]: {
            token_info: [
              {
                type: 'nft_items',
                name: 'Collectible #1',
                extra: { _image_small: 'https://proxy.toncenter.com/example' },
              },
            ],
          },
          [jettonMaster]: { token_info: [{ type: 'nft_collections', name: 'Collectibles' }] },
        },
      })
    )
    const client = new TonIndexerClient(() => ({ enabled: true, endpoint: 'https://indexer.example/api/v3' }), {
      fetch: fetchFn,
    })

    await expect(client.getNftItems({ ownerAddress: jettonOwner, offset: 50, limit: 2 })).resolves.toMatchObject({
      nfts: [
        {
          address: item,
          name: 'Collectible #1',
          collection: 'Collectibles',
          thumbnailUrl: 'https://proxy.toncenter.com/example',
        },
      ],
      nextOffset: 52,
    })
    const url = fetchFn.mock.calls[0][0] as URL
    expect(url.pathname).toBe('/api/v3/nft/items')
    expect(Object.fromEntries(url.searchParams)).toEqual({ owner_address: jettonOwner, offset: '50', limit: '2' })
  })

  it('reads domain metadata only for TON DNS collectibles', async () => {
    const collection = 'EQC3dNlesgVD8YbAazcauIrXBPfiVhMMr5YYk2in0Mtsz0Bz'
    const owned = { owner_address: jettonOwner, collection_address: collection }
    const fetch = async () =>
      Response.json({
        nft_items: [
          { ...owned, address: `0:${'33'.repeat(32)}`, content: { domain: 'alice.ton' } },
          { ...owned, address: jettonMaster },
          { owner_address: jettonOwner, address: `0:${'44'.repeat(32)}`, content: { domain: 'alice.ton' } },
        ],
        metadata: { [jettonMaster]: { token_info: [{ type: 'nft_items', extra: { domain: 'example.ton' } }] } },
      })
    const client = new TonIndexerClient(() => ({ enabled: true, endpoint: 'https://indexer.example/api/v3' }), {
      fetch,
    })
    const { nfts } = await client.getNftItems({ ownerAddress: jettonOwner, limit: 10 })
    expect(nfts.map(({ dnsKind, name }) => [dnsKind, name])).toEqual([
      ['ton', 'alice.ton'],
      ['ton', 'example.ton'],
      [undefined, undefined],
    ])
  })

  it('discovers v5 subdomains by code hashes, independently of NFT names', async () => {
    const item = {
      owner_address: jettonOwner,
      collection_address: jettonMaster,
      content: { name: 'alice.example.ton' },
      code_hash: Buffer.from('fafb9b13e3b47c3323023aeb0a9a87277ea5a756886e8a2a6438488dfdf6e349', 'hex').toString(
        'base64'
      ),
      collection: { code_hash: '85a44fd403473e5d74575fd606e3aac2873a46e16b944eb68e74b08604397856' },
    }
    const fetch = async () =>
      Response.json({
        nft_items: [
          item,
          { ...item, content: null },
          { ...item, code_hash: 'other' },
          { ...item, collection: { code_hash: 'other' } },
        ].map((row, i) => ({ ...row, address: '0:' + String(i + 3).repeat(64) })),
      })
    const client = new TonIndexerClient(() => ({ enabled: true, endpoint: 'https://indexer.example/api/v3' }), {
      fetch,
    })
    const { nfts } = await client.getNftItems({ ownerAddress: jettonOwner, limit: 10 })
    expect(nfts.map((n) => n.dnsKind)).toEqual(['subdomain', 'subdomain', undefined, undefined])
    expect(nfts[0].name).toBe('alice.example.ton')
  })

  it('includes only unclaimed auction wins for the selected wallet', async () => {
    const auction = {
      domain: 'alice.ton',
      nft_item_address: jettonMaster,
      max_bid_address: jettonOwner,
      finished: true,
      auction_end_time: '100',
      nft_item: { address: jettonMaster, collection_address: jettonMaster, init: true, owner_address: null },
    }
    const fetch = vi.fn(async (url: URL | string) => {
      expect(new URL(url).searchParams.get('state')).toBe('won')
      return Response.json({
        auctions: [
          auction,
          auction,
          { ...auction, finished: false, domain: 'pending.ton' },
          { ...auction, max_bid_address: jettonMaster, domain: 'other.ton' },
          { ...auction, nft_item: { ...auction.nft_item, owner_address: jettonOwner }, domain: 'claimed.ton' },
        ],
      })
    })
    const client = new TonIndexerClient(() => ({ enabled: true, endpoint: 'https://indexer.example/api/v3' }), {
      fetch,
    })
    await expect(client.getWonDnsAuctions(jettonOwner)).resolves.toMatchObject([
      { address: jettonMaster, name: 'alice.ton' },
    ])
  })

  it('records one NFT receipt per NFT and distinguishes ownership notifications from excess GRAM', async () => {
    const item = `0:${'33'.repeat(32)}`
    const silentItem = `0:${'44'.repeat(32)}`
    const hash = (byte: number) => Buffer.alloc(32, byte).toString('hex')
    const message = (opcode: string) => ({ opcode, source: item })
    const action = {
      type: 'nft_transfer',
      success: true,
      details: { nft_item: item, old_owner: jettonMaster, new_owner: jettonOwner },
      transactions_full: [
        { account: jettonOwner, hash: hash(1), now: 1, in_msg: message('0xd53276db') },
        { account: jettonOwner, hash: hash(2), now: 2, total_fees: '42', in_msg: message('0x05138d91') },
      ],
    }
    const client = new TonIndexerClient(
      () => ({ enabled: true, apiKey: 'test', endpoint: 'https://indexer.example/api/v3' }),
      {
        fetch: vi.fn(async (input) => {
          const url = new URL(input)
          if (url.searchParams.get('action_type') === 'jetton_transfer') return Response.json({ actions: [] })
          expect(url.searchParams.getAll('action_type')).toEqual(['nft_transfer', 'nft_purchase'])
          expect(url.searchParams.get('include_transactions')).toBe('true')
          return Response.json({
            actions: [
              action,
              {
                ...action,
                details: { ...action.details, nft_item: silentItem },
                transactions_full: [{ account: silentItem, hash: hash(3), now: 3, in_msg: message('0x5fcc3d14') }],
              },
            ],
            metadata: { [item]: { token_info: [{ type: 'nft_items', name: 'Collectible #1' }] } },
          })
        }),
      }
    )
    const received = (byte: number): WalletTransaction => ({
      id: hash(byte),
      hash: hash(byte),
      address: item,
      amount: '1',
      type: 'receive',
      status: 'confirmed',
      timestamp: byte * 1000,
      fee: '42',
    })

    const result = await enrichReceivedAssets(client, jettonOwner, [received(1), received(2)], true)
    expect(result).toHaveLength(3)
    expect(result[0]).toEqual(received(1))
    expect(result[1]).toMatchObject({ hash: hash(2), fee: '42', nft: { address: item, name: 'Collectible #1' } })
    expect(result[2]).toMatchObject({ hash: hash(3), nft: { address: silentItem }, amount: '0' })
    expect(result[2].fee).toBeUndefined()
  })

  it('rejects remote HTTP endpoints while allowing local HTTP endpoints', async () => {
    const fetchFn = vi.fn(async () => Response.json({ transactions: [] }))
    const remote = new TonIndexerClient(() => ({ enabled: true, endpoint: 'http://indexer.example/api/v3' }), {
      fetch: fetchFn,
    })
    const local = new TonIndexerClient(() => ({ enabled: true, endpoint: 'http://127.0.0.1:8080/api/v3' }), {
      fetch: fetchFn,
    })

    await expect(remote.getTransactions({ account: 'EQAccount', limit: 10 })).rejects.toThrow(
      'Remote indexer endpoints must use HTTPS'
    )
    await expect(local.getTransactions({ account: 'EQAccount', limit: 10 })).resolves.toEqual([])
    expect(fetchFn).toHaveBeenCalledTimes(1)
  })

  it('retries HTTP 429 responses through the shared queue', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': '0' } }))
      .mockResolvedValueOnce(Response.json({ transactions: [] }))
    const sleep = vi.fn(async () => undefined)
    const client = new TonIndexerClient(
      () => ({ enabled: true, endpoint: 'https://toncenter.com/api/v3', apiKey: 'secret' }),
      { fetch: fetchFn, sleep }
    )

    await expect(client.getTransactions({ account: 'EQAccount', limit: 10 })).resolves.toEqual([])
    expect(fetchFn).toHaveBeenCalledTimes(2)
    expect(sleep).toHaveBeenCalledWith(0)
  })
})
