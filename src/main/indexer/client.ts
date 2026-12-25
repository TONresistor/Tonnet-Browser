import { Address } from '@ton/core'
import { z } from 'zod'
import type { WalletJetton, WalletNft, WalletTransaction } from '../../shared/ipc-contract/wallet'
import { isAllowedTonIndexerEndpoint } from '../../shared/schemas'
import { hasLocalDnsArtwork, TON_DNS_ROOT_REGEX } from '../../shared/utils/ton'
import { dnsCollection, isSubdomainNft } from '../../wallet-engine'

const DEFAULT_TIMEOUT_MS = 15_000
const ANONYMOUS_REQUEST_INTERVAL_MS = 1_100
const MAX_RATE_LIMIT_RETRIES = 2
const JETTON_METADATA_BATCH_SIZE = 50
const JETTON_METADATA_CACHE_LIMIT = 1_000

const DecimalStringSchema = z.string().regex(/^(?:0|[1-9]\d*)$/)
const JettonDecimalsSchema = z
  .union([z.number(), DecimalStringSchema])
  .transform(Number)
  .pipe(z.number().int().min(0).max(255))
  .optional()
  .catch(undefined)

const TonIndexerMessageContentSchema = z
  .object({
    body: z.string().nullable().optional(),
    decoded: z.record(z.string(), z.unknown()).nullable().optional(),
  })
  .passthrough()

export const TonIndexerMessageSchema = z
  .object({
    source: z.string().nullable().optional(),
    destination: z.string().nullable().optional(),
    value: DecimalStringSchema.optional(),
    created_lt: DecimalStringSchema.optional(),
    message_content: TonIndexerMessageContentSchema.nullable().optional(),
  })
  .passthrough()

export const TonIndexerTransactionSchema = z
  .object({
    hash: z.string().min(1),
    lt: DecimalStringSchema,
    now: z.number().int().nonnegative(),
    total_fees: DecimalStringSchema.optional(),
    block_ref: z
      .object({
        seqno: z.number().int().nonnegative(),
      })
      .passthrough(),
    description: z
      .object({
        aborted: z.boolean(),
      })
      .passthrough(),
    in_msg: TonIndexerMessageSchema.nullable().optional(),
    out_msgs: z.array(TonIndexerMessageSchema).default([]),
  })
  .passthrough()

export const TonIndexerNftItemSchema = z
  .object({
    address: z.string(),
    owner_address: z.string().nullish(),
    collection_address: z.string().nullish(),
    index: DecimalStringSchema.nullish().catch(undefined),
    on_sale: z.boolean().nullish().catch(undefined),
    init: z.boolean().optional(),
    content: z.record(z.string(), z.unknown()).nullish(),
    collection: z
      .object({ code_hash: z.unknown().optional(), collection_content: z.record(z.string(), z.unknown()).nullish() })
      .nullish(),
  })
  .passthrough()

const TonDnsNameSchema = z.string().regex(TON_DNS_ROOT_REGEX)
const WonAuctionSchema = z.object({
  nft_item_address: z.string(),
  domain: TonDnsNameSchema,
  max_bid_address: z.string(),
  auction_end_time: z.coerce.number().int().positive().safe(),
  finished: z.literal(true),
  nft_item: TonIndexerNftItemSchema,
})

const WonAuctionsPage = z.object({
  auctions: z.array(z.unknown()),
  metadata: z.record(z.string(), z.unknown()).nullish(),
  next_cursor: z.string().nullish(),
})

const TransactionsResponseSchema = z
  .object({
    transactions: z.array(TonIndexerTransactionSchema).default([]),
  })
  .passthrough()

const NftItemsResponseSchema = z
  .object({
    nft_items: z.array(TonIndexerNftItemSchema).default([]),
    metadata: z.record(z.string(), z.unknown()).nullish(),
  })
  .passthrough()

const JettonWalletsResponseSchema = z.object({
  jetton_wallets: z.array(
    z.object({
      owner: z.string(),
      jetton: z.string(),
      balance: DecimalStringSchema,
    })
  ),
  metadata: z.record(z.string(), z.unknown()).nullish(),
})

