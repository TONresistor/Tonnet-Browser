import { createHash, randomBytes } from 'node:crypto'
import { Address, beginCell, Cell, Dictionary, storeMessage } from '@ton/core'
import type { WalletBridgePort } from './bridge-port'
import { parseMainnetAddress } from './address-utils'
import type { WalletTransaction } from './schemas'
import { decodeCommentBody, encodeCommentBody, normalizeComment } from './comment'
import { SUBDOMAIN_V5 } from './subdomain-contracts'
import { WalletEngineError } from './errors'
import { buildAssetTransferMessage, stack, stackAddress, stackInteger } from './structured-transfers'

const collections = {
  ton: 'EQC3dNlesgVD8YbAazcauIrXBPfiVhMMr5YYk2in0Mtsz0Bz',
  telegram: 'EQCA14o1-VWhS2efqoh_9M1b_A9DtKTuoqfmkn83AbJzwnPi',
}
type Collection = keyof typeof collections
type Reader = Pick<WalletBridgePort, 'runMethod'> & Partial<Pick<WalletBridgePort, 'getAccountInformation'>>
export function dnsCollection(address?: string): Collection | undefined {
  if (!address) return
  try {
    const parsed = parseMainnetAddress(address).toString()
    if (collections.ton === parsed) return 'ton'
    if (collections.telegram === parsed) return 'telegram'
  } catch {
    return undefined
  }
}

const category = (name: string) => createHash('sha256').update(name).digest('hex')
const keys = {
  wallet: category('wallet'),
  site: category('site'),
  storageBag: category('storage'),
  resolver: category('dns_next_resolver'),
  messenger: category('msg_id'),
}
const tags = { wallet: 0x9fd3, adnl: 0xad01, storage: 0x7473, resolver: 0xba93, text: 0x1eda }
type RecordKind = 'wallet' | 'adnl' | 'siteStorage' | 'storageBag' | 'resolver' | 'messenger' | 'text' | 'unknown'
interface DnsRecord {
  key: string
  kind: RecordKind
  value: string
}

function readText(slice: ReturnType<Cell['beginParse']>): string {
  const count = slice.loadUint(8)
  const bytes: Buffer[] = []
  for (let i = 0; i < count; i++) {
    if (i) slice = slice.loadRef().beginParse()
    bytes.push(slice.loadBuffer(slice.loadUint(8)))
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(bytes))
}

function decodeRecord(key: string, cell: Cell): DnsRecord {
  const unknownRecord = (): DnsRecord => ({ key, kind: 'unknown', value: cell.toBoc().toString('base64') })
  try {
    const slice = cell.beginParse()
    const tag = slice.loadUint(16)
    if (key === keys.wallet && tag === tags.wallet)
      return { key, kind: 'wallet', value: slice.loadAddress().toString({ bounceable: false }) }
    if (key === keys.resolver && tag === tags.resolver)
      return { key, kind: 'resolver', value: slice.loadAddress().toString() }
    if (key === keys.site && tag === tags.adnl)
      return { key, kind: 'adnl', value: slice.loadBuffer(32).toString('hex') }
    if ((key === keys.site || key === keys.storageBag) && tag === tags.storage)
      return {
        key,
        kind: key === keys.site ? 'siteStorage' : 'storageBag',
        value: slice.loadBuffer(32).toString('hex'),
      }
    if (tag === tags.text && (key === keys.messenger || !Object.values(keys).includes(key)))
      return { key, kind: key === keys.messenger ? 'messenger' : 'text', value: readText(slice) }
  } catch {
    return unknownRecord()
  }
  return unknownRecord()
}

function asCell(value: unknown): Cell {
  if (typeof value !== 'string') throw new Error('Missing DNS cell')
  return Cell.fromBase64(value)
}

function rootSlice() {
  return { type: 'slice', boc: beginCell().storeUint(0, 8).endCell().toBoc().toString('base64') }
}