const TokenMetadataSchema = z.object({
  token_info: z.array(
    z.object({
      type: z.string().nullish(),
      valid: z.boolean().nullish(),
      name: z.string().trim().min(1).max(120).nullish().catch(undefined),
      description: z.string().trim().min(1).max(4000).nullish().catch(undefined),
      symbol: z.string().trim().min(1).max(24).nullish().catch(undefined),
      decimals: JettonDecimalsSchema,
      extra: z
        .object({
          decimals: JettonDecimalsSchema,
          _image_small: z.string().optional(),
          _image_medium: z.string().optional(),
          domain: TonDnsNameSchema.optional().catch(undefined),
          attributes: z.unknown().optional(),
        })
        .nullish()
        .catch(undefined),
    })
  ),
})

const JettonMasterSchema = z.object({
  address: z.string(),
  jetton_content: z
    .object({
      name: z.string().trim().min(1).max(120).optional().catch(undefined),
      symbol: z.string().trim().min(1).max(24).optional().catch(undefined),
      decimals: JettonDecimalsSchema,
    })
    .nullish(),
})

const JettonMastersResponseSchema = z.object({
  jetton_masters: z.array(z.unknown()),
  metadata: z.record(z.string(), z.unknown()).nullish(),
})

const ActionsResponseSchema = z.object({
  actions: z.array(z.unknown()),
  metadata: z.record(z.string(), z.unknown()).nullish(),
})

const JettonActionTransactionSchema = z.object({
  account: z.string(),
  hash: z.string(),
  now: z.number().int().nonnegative(),
  in_msg: z.object({ source: z.string().nullish(), opcode: z.string().nullish() }).nullish(),
})

const JettonTransferActionSchema = z.object({
  type: z.literal('jetton_transfer'),
  success: z.boolean(),
  transactions: z.array(z.string()),
  transactions_full: z.array(JettonActionTransactionSchema).optional(),
  finality: z.string().optional(),
  details: z.object({
    asset: z.string(),
    sender: z.string(),
    receiver: z.string(),
    receiver_jetton_wallet: z.string().nullish(),
    amount: DecimalStringSchema,
  }),
})

const NftTransferActionSchema = z.object({
  type: z.enum(['nft_transfer', 'nft_purchase']),
  success: z.literal(true),
  transactions_full: z.array(
    z.object({
      account: z.string(),
      hash: z.string(),
      now: z.number().int().nonnegative(),
      total_fees: DecimalStringSchema.optional(),
      in_msg: z
        .object({
          source: z.string().nullish(),
          opcode: z.string().nullish(),
          message_content: TonIndexerMessageContentSchema.nullish(),
        })
        .nullish(),
    })
  ),
  details: z.object({
    nft_item: z.string(),
    nft_collection: z.string().nullish(),
    old_owner: z.string(),
    real_old_owner: z.string().nullish(),
    new_owner: z.string(),
  }),
})

function getTokenMetadata(metadata: Record<string, unknown> | null | undefined, address: Address, type: string) {
  const raw = address.toRawString()
  return TokenMetadataSchema.safeParse(metadata?.[raw] ?? metadata?.[raw.toUpperCase()]).data?.token_info.find(
    (token) => token.type === type && token.valid !== false
  )
}

const DisplayNameSchema = z.string().trim().min(1).max(120)
const DescriptionSchema = z.string().trim().min(1).max(4000)

const NftAttributeSchema = z.object({
  trait_type: DisplayNameSchema,
  value: z.union([z.string().trim().min(1).max(256), z.number(), z.boolean()]),
})

function getNftAttributes(raw: unknown): WalletNft['attributes'] {
  if (!Array.isArray(raw)) return undefined
  const attributes = raw.slice(0, 64).flatMap((entry) => {
    const { data } = NftAttributeSchema.safeParse(entry)
    return data ? [{ label: data.trait_type, value: String(data.value) }] : []
  })
  return attributes.length ? attributes : undefined
}
function getNftMetadata(
  metadata: Record<string, unknown> | null | undefined,
  item: Address,
  collectionAddress?: string | null,
  content?: Record<string, unknown> | null,
  collectionContent?: Record<string, unknown> | null
) {
  const nft = getTokenMetadata(metadata, item, 'nft_items')
  const collection = collectionAddress
    ? getTokenMetadata(metadata, Address.parse(collectionAddress), 'nft_collections')
    : undefined
  const dnsKind = dnsCollection(collectionAddress ?? undefined)
  const domain =
    dnsKind === 'ton' ? (TonDnsNameSchema.safeParse(content?.domain).data ?? nft?.extra?.domain) : undefined
  return {
    dnsKind,
    name: domain ?? nft?.name ?? DisplayNameSchema.safeParse(content?.name).data,
    description: nft?.description ?? DescriptionSchema.safeParse(content?.description).data,
    collectionDescription: collection?.description ?? DescriptionSchema.safeParse(collectionContent?.description).data,
    collection: collection?.name ?? DisplayNameSchema.safeParse(collectionContent?.name).data,
    thumbnailUrl: nft?.extra?._image_small,
    previewUrl: nft?.extra?._image_medium,
    attributes: getNftAttributes(nft?.extra?.attributes) ?? getNftAttributes(content?.attributes),
  }
}