async function checkItem(bridge: Reader, item: Address, collection: Address, index: bigint) {
  const [canonical] = stack(
    await bridge.runMethod(collection.toString(), 'get_nft_address_by_index', [index.toString()])
  )
  if (!stackAddress(canonical).equals(item)) throw new Error('DNS collection mismatch')
}

function readLabel(value: unknown) {
  const label = asCell(value).beginParse().loadStringTail()
  if (!/^[a-zA-Z0-9_-]{1,126}$/.test(label)) throw new Error('Invalid DNS label')
  return label
}

async function subdomainParent(bridge: Reader, item: Address, collection: Address) {
  const checkCode = async (address: Address, hash: string) => {
    const account = await bridge.getAccountInformation?.(address.toString())
    if (account?.status !== 'active' || !account.code || asCell(account.code).hash().toString('hex') !== hash)
      throw new Error('Unsupported subdomain contract')
  }
  await Promise.all([checkCode(item, SUBDOMAIN_V5.item), checkCode(collection, SUBDOMAIN_V5.collection)])
  const run = async (target: Address, method: string, params?: unknown[]) =>
    stack(await bridge.runMethod(target.toString(), method, params))
  const [[domain], [creator]] = await Promise.all([
    run(collection, 'get_parent_domain'),
    run(collection, 'get_linked_admin'),
  ])
  const parent = stackAddress(domain)
  const factory = Address.parse(SUBDOMAIN_V5.factory)
  // A Linked collection can become Locked. Its original creator still determines its address.
  const linked = !stackAddress(creator).equals(factory)
  const args = (linked ? [domain, creator] : [domain]).map((boc) => ({ type: 'slice', boc }))
  const [[derived], [initialized, index, root]] = await Promise.all([
    run(factory, linked ? 'get_linked_collection_address' : 'get_collection_address', args),
    run(parent, 'get_nft_data'),
  ])
  if (!stackAddress(derived).equals(collection)) throw new Error('Subdomain factory mismatch')
  const rootCollection = stackAddress(root)
  const kind = dnsCollection(rootCollection.toString())
  if (!kind || stackInteger(initialized) !== -1n) throw new Error('Unsupported DNS parent')
  const [[label], delegated] = await Promise.all([
    run(parent, kind === 'ton' ? 'get_domain' : 'get_telemint_token_name'),
    run(parent, 'dnsresolve', [rootSlice(), BigInt('0x' + keys.resolver).toString()])
      .then(([bits, value]) => {
        if (stackInteger(bits) !== 8n || !value) return false
        const record = asCell(value).beginParse()
        return record.loadUint(16) === tags.resolver && record.loadAddress().equals(collection)
      })
      .catch(() => undefined),
    checkItem(bridge, parent, rootCollection, stackInteger(index)),
  ])
  return { name: readLabel(label).toLowerCase() + (kind === 'ton' ? '.ton' : '.t.me'), delegated }
}