type JettonMetadata = Pick<WalletJetton, 'name' | 'symbol' | 'decimals'> & { logoUrl?: string }
type JettonMetadataMap = ReadonlyMap<string, JettonMetadata>

function getJettonMetadata(metadata: Record<string, unknown> | null | undefined, master: Address): JettonMetadata {
  const info = getTokenMetadata(metadata, master, 'jetton_masters')
  return {
    name: info?.name ?? undefined,
    symbol: info?.symbol ?? undefined,
    logoUrl: info?.extra?._image_small,
    decimals: info?.extra?.decimals ?? info?.decimals,
  }
}

function mergeJettonMetadata(preferred: JettonMetadata, fallback?: JettonMetadata): JettonMetadata {
  return {
    name: preferred.name ?? fallback?.name,
    symbol: preferred.symbol ?? fallback?.symbol,
    logoUrl: preferred.logoUrl ?? fallback?.logoUrl,
    decimals: preferred.decimals ?? fallback?.decimals,
  }
}

function needsJettonMetadata(info: JettonMetadata): boolean {
  return info.decimals === undefined || !info.symbol
}

export type TonIndexerMessage = z.infer<typeof TonIndexerMessageSchema>
export type TonIndexerTransaction = z.infer<typeof TonIndexerTransactionSchema>
export type TonIndexerNftItem = z.infer<typeof TonIndexerNftItemSchema>

export interface TonIndexerConfig {
  enabled: boolean
  endpoint: string
  apiKey?: string
}

interface TonIndexerClientDependencies {
  fetch?: (input: string | URL, init?: RequestInit) => Promise<Response>
  sleep?: (milliseconds: number) => Promise<void>
  now?: () => number
  getCachedCatalogueJettonMetadata?: () => JettonMetadataMap
  getCatalogueJettonMetadata?: () => Promise<JettonMetadataMap>
}

interface TransactionsQuery {
  account: string
  limit: number
  sort?: 'asc' | 'desc'
  beforeLt?: string
}

export interface WalletAssetRequest {
  // Background prefetch < regular traffic < most recently selected asset page.
  priority: number
  isCurrent(): boolean
}

interface NftItemsQuery {
  ownerAddress: string
  collectionAddress?: string
  offset?: number
  limit: number
}

export class TonIndexerDisabledError extends Error {
  constructor() {
    super('HTTP indexer fallback is disabled')
    this.name = 'TonIndexerDisabledError'
  }
}

export class TonIndexerClient {
  private readonly http: IndexerTransport
  private readonly now: NonNullable<TonIndexerClientDependencies['now']>
  private readonly getCachedCatalogueJettonMetadata?: TonIndexerClientDependencies['getCachedCatalogueJettonMetadata']
  private readonly getCatalogueJettonMetadata?: TonIndexerClientDependencies['getCatalogueJettonMetadata']
  private readonly jettonMastersCache = new Map<string, { info: JettonMetadata; expiresAt: number }>()
  constructor(
    private readonly config: () => TonIndexerConfig,
    dependencies: TonIndexerClientDependencies = {}
  ) {
    this.now = dependencies.now ?? Date.now
    this.http = new IndexerTransport(config, this.now, dependencies)
    this.getCachedCatalogueJettonMetadata = dependencies.getCachedCatalogueJettonMetadata
    this.getCatalogueJettonMetadata = dependencies.getCatalogueJettonMetadata
  }