export async function readNftDns(bridge: Reader, address: string) {
  const item = parseMainnetAddress(address)
  const target = item.toString()
  const run = async (method: string, params?: unknown[]) => stack(await bridge.runMethod(target, method, params))
  const [initialized, index, collection, owner] = await run('get_nft_data')
  if (stackInteger(initialized) !== -1n) throw new Error('Uninitialized NFT')
  const registry = stackAddress(collection)
  const kind: Collection | 'subdomain' = dnsCollection(registry.toString()) ?? 'subdomain'
  const ton = kind === 'ton'
  const [parent] = await Promise.all([
    kind === 'subdomain' ? subdomainParent(bridge, item, registry) : null,
    checkItem(bridge, item, registry, stackInteger(index)),
  ])
  const [[bits, records], [label], sale, renewAt] = await Promise.all([
    run('dnsresolve', [rootSlice(), 0]),
    run(kind === 'telegram' ? 'get_telemint_token_name' : 'get_domain'),
    parent ? null : run(ton ? 'get_auction_info' : 'get_telemint_auction_config').catch(() => null),
    ton
      ? run('get_last_fill_up_time')
          .then(([value]) => {
            const last = Number(stackInteger(value))
            return last > 0 && last < 2 ** 40 ? last + 31622400 : null
          })
          .catch(() => null)
      : null,
  ])
  if (stackInteger(bits) !== 8n) throw new Error('Incomplete DNS response')
  const domain = readLabel(label)
  if (parent && domainIndex(domain) !== stackInteger(index)) throw new Error('Subdomain label mismatch')
  const dictionary = records === null ? null : asCell(records)
  const entries = dictionary
    ? Dictionary.loadDirect(Dictionary.Keys.BigUint(256), Dictionary.Values.Cell(), dictionary)
    : null
  const values: DnsRecord[] = []
  if (entries) for (const [key, cell] of entries) values.push(decodeRecord(key.toString(16).padStart(64, '0'), cell))
  const auctionInactive =
    sale !== null &&
    sale.length === (ton ? 3 : 6) &&
    sale[0] === null &&
    sale.slice(1).every((v) => stackInteger(v) === 0n)
  const ownerAddress = asCell(owner).beginParse().loadMaybeAddress()
  const winner =
    ton &&
    !ownerAddress &&
    sale?.length === 3 &&
    sale[0] !== null &&
    stackInteger(sale[1]) > 0n &&
    stackInteger(sale[2]) > 0n &&
    stackInteger(sale[2]) < BigInt(Math.floor(Date.now() / 1000)) &&
    stackInteger(index) === domainIndex(domain)
      ? stackAddress(sale[0]).toRawString()
      : null
  return {
    kind,
    renewAt,
    name: parent ? domain + '.' + parent.name : domain + (ton ? '.ton' : '.t.me'),
    ...(parent && { delegated: parent.delegated }),
    winner,
    owner: ownerAddress?.toRawString() ?? null,
    available: parent !== null || auctionInactive,
    revision: dictionary?.hash().toString('hex') ?? 'empty',
    records: values,
  }
}

type Info = Awaited<ReturnType<typeof readNftDns>>
type RecordAction =
  | { op: 'set'; kind: Exclude<RecordKind, 'unknown'>; value: string; key?: string; category?: string }
  | { op: 'delete'; key: string }

type DnsAction =
  | RecordAction
  | { op: 'transfer'; recipient: string; comment?: string; encrypted?: boolean }
  | { op: 'claim'; name: string }
  | { op: 'renew'; expectedDate: number }

export interface DnsReview {
  name: string
  operation: DnsAction['op']
  field?: string
  value?: string
}

function invalid(): never {
  throw new WalletEngineError('INVALID_DNS_RECORD', 'Invalid DNS record')
}

function textCell(value: string): Cell {
  const bytes = Buffer.from(value, 'utf8')
  if (bytes.length > 8192) invalid()
  const count = 1 + Math.ceil(Math.max(0, bytes.length - 123) / 125)
  let next: Cell | undefined
  for (let i = count - 1; i >= 0; i--) {
    const start = i === 0 ? 0 : 123 + (i - 1) * 125
    const chunk = bytes.subarray(start, start + (i === 0 ? 123 : 125))
    const builder = beginCell()
    if (i === 0) builder.storeUint(tags.text, 16).storeUint(count, 8)
    builder.storeUint(chunk.length, 8).storeBuffer(chunk)
    if (next) builder.storeRef(next)
    next = builder.endCell()
  }
  return next!
}