  isEnabled(): boolean {
    return this.config().enabled
  }

  async getTransactions(query: TransactionsQuery): Promise<TonIndexerTransaction[]> {
    assertLimit(query.limit)
    if (!query.account) throw new TypeError('Indexer transaction account is required')
    if (query.beforeLt !== undefined && !DecimalStringSchema.safeParse(query.beforeLt).success) {
      throw new TypeError('Indexer transaction cursor is invalid')
    }
    if (query.beforeLt === '0') return []

    const parameters: Record<string, string | number | string[]> = {
      account: query.account,
      limit: query.limit,
      sort: query.sort ?? 'desc',
    }
    if (query.beforeLt !== undefined) parameters.end_lt = (BigInt(query.beforeLt) - 1n).toString()

    const response = await this.http.get('/transactions', parameters)
    return TransactionsResponseSchema.parse(response).transactions
  }

  async getJettonWallets(
    ownerAddress: string,
    offset: number,
    limit: number,
    masterAddress?: string,
    request?: WalletAssetRequest
  ): Promise<{
    jettons: Array<WalletJetton & { logoUrl?: string }>
    nextOffset: number | null
  }> {
    assertLimit(limit)
    const owner = Address.parse(ownerAddress)
    const { jetton_wallets: wallets, metadata } = JettonWalletsResponseSchema.parse(
      await this.http.get(
        '/jetton/wallets',
        {
          owner_address: owner.toRawString(),
          exclude_zero_balance: 'true',
          ...(masterAddress && { jetton_address: masterAddress }),
          offset,
          limit,
        },
        undefined,
        request
      )
    )

    const held = wallets.filter(
      ({ owner: indexedOwner, balance }) => balance !== '0' && Address.parse(indexedOwner).equals(owner)
    )
    const masters = held.map(({ jetton }) => Address.parse(jetton))
    const info = await this.resolveJettonMetadata(masters, metadata, request)
    const jettons = held.map(({ balance }, index) => {
      const master = masters[index].toRawString()
      return { master, balance, ...info.get(master) }
    })
    return { jettons, nextOffset: wallets.length === limit ? offset + limit : null }
  }

  async getReceivedJettonActions(address: string, limit: number) {
    assertLimit(limit)
    const owner = Address.parse(address)
    const { actions, metadata } = ActionsResponseSchema.parse(
      await this.http.get('/actions', {
        account: owner.toRawString(),
        action_type: 'jetton_transfer',
        include_transactions: 'true',
        limit,
      })
    )
    const received = actions.flatMap((raw) => {
      const action = JettonTransferActionSchema.safeParse(raw).data
      if (!action || (action.finality && action.finality !== 'finalized')) return []
      const { details, transactions } = action
      if (!action.success || !details.receiver_jetton_wallet || !Address.parse(details.receiver).equals(owner))
        return []
      const master = Address.parse(details.asset)
      const wallet = Address.parse(details.receiver_jetton_wallet)
      const notification = action.transactions_full?.find(
        (tx) =>
          tx.in_msg?.opcode === '0x7362d09c' &&
          Address.parse(tx.account).equals(owner) &&
          tx.in_msg.source &&
          Address.parse(tx.in_msg.source).equals(wallet)
      )
      const receipt =
        notification ??
        action.transactions_full?.find(
          (tx) => tx.in_msg?.opcode === '0x178d4519' && Address.parse(tx.account).equals(wallet)
        )
      return [
        {
          transactions: notification ? [notification.hash] : receipt ? [] : transactions,
          receipt: receipt && { hash: receipt.hash, timestamp: receipt.now * 1000 },
          wallet,
          jetton: {
            master: master.toRawString(),
            sender: Address.parse(details.sender).toString({ bounceable: false }),
            amount: details.amount,
          },
        },
      ]
    })
    const info = await this.resolveJettonMetadata(
      received.map(({ jetton }) => Address.parse(jetton.master)),
      metadata
    )
    return received.map((receipt) => {
      const { symbol, decimals } = info.get(receipt.jetton.master) ?? {}
      return { ...receipt, jetton: { ...receipt.jetton, symbol, decimals } }
    })
  }

  async getSentJettonSettlements(address: string, transactions: readonly WalletTransaction[]) {
    const owner = Address.parse(address)
    const unindexed = transactions.filter(
      (tx) => tx.type === 'send' && tx.hash && tx.jetton && !tx.jetton.settlement && tx.status !== 'failed'
    )
    const settlements = new Map<string, 'confirmed' | 'failed'>()
    // Keep the list of hashes small enough for the indexer's GET endpoint.
    for (let offset = 0; offset < unindexed.length; offset += 25) {
      const page = unindexed.slice(offset, offset + 25)
      const byHash = new Map(page.map((tx) => [tx.hash!, tx]))
      const { actions } = ActionsResponseSchema.parse(
        await this.http.get('/actions', {
          account: owner.toRawString(),
          action_type: 'jetton_transfer',
          tx_hash: [...byHash.keys()],
          include_transactions: 'true',
          limit: 100,
        })
      )
      for (const raw of actions) {
        const action = JettonTransferActionSchema.safeParse(raw).data
        if (!action || (action.finality && action.finality !== 'finalized')) continue
        const { details } = action
        if (!Address.parse(details.sender).equals(owner)) continue
        for (const entry of action.transactions_full ?? []) {
          const hash = Buffer.from(entry.hash, /^[0-9a-f]{64}$/i.test(entry.hash) ? 'hex' : 'base64').toString('hex')
          const tx = byHash.get(hash)
          if (!tx?.jetton || !Address.parse(entry.account).equals(owner)) continue
          if (
            !Address.parse(details.receiver).equals(Address.parse(tx.address)) ||
            !Address.parse(details.asset).equals(Address.parse(tx.jetton.master)) ||
            details.amount !== tx.jetton.amount
          )
            continue
          settlements.set(hash, action.success ? 'confirmed' : 'failed')
        }
      }
    }
    return settlements
  }

  async getReceivedNftActions(address: string, limit: number) {
    assertLimit(limit)
    const owner = Address.parse(address)
    const { actions, metadata } = ActionsResponseSchema.parse(
      await this.http.get('/actions', {
        account: owner.toRawString(),
        action_type: ['nft_transfer', 'nft_purchase'],
        include_transactions: 'true',
        limit,
      })
    )
    return actions.flatMap((raw) => {
      const action = NftTransferActionSchema.safeParse(raw).data
      if (!action) return []
      const { details, transactions_full: transactions } = action
      if (!Address.parse(details.new_owner).equals(owner)) return []
      const item = Address.parse(details.nft_item)
      const notification = transactions.find(
        (tx) =>
          tx.in_msg?.opcode === '0x05138d91' &&
          Address.parse(tx.account).equals(owner) &&
          tx.in_msg.source &&
          Address.parse(tx.in_msg.source).equals(item)
      )
      const transfer =
        notification ??
        transactions.find((tx) => tx.in_msg?.opcode === '0x5fcc3d14' && Address.parse(tx.account).equals(item))
      if (!transfer) return []
      const { name, collection } = getNftMetadata(metadata, item, details.nft_collection)
      return [
        {
          hash: transfer.hash,
          timestamp: transfer.now * 1000,
          body: notification?.in_msg?.message_content?.body,
          fee: notification?.total_fees,
          nft: {
            address: item.toRawString(),
            sender: Address.parse(details.real_old_owner ?? details.old_owner).toString({ bounceable: false }),
            name,
            collection,
          },
        },
      ]
    })
  }

  async getWonDnsAuctions(wallet: string) {
    const owner = Address.parse(wallet)
    const items = new Map<string, WalletNft & { thumbnailUrl?: string; previewUrl?: string }>()
    const cursors = new Set<string>()
    let after: string | undefined
    do {
      const page = WonAuctionsPage.parse(
        await this.http.get('/dns/activeAuctions', {
          bidder: owner.toRawString(),
          state: 'won',
          include_nft_items: 'true',
          limit: 1000,
          ...(after && { after }),
        })
      )
      for (const raw of page.auctions) {
        const auction = WonAuctionSchema.safeParse(raw).data
        if (!auction || auction.auction_end_time >= Math.floor(this.now() / 1000)) continue
        const item = auction.nft_item
        if (!item.init || item.owner_address || !item.collection_address) continue
        if (!Address.parse(auction.max_bid_address).equals(owner)) continue
        const address = Address.parse(item.address)
        if (!address.equals(Address.parse(auction.nft_item_address))) continue
        const metadata = getNftMetadata(
          page.metadata,
          address,
          item.collection_address,
          item.content,
          item.collection?.collection_content
        )
        items.set(address.toRawString(), {
          ...metadata,
          address: address.toRawString(),
          name: auction.domain,
          collectionAddress: item.collection_address,
          index: item.index ?? undefined,
        })
      }
      after = page.next_cursor ?? undefined
      if (!after || cursors.has(after)) break
      cursors.add(after)
    } while (after)
    return [...items.values()]
  }