function encodeRecord(kind: Exclude<RecordKind, 'unknown'>, value: string): Cell {
  if (kind === 'text') return textCell(value)
  if (kind === 'messenger') {
    if (!/^[A-Za-z0-9_-]{43}$/.test(value) || Buffer.from(value, 'base64url').toString('base64url') !== value) invalid()
    return textCell(value)
  }
  const format = kind === 'siteStorage' || kind === 'storageBag' ? 'storage' : kind
  const builder = beginCell().storeUint(tags[format], 16)
  if (format === 'adnl' || format === 'storage') {
    if (!/^[0-9a-fA-F]{64}$/.test(value)) invalid()
    builder.storeBuffer(Buffer.from(value, 'hex'))
  } else {
    let address: Address
    try {
      address = parseMainnetAddress(value)
    } catch {
      invalid()
    }
    builder.storeAddress(address)
  }
  if (kind === 'wallet' || kind === 'adnl') builder.storeUint(0, 8)
  return builder.endCell()
}

function changeRecord(key: string, value?: Cell) {
  const body = beginCell().storeUint(0x4eb1f0f9, 32).storeBuffer(randomBytes(8)).storeBuffer(Buffer.from(key, 'hex'))
  if (value) body.storeRef(value)
  return body.endCell().toBoc().toString('base64')
}

function reviewField(kind: RecordKind, name: string) {
  if (kind === 'adnl') return 'site (ADNL)'
  if (kind === 'siteStorage') return 'site (TON Storage)'
  if (kind === 'storageBag') return 'storage'
  return kind === 'text' ? name : kind
}

function recordChange(info: Info, action: RecordAction) {
  if (action.op === 'delete') {
    const record = info.records.find((r) => r.key === action.key)
    if (!record || record.kind === 'unknown') invalid()
    return { key: record.key, field: reviewField(record.kind, record.key) }
  }
  const { kind, value } = action
  let key: string
  if (kind === 'text') {
    if (action.key) {
      if (action.category || !info.records.some((r) => r.key === action.key && r.kind === 'text')) invalid()
      key = action.key
    } else {
      if (!action.category || !/^[A-Za-z0-9_.-]{1,126}$/.test(action.category)) invalid()
      key = category(action.category)
      if (info.records.some((r) => r.key === key)) invalid()
    }
    if (Object.values(keys).includes(key)) invalid()
  } else {
    key = kind === 'adnl' || kind === 'siteStorage' ? keys.site : keys[kind]
    if (action.category || (action.key && action.key !== key)) invalid()
  }
  const existing = info.records.find((r) => r.key === key)
  if (existing?.kind === 'unknown') invalid()
  const cell = encodeRecord(kind, value)
  const record = decodeRecord(key, cell)
  if (record.kind !== kind || (existing?.kind === kind && existing.value === record.value)) invalid()
  return { key, field: reviewField(kind, action.category ?? key), cell, value: record.value }
}

export async function prepareDnsAction(
  bridge: Reader & Partial<DnsBridge>,
  address: string,
  owner: string,
  revision: string,
  action: DnsAction,
  assertCurrent: () => void,
  encrypt?: (recipient: string, comment: string) => Promise<Cell>
) {
  const target = parseMainnetAddress(address).toString()
  const sender = parseMainnetAddress(owner)
  const raw = sender.toRawString()
  const read = async () => {
    assertCurrent()
    const info = await readNftDns(bridge, target)
    assertCurrent()
    const won = info.winner === raw
    if (
      info.revision !== revision ||
      (!won && (!info.available || info.owner !== raw)) ||
      (action.op === 'claim' && (!won || info.name !== action.name)) ||
      (action.op === 'renew' && (won || info.renewAt !== action.expectedDate))
    )
      throw new WalletEngineError('DNS_CHANGED', 'Name changed or unavailable')
    let shortfall = 0n
    if (won && (action.op === 'claim' || action.op === 'transfer')) {
      if (!bridge.getAccountInformation) invalid()
      const account = await bridge.getAccountInformation(target)
      assertCurrent()
      if (account.status !== 'active') throw new WalletEngineError('DNS_CHANGED', 'Domain is not active')
      const balance = BigInt(account.balance)
      if (balance < 0n) invalid()
      if (balance < 1_000_000_000n) shortfall = 1_000_000_000n - balance
    }
    return { info, shortfall }
  }
  const { info, shortfall } = await read()
  const plan = await buildDnsAction(info, target, sender, action, assertCurrent, encrypt)
  const message = { ...plan.message, amount: (BigInt(plan.message.amount) + shortfall).toString() }
  if (info.winner) {
    if (!bridge.emulateTransaction) invalid()
    const simulation = await simulateDnsMessage(
      { emulateTransaction: bridge.emulateTransaction.bind(bridge) },
      sender,
      target,
      message.amount,
      Cell.fromBase64(message.payload)
    )
    assertCurrent()
    if (!simulation.success) throw new WalletEngineError('DNS_CHANGED', 'Auction finalization simulation failed')
  }
  return {
    ...plan,
    message,
    check: async () => {
      const next = await read()
      if (next.info.winner !== info.winner || next.info.name !== info.name || next.shortfall !== shortfall)
        throw new WalletEngineError('DNS_CHANGED', 'Domain or auction changed')
    },
  }
}