  async getNftItems(
    query: NftItemsQuery,
    request?: WalletAssetRequest
  ): Promise<{
    nfts: Array<WalletNft & { thumbnailUrl?: string; previewUrl?: string }>
    nextOffset: number | null
  }> {
    assertLimit(query.limit)
    const owner = Address.parse(query.ownerAddress)
    const offset = query.offset ?? 0
    const { nft_items: items, metadata } = NftItemsResponseSchema.parse(
      await this.http.get(
        '/nft/items',
        {
          owner_address: owner.toRawString(),
          ...(query.collectionAddress && { collection_address: query.collectionAddress }),
          offset,
          limit: query.limit,
        },
        undefined,
        request
      )
    )
    const nfts = items.flatMap((item) => {
      if (item.init === false || !item.owner_address || !Address.parse(item.owner_address).equals(owner)) return []
      const address = Address.parse(item.address)
      const display = getNftMetadata(
        metadata,
        address,
        item.collection_address,
        item.content,
        item.collection?.collection_content
      )
      const subdomain =
        !display.dnsKind && item.collection_address && isSubdomainNft(item.code_hash, item.collection?.code_hash)
      const name = item.content?.name
      return [
        {
          address: address.toRawString(),
          ownerAddress: owner.toString({ bounceable: false }),
          collectionAddress: item.collection_address
            ? Address.parse(item.collection_address).toString({ bounceable: false })
            : undefined,
          index: item.index ?? undefined,
          onSale: item.on_sale ?? undefined,
          ...display,
          dnsKind: subdomain ? ('subdomain' as const) : display.dnsKind,
          name: subdomain && typeof name === 'string' && hasLocalDnsArtwork('subdomain', name) ? name : display.name,
        },
      ]
    })
    return { nfts, nextOffset: items.length === query.limit ? offset + query.limit : null }
  }

  private async resolveJettonMetadata(
    masters: Address[],
    index: Record<string, unknown> | null | undefined,
    request?: WalletAssetRequest
  ) {
    const resolved = new Map(masters.map((master) => [master.toRawString(), getJettonMetadata(index, master)]))
    const incomplete = [...resolved].filter(([, info]) => needsJettonMetadata(info))
    if (!incomplete.length) return resolved

    const endpoint = this.config().endpoint
    const now = this.now()
    const cachedCatalogue = this.getCachedCatalogueJettonMetadata?.()
    const missing: string[] = []
    for (const [master, info] of incomplete) {
      const cached = this.jettonMastersCache.get(`${endpoint}/${master}`)
      const freshCache = cached && cached.expiresAt > now ? cached.info : undefined
      const combined = mergeJettonMetadata(mergeJettonMetadata(info, freshCache), cachedCatalogue?.get(master))
      resolved.set(master, combined)
      if (needsJettonMetadata(combined) && !freshCache) missing.push(master)
    }
    if (!missing.length) return resolved

    const lookup = new AbortController()
    const catalogue = this.getCatalogueJettonMetadata?.().catch(() => undefined) ?? Promise.resolve(undefined)
    const indexed = this.fetchJettonMasters(missing, endpoint, lookup.signal, request)
    const first = await Promise.race([
      catalogue.then((data) => ({ data, source: 'catalogue' as const })),
      indexed.then((data) => ({ data, source: 'indexer' as const })),
    ])
    const firstResolved = missing.map((master) =>
      mergeJettonMetadata(resolved.get(master) ?? {}, first.data?.get(master))
    )
    const complete = firstResolved.every((info) => !needsJettonMetadata(info))
    if (complete && first.source === 'catalogue') lookup.abort()
    const second = complete ? undefined : await (first.source === 'catalogue' ? indexed : catalogue)
    const catalogueData = first.source === 'catalogue' ? first.data : second
    const indexedData = first.source === 'indexer' ? first.data : second

    for (const master of missing) {
      const fallback = mergeJettonMetadata(catalogueData?.get(master) ?? {}, indexedData?.get(master))
      const info = mergeJettonMetadata(resolved.get(master) ?? {}, fallback)
      resolved.set(master, info)
      const key = `${endpoint}/${master}`
      this.jettonMastersCache.delete(key)
      const ttl = needsJettonMetadata(info) ? 30_000 : 10 * 60_000
      this.jettonMastersCache.set(key, { info: fallback, expiresAt: this.now() + ttl })
    }

    while (this.jettonMastersCache.size > JETTON_METADATA_CACHE_LIMIT) {
      const oldest = this.jettonMastersCache.keys().next().value
      if (oldest === undefined) break
      this.jettonMastersCache.delete(oldest)
    }
    return resolved
  }

  private async fetchJettonMasters(
    missing: string[],
    endpoint: string,
    signal: AbortSignal,
    request?: WalletAssetRequest
  ) {
    const metadata = new Map<string, JettonMetadata>()
    for (let offset = 0; offset < missing.length; offset += JETTON_METADATA_BATCH_SIZE) {
      const addresses = missing.slice(offset, offset + JETTON_METADATA_BATCH_SIZE)
      if (signal.aborted || this.config().endpoint !== endpoint) break
      let batch: z.infer<typeof JettonMastersResponseSchema> | undefined
      try {
        const response = await this.http.get(
          '/jetton/masters',
          { address: addresses, limit: addresses.length },
          signal,
          request
        )
        batch = JettonMastersResponseSchema.safeParse(response).data
      } catch {
        // An unavailable metadata endpoint must not hide balances or receipts.
      }
      for (const row of batch?.jetton_masters ?? []) {
        const master = JettonMasterSchema.safeParse(row).data
        if (!master) continue
        let address: Address
        try {
          address = Address.parse(master.address)
        } catch {
          continue
        }
        metadata.set(
          address.toRawString(),
          mergeJettonMetadata(getJettonMetadata(batch?.metadata, address), master.jetton_content ?? undefined)
        )
      }

      if (!batch) break
    }
    return metadata
  }
}

class IndexerTransport {
  private readonly fetchFn: NonNullable<TonIndexerClientDependencies['fetch']>
  private readonly sleep: NonNullable<TonIndexerClientDependencies['sleep']>
  private readonly queue: Array<{
    asset?: WalletAssetRequest
    run: () => Promise<unknown>
    resolve: (value: unknown) => void
    reject: (error: unknown) => void
  }> = []
  private readonly cooldowns = new Set<Promise<void>>()
  private running = 0
  private draining = false
  private lastRequestAt = -Infinity