async function buildDnsAction(
  info: Info,
  target: string,
  sender: Address,
  action: DnsAction,
  assertCurrent: () => void,
  encrypt?: (recipient: string, comment: string) => Promise<Cell>
) {
  const name = info.name
  const owner = sender.toRawString()
  if (action.op === 'claim') {
    const body = beginCell()
      .storeUint(0x5fcc3d14, 32)
      .storeBuffer(randomBytes(8))
      .storeAddress(sender)
      .storeAddress(null)
      .storeMaybeRef(null)
      .storeCoins(0)
      .storeBit(false)
      .endCell()
    const review: DnsReview = { operation: 'claim', name, value: sender.toString({ bounceable: false }) }
    return {
      review,
      message: { address: target, amount: '3000000', payload: body.toBoc().toString('base64') },
      confirmed: (next: Info) => next.owner === owner && next.available && next.revision === info.revision,
    }
  }
  if (action.op === 'transfer') {
    let recipient: Address
    try {
      recipient = parseMainnetAddress(action.recipient)
    } catch {
      invalid()
    }
    if (recipient.workChain !== 0 || recipient.toRawString() === owner || recipient.equals(parseMainnetAddress(target)))
      invalid()
    const newOwner = recipient.toString({ bounceable: false })
    const comment = normalizeComment(action.comment)
    let payload: Cell | undefined
    if (comment) {
      if (action.encrypted) {
        if (!encrypt) throw new WalletEngineError('ENCRYPTED_COMMENT_UNAVAILABLE', 'Cannot encrypt comment')
        payload = await encrypt(newOwner, comment)
        assertCurrent()
      } else payload = encodeCommentBody(comment)
    }
    const message = buildAssetTransferMessage(
      { type: 'nft', nftAddress: target, newOwner, forwardPayload: payload?.toBoc().toString('base64') },
      sender,
      parseMainnetAddress(target)
    )
    const review: DnsReview = { name, operation: 'transfer', value: newOwner }
    return { review, message, confirmed: (next: Info) => next.owner === recipient.toRawString() }
  }
  if (action.op === 'renew') {
    const zero = '0'.repeat(64)
    if (info.kind !== 'ton' || !info.renewAt || info.records.some((r) => r.key === zero)) invalid()
    const review: DnsReview = { name, operation: 'renew' }
    return {
      review,
      message: { address: target, amount: '15000000', payload: changeRecord(zero) },
      confirmed: (next: Info) =>
        next.owner === owner &&
        next.revision === info.revision &&
        next.renewAt !== null &&
        next.renewAt > action.expectedDate,
    }
  }
  const { key, field, cell, value } = recordChange(info, action)
  const review: DnsReview = { name, operation: action.op, field, value }
  return {
    review,
    message: { address: target, amount: '50000000', payload: changeRecord(key, cell) },
    confirmed: (next: Info) =>
      next.owner === owner &&
      (cell
        ? next.records.some((r) => r.key === key && r.value === value && action.op === 'set' && r.kind === action.kind)
        : !next.records.some((r) => r.key === key)),
  }
}

type DnsBridge = Pick<WalletBridgePort, 'runMethod' | 'getAccountInformation' | 'emulateTransaction'>
type Listing = {
  state: 'available' | 'taken' | 'auction' | 'expired' | 'reserved'
  item: string
  owner?: string
  minimum?: string
  highest?: string
  bidder?: string
  end?: number
  duration?: number
}

function auctionLabel(domain: string) {
  if (!/^[a-z0-9][a-z0-9-]{2,124}[a-z0-9]\.ton$/.test(domain)) throw new Error('Invalid .ton name')
  return domain.slice(0, -4)
}

async function simulateDnsMessage(
  bridge: Pick<DnsBridge, 'emulateTransaction'>,
  source: Address,
  destination: string,
  amount: string,
  body: Cell
) {
  const msg = beginCell()
    .store(
      storeMessage({
        info: {
          type: 'internal',
          ihrDisabled: true,
          bounce: true,
          bounced: false,
          src: source,
          dest: Address.parse(destination),
          value: { coins: BigInt(amount) },
          ihrFee: 0n,
          forwardFee: 0n,
          createdLt: 0n,
          createdAt: Math.floor(Date.now() / 1000),
        },
        body,
      })
    )
    .endCell()
  return bridge.emulateTransaction(destination, msg.toBoc().toString('base64'))
}

function domainIndex(label: string) {
  return BigInt('0x' + beginCell().storeBuffer(Buffer.from(label)).endCell().hash().toString('hex'))
}

async function domainItem(bridge: Reader, label: string) {
  const index = domainIndex(label)
  const [target] = stack(await bridge.runMethod(collections.ton, 'get_nft_address_by_index', [index.toString()]))
  const item = stackAddress(target).toString()
  return { item, index }
}

export function auctionHistoryFields(
  direction: 'send' | 'receive',
  address?: string | null,
  body?: string | null,
  localBid = false
) {
  if (!address || !body || body.length > 1024) return {}
  try {
    if (direction === 'receive') {
      const slice = Cell.fromBase64(body).beginParse()
      if (slice.remainingBits === 96 && slice.remainingRefs === 0 && slice.loadUint(32) === 0x557cea20)
        return { dnsRefundCandidate: true }
    } else if (localBid || dnsCollection(address) === 'ton') {
      const label = decodeCommentBody(body)
      if (label && /^[a-z0-9][a-z0-9-]{2,124}[a-z0-9]$/.test(label)) return { dnsAuctionDomain: label + '.ton' }
    }
  } catch {
    return {}
  }
  return {}
}

async function refundDomain(bridge: Reader, address: string) {
  try {
    const source = parseMainnetAddress(address).toString()
    const [value] = stack(await bridge.runMethod(source, 'get_domain'))
    const label = asCell(value).beginParse().loadStringTail()
    const domain = label + '.ton'
    const { item } = await domainItem(bridge, auctionLabel(domain))
    return item === source ? domain : undefined
  } catch {
    return undefined
  }
}

export async function resolveAuctionRefunds(
  bridge: Reader | null,
  history: WalletTransaction[],
  cached: WalletTransaction[]
) {
  if (!bridge || !history.some((tx) => tx.dnsRefundCandidate)) return history
  const known = new Map(
    cached
      .filter((tx) => tx.type === 'receive' && tx.hash && tx.dnsAuctionDomain)
      .map((tx) => [tx.hash, tx.dnsAuctionDomain])
  )
  const lookups = new Map<string, Promise<string | undefined>>()
  return Promise.all(
    history.map(async (tx) => {
      if (tx.type !== 'receive' || !tx.dnsRefundCandidate) return tx
      const entry = { ...tx }
      delete entry.dnsRefundCandidate
      const previous = tx.hash && known.get(tx.hash)
      if (previous) return { ...entry, dnsAuctionDomain: previous }
      const lookup = lookups.get(tx.address) ?? refundDomain(bridge, tx.address)
      lookups.set(tx.address, lookup)
      const domain = await lookup
      return domain ? { ...entry, dnsAuctionDomain: domain } : entry
    })
  )
}