  constructor(
    private readonly config: () => TonIndexerConfig,
    private readonly now: () => number,
    dependencies: TonIndexerClientDependencies
  ) {
    this.fetchFn = dependencies.fetch ?? globalThis.fetch
    this.sleep = dependencies.sleep ?? ((milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)))
  }

  get(
    pathname: string,
    parameters: Record<string, string | number | string[]>,
    signal?: AbortSignal,
    asset?: WalletAssetRequest
  ): Promise<unknown> {
    const current = this.config()
    if (!current.enabled) throw new TonIndexerDisabledError()
    const config = normalizeConfig(current)
    return new Promise((resolve, reject) => {
      this.queue.push({
        asset,
        run: () => this.request(config, pathname, parameters, signal, asset),
        resolve,
        reject,
      })
      void this.drain()
    })
  }

  // Choose the next request after the rate-limit wait. A newly visible page
  // can promote its existing prefetch without issuing another HTTP request.
  private async drain(): Promise<void> {
    if (this.draining) return
    this.draining = true
    try {
      while (this.queue.length) {
        const keyed = !!this.config().apiKey?.trim()
        if (this.running >= (keyed ? 2 : 1)) return
        if (this.cooldowns.size) {
          await Promise.allSettled(this.cooldowns)
          continue
        }
        const wait = this.lastRequestAt + ANONYMOUS_REQUEST_INTERVAL_MS - this.now()
        if (!keyed && wait > 0) await this.sleep(wait)
        const index = this.queue.reduce(
          (best, job, i) => ((job.asset?.priority ?? 0) > (this.queue[best].asset?.priority ?? 0) ? i : best),
          0
        )
        const [next] = this.queue.splice(index, 1)
        this.running++
        void next
          .run()
          .then(next.resolve, next.reject)
          .finally(() => {
            this.running--
            void this.drain()
          })
      }
    } catch (error) {
      for (const pending of this.queue.splice(0)) pending.reject(error)
    } finally {
      this.draining = false
    }
  }

  private async request(
    config: NormalizedTonIndexerConfig,
    pathname: string,
    parameters: Record<string, string | number | string[]>,
    signal?: AbortSignal,
    asset?: WalletAssetRequest
  ): Promise<unknown> {
    const interval = config.apiKey ? 0 : ANONYMOUS_REQUEST_INTERVAL_MS
    const url = buildUrl(config.endpoint, pathname, parameters)
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (config.apiKey) headers['X-Api-Key'] = config.apiKey

    for (let attempt = 0; attempt <= MAX_RATE_LIMIT_RETRIES; attempt += 1) {
      while (this.cooldowns.size) await Promise.allSettled(this.cooldowns)
      signal?.throwIfAborted()
      const current = this.config()
      if (!current.enabled || !sameEndpoint(config, current) || (asset && !asset.isCurrent())) {
        throw new Error('Indexer request superseded')
      }
      this.lastRequestAt = this.now()
      const timeout = AbortSignal.timeout(DEFAULT_TIMEOUT_MS)
      const response = await this.fetchFn(url, {
        headers,
        signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
      })
      if (response.status !== 429) {
        if (!response.ok) throw new Error(`Indexer HTTP ${response.status}`)
        return response.json()
      }
      // Both keyed slots must observe the same provider cooldown.
      const cooldown = this.sleep(
        Math.max(interval, retryDelay(response.headers.get('retry-after'), interval, attempt))
      )
      this.cooldowns.add(cooldown)
      const release = () => this.cooldowns.delete(cooldown)
      void cooldown.then(release, release)
      if (attempt === MAX_RATE_LIMIT_RETRIES) throw new Error('Indexer rate limited (HTTP 429)')
      await cooldown
    }
    throw new Error('Indexer request failed')
  }
}

interface NormalizedTonIndexerConfig {
  enabled: boolean
  endpoint: URL
  apiKey?: string
}

function sameEndpoint(previous: NormalizedTonIndexerConfig, current: TonIndexerConfig): boolean {
  const next = normalizeConfig(current)
  return previous.endpoint.href === next.endpoint.href && previous.apiKey === next.apiKey
}

function normalizeConfig(config: TonIndexerConfig): NormalizedTonIndexerConfig {
  let endpoint: URL
  try {
    endpoint = new URL(config.endpoint)
  } catch {
    throw new TypeError('Indexer endpoint is invalid')
  }
  if (!isAllowedTonIndexerEndpoint(endpoint)) {
    throw new TypeError('Remote indexer endpoints must use HTTPS')
  }
  if (endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
    throw new TypeError('Indexer endpoint must be a plain API base URL')
  }
  const apiKey = config.apiKey?.trim()
  return { enabled: config.enabled, endpoint, ...(apiKey ? { apiKey } : {}) }
}

function buildUrl(endpoint: URL, pathname: string, parameters: Record<string, string | number | string[]>): URL {
  const url = new URL(endpoint.toString())
  url.pathname = `${url.pathname.replace(/\/+$/, '')}/${pathname.replace(/^\/+/, '')}`
  for (const [key, value] of Object.entries(parameters)) {
    for (const entry of Array.isArray(value) ? value : [value]) url.searchParams.append(key, String(entry))
  }
  return url
}

function retryDelay(retryAfter: string | null, interval: number, attempt: number): number {
  if (retryAfter) {
    const seconds = Number(retryAfter)
    if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1_000
    const at = Date.parse(retryAfter)
    if (Number.isFinite(at)) return Math.max(0, at - Date.now())
  }
  return Math.max(interval, 1_000 * 2 ** attempt)
}

function assertLimit(limit: number): void {
  if (!Number.isInteger(limit) || limit < 1 || limit > 1_000) {
    throw new RangeError('Indexer limit must be between 1 and 1000')
  }
}