export async function lookupTonName(bridge: DnsBridge, domain: string): Promise<Listing> {
  const label = auctionLabel(domain)
  const { item, index } = await domainItem(bridge, label)
  const { status } = await bridge.getAccountInformation(item)
  if (status === 'frozen') return { state: 'reserved', item }
  if (status === 'uninit') {
    const price = [100, 50, 40, 30, 20, 10, 5][label.length - 4] ?? 1
    const minimum = String(BigInt(price) * 1_000_000_000n)
    const check = await simulateDnsMessage(
      bridge,
      Address.parse(item),
      collections.ton,
      minimum,
      encodeCommentBody(label)
    )
    if (check.exit_code === 205) return { state: 'reserved', item }
    if (!check.success) throw new Error('Could not verify registration')
    return { state: 'available', item, minimum, duration: 3600 }
  }
  const run = async (method: string) => stack(await bridge.runMethod(item, method))
  const [[init, id, collection, owner], [bidder, amount, until], [last]] = await Promise.all([
    run('get_nft_data'),
    run('get_auction_info'),
    run('get_last_fill_up_time'),
  ])
  if (
    stackInteger(init) !== -1n ||
    stackInteger(id) !== index ||
    stackAddress(collection).toString() !== collections.ton
  )
    throw new Error('Invalid domain contract')
  const end = Number(stackInteger(until))
  const now = Math.floor(Date.now() / 1000)
  if (!Number.isSafeInteger(end) || end < 0) throw new Error('Invalid auction time')
  if (end > 0 && now <= end) {
    const highest = stackInteger(amount)
    if (highest <= 0n) throw new Error('Invalid bid')
    const auction = {
      item,
      bidder: stackAddress(bidder).toString({ bounceable: false }),
      highest: highest.toString(),
      end,
    }
    return { ...auction, state: 'auction', minimum: ((highest * 105n) / 100n).toString() }
  }
  const expires = Number(stackInteger(last)) + 31622400
  if (!Number.isSafeInteger(expires) || expires <= 31622400) throw new Error('Invalid renewal date')
  return {
    state: expires < now ? 'expired' : 'taken',
    owner: stackAddress(end > 0 ? bidder : owner).toString({ bounceable: false }),
    item,
    end: expires,
  }
}

export async function prepareTonBid(
  bridge: DnsBridge,
  domain: string,
  amount: string,
  owner: string,
  expected: { state: 'available' | 'auction'; minimum: string; end?: number }
) {
  const label = auctionLabel(domain)
  const verify = async () => {
    const listing = await lookupTonName(bridge, domain)
    if (
      (listing.bidder && parseMainnetAddress(listing.bidder).equals(parseMainnetAddress(owner))) ||
      listing.state !== expected.state ||
      listing.minimum !== expected.minimum ||
      listing.end !== expected.end ||
      BigInt(amount) < BigInt(expected.minimum) ||
      (listing.end !== undefined && listing.end <= Date.now() / 1000 + 5)
    )
      throw new WalletEngineError('DNS_CHANGED', 'Auction changed')
    return listing
  }
  const listing = await verify()
  const address = listing.state === 'available' ? collections.ton : listing.item
  const body = encodeCommentBody(label)
  const check = await simulateDnsMessage(bridge, parseMainnetAddress(owner), address, amount, body)
  if (!check.success) throw new WalletEngineError('DNS_CHANGED', 'Bid rejected')
  return {
    message: { address, amount, payload: body.toBoc().toString('base64'), bounce: true },
    recheck: async () => {
      if ((await verify()).item !== listing.item) throw new WalletEngineError('DNS_CHANGED', 'Domain changed')
    },
  }
}
