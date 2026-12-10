import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { Address, Cell, contractAddress, Dictionary, loadTransaction } from '@ton/core'
import WebSocket from 'ws'
import { z } from 'zod'

// The same PoolV1 and PoolV2 code cells accepted by the wallet.
export const DEDUST_V2_CODE_HASHES = new Set([
  '3997a5c1ee8923e93cf3a6a98ea3ef9482c64dd8aea2ba8365689e14d99c760d',
  '5851780d2386e989b9ab956da7cec5c69a667b9e525f628dcba5eb02c1ee0367',
])

const ShardBlock = z.object({
  workchain: z.literal(0),
  shard: z.string().regex(/^[\da-f]{16}$/),
  seqno: z.number().int().positive(),
  root_hash: z
    .string()
    .regex(/^[\da-f]{64}$/)
    .optional(),
})
const RawAddress = z.string().regex(/^0:[\da-f]{64}$/)
const Timestamp = z.number().int().nonnegative()
const Index = z.object({
  version: z.literal(1),
  since: Timestamp,
  pending: z.array(ShardBlock),
  covered: z.record(z.string(), z.array(z.tuple([z.number().int().positive(), z.number().int().positive()]))),
  pools: z.record(RawAddress, z.object({ jetton: RawAddress, deployedAt: Timestamp, block: ShardBlock })),
})

export async function withBridge(port, run) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid local bridge port')
  const socket = new WebSocket(`ws://127.0.0.1:${port}`, { handshakeTimeout: 10_000, maxPayload: 32 * 1024 * 1024 })
  const pending = new Map()
  let nextId = 0
  function rejectPending(error) {
    for (const entry of pending.values()) entry.reject(error)
  }
  socket.on('error', rejectPending)
  socket.on('close', () => rejectPending(new Error('Bridge disconnected')))
  socket.on('message', (data) => {
    let message
    try {
      message = JSON.parse(data.toString())
    } catch {
      rejectPending(new Error('Invalid bridge reply'))
      return
    }
    const entry = pending.get(message.id)
    if (!entry) return
    if (message.error) entry.reject(new Error(message.error.message))
    else entry.resolve(message.result)
  })

  try {
    await new Promise((ready, fail) => {
      socket.once('open', ready)
      socket.once('error', fail)
    })
    return await run((method, params = {}) => {
      return new Promise((resolve, reject) => {
        const id = String(++nextId)
        const timer = setTimeout(() => finish(reject, new Error(`${method} timed out`)), 10_000)
        function finish(callback, result) {
          clearTimeout(timer)
          pending.delete(id)
          callback(result)
        }
        pending.set(id, { resolve: (r) => finish(resolve, r), reject: (e) => finish(reject, e) })
        socket.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }), (error) => {
          if (error) finish(reject, error)
        })
      })
    })
  } finally {
    socket.close()
  }
}

const shardHex = (shard) => shard.toString(16).padStart(16, '0')
const blockKey = ({ shard, seqno }) => `${shard}:${seqno}`

function readParents(info, shard, afterSplit, afterMerge) {
  const delimiter = shard & -shard
  const reference = info.loadRef().beginParse()
  function readRef(source, parentShard) {
    source.skip(64)
    return ShardBlock.parse({
      workchain: 0,
      shard: shardHex(parentShard),
      seqno: source.loadUint(32),
      root_hash: source.loadBuffer(32).toString('hex'),
    })
  }
  if (afterMerge) {
    return [
      readRef(reference.loadRef().beginParse(), shard - delimiter / 2n),
      readRef(reference.loadRef().beginParse(), shard + delimiter / 2n),
    ]
  }
  return [readRef(reference, afterSplit ? (shard - delimiter) | (delimiter << 1n) : shard)]
}

// HashmapAug stores the currency augmentation before the value in each leaf.
function withCurrencyAugmentation(parse) {
  return {
    parse(source) {
      source.loadCoins()
      source.loadMaybeRef()
      return parse(source)
    },
    serialize() {
      throw new Error('This dictionary is read-only')
    },
  }
}

const TransactionValue = withCurrencyAugmentation((source) => source.loadRef())
const AccountBlockValue = withCurrencyAugmentation((source) => {
  if (source.loadUint(4) !== 5) throw new Error('Invalid AccountBlock')
  source.skip(256)
  return source.loadDictDirect(Dictionary.Keys.BigUint(64), TransactionValue)
})

export function readDedustConfig(data) {
  const config = data.beginParse().loadRef().beginParse()
  const x = config.loadAddressAny()
  const y = config.loadAddressAny()
  const jetton = x === null && Address.isAddress(y) ? y : y === null && Address.isAddress(x) ? x : null
  config.loadAddressAny()
  const baseFee = config.loadUint(16)
  config.skip(16)
  config.loadMaybeRef()
  config.loadMaybeRef()
  const feeIn = config.loadUint(2)
  return { jetton, nativeFirst: x === null, baseFee, feeIn }
}

function readDeployments(blockExtra) {
  blockExtra.loadRef()
  blockExtra.loadRef()
  const accountBlocks = blockExtra.loadRef().beginParse()
  const accounts = accountBlocks.loadDict(Dictionary.Keys.BigUint(256), AccountBlockValue)
  const deployments = []
  for (const [account, transactions] of accounts) {
    for (const [, cell] of transactions) {
      // Only successful account activations can introduce new pools.
      const status = cell.beginParse().skip(4 + 256 + 64 + 256 + 64 + 32 + 15)
      const oldStatus = status.loadUint(2)
      const newStatus = status.loadUint(2)
      if (oldStatus === 2 || newStatus !== 2) continue
      const tx = loadTransaction(cell.beginParse())
      const init = tx.inMessage?.init
      if (!init?.code || !init.data || !DEDUST_V2_CODE_HASHES.has(init.code.hash().toString('hex'))) continue
      const pool = contractAddress(0, init)
      if (BigInt(`0x${pool.hash.toString('hex')}`) !== account) throw new Error('Pool deployment address mismatch')
      const { jetton } = readDedustConfig(init.data)
      if (jetton?.workChain === 0) deployments.push({ pool: pool.toRawString(), jetton: jetton.toRawString() })
    }
  }
  return deployments
}

export function readIndexBlock(block, boc, since) {
  const cell = Cell.fromBase64(boc)
  const root_hash = cell.hash().toString('hex')
  if (block.root_hash && block.root_hash !== root_hash) throw new Error(`Block hash mismatch at ${blockKey(block)}`)
  const root = cell.beginParse()
  if (root.loadUint(32) !== 0x11ef55aa || root.loadInt(32) !== -239) throw new Error('Expected a TON mainnet block')
  const info = root.loadRef().beginParse()
  if (info.loadUint(32) !== 0x9bc7a987) throw new Error('Invalid BlockInfo')

  info.skip(32)
  const notMaster = info.loadBit()
  const afterMerge = info.loadBit()
  info.skip(1)
  const afterSplit = info.loadBit()
  info.skip(12)
  const seqno = info.loadUint(32)
  info.skip(32)
  if (info.loadUint(2) !== 0) throw new Error('Invalid ShardIdent')
  const prefixLength = info.loadUint(6)
  const workchain = info.loadInt(32)
  const shard = info.loadUintBig(64) | (1n << BigInt(63 - prefixLength))
  const timestamp = info.loadUint(32)
  if (!notMaster || workchain !== 0 || seqno !== block.seqno || shardHex(shard) !== block.shard)
    throw new Error(`Block identity mismatch at ${blockKey(block)}`)

  if (timestamp < since) return { timestamp, root_hash, parents: [], deployments: [] }
  info.loadRef() // Masterchain reference
  const parents = seqno > 1 ? readParents(info, shard, afterSplit, afterMerge) : []
  if (parents.some((parent) => parent.seqno >= seqno)) throw new Error('Invalid shard predecessor')
  root.loadRef()
  root.loadRef()
  const deployments = readDeployments(root.loadRef().beginParse())
  return { timestamp, root_hash, parents, deployments }
}

const isCovered = (index, { shard, seqno }) =>
  (index.covered[shard] ?? []).some(([first, last]) => first <= seqno && seqno <= last)

function cover(index, { shard, seqno }) {
  const intervals = [...(index.covered[shard] ?? []), [seqno, seqno]].sort(([a], [b]) => a - b)
  const merged = []
  for (const [first, last] of intervals) {
    const previous = merged.at(-1)
    if (previous && first <= previous[1] + 1) previous[1] = Math.max(previous[1], last)
    else merged.push([first, last])
  }
  index.covered[shard] = merged
}

export async function readPoolIndex(path) {
  return Index.parse(JSON.parse(await readFile(path, 'utf8')))
}

async function saveIndex(path, index) {
  const temporary = `${path}.${randomUUID()}`
  try {
    await writeFile(temporary, JSON.stringify(index), { flag: 'wx', mode: 0o600 })
    await rename(temporary, path)
  } finally {
    await rm(temporary, { force: true })
  }
}

async function syncIndex(rpc, path, since, limit, anchor, signal) {
  let index
  try {
    index = await readPoolIndex(path)
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    if (since === undefined) throw new Error('Pass --since YYYY-MM-DD when creating an index')
    index = { version: 1, since, pending: [], covered: {}, pools: {} }
  }
  if (since !== undefined && index.since !== since) throw new Error('The existing index uses another starting date')

  const heads = anchor
    ? [ShardBlock.parse(await rpc('lite.lookupBlock', anchor))]
    : z
        .object({ shards: z.array(z.object({ workchain: z.number() }).loose()) })
        .parse(await rpc('lite.getShards'))
        .shards.filter((head) => head.workchain === 0)
        .map((head) => ShardBlock.parse(head))
  if (!heads.length) throw new Error('No TON workchain shards available')
  const pending = new Map()
  function enqueue(block) {
    if (isCovered(index, block)) return
    const key = blockKey(block)
    const existing = pending.get(key)
    if (existing?.root_hash && block.root_hash && existing.root_hash !== block.root_hash)
      throw new Error(`Conflicting chain references at ${key}`)
    if (!existing?.root_hash) pending.set(key, block)
  }
  const start = anchor ? [...heads, ...index.pending] : [...index.pending, ...heads]
  for (const block of start) enqueue(block)

  let processed = 0
  while (pending.size && processed < limit) {
    signal.throwIfAborted()
    const [key, block] = pending.entries().next().value
    const result = await rpc('lite.getBlockData', { workchain: 0, shard: block.shard, seqno: block.seqno })
    const decoded = readIndexBlock(block, z.string().parse(result.boc), index.since)
    for (const entry of decoded.deployments) {
      index.pools[entry.pool] = {
        jetton: entry.jetton,
        deployedAt: decoded.timestamp,
        block: { ...block, root_hash: decoded.root_hash },
      }
    }
    for (const parent of decoded.parents) enqueue(parent)
    pending.delete(key)
    cover(index, block)
    index.pending = [...pending.values()]
    await saveIndex(path, index)
    processed++
  }
  return { processed, poolCount: Object.keys(index.pools).length, pendingBlocks: pending.size }
}

async function main() {
  const { values } = parseArgs({
    options: {
      port: { type: 'string', default: '32287' },
      index: { type: 'string', default: '.cache/dedust-v2-pools.json' },
      since: { type: 'string' },
      blocks: { type: 'string', default: '64' },
      anchor: { type: 'string' },
      help: { type: 'boolean' },
    },
  })
  if (values.help) {
    console.log(
      'node scripts/swap-ton-index.mjs [--port 32287] [--index PATH] [--since YYYY-MM-DD] [--blocks 64] [--anchor SHARD:SEQNO]'
    )
    return
  }
  const limit = Number(values.blocks)
  if (!Number.isInteger(limit) || limit < 1) throw new Error('--blocks must be a positive integer')
  const since = values.since === undefined ? undefined : Date.parse(values.since) / 1_000
  if (since !== undefined && (!/^\d{4}-\d{2}-\d{2}$/.test(values.since) || !Timestamp.safeParse(since).success))
    throw new Error('--since must be a UTC date in YYYY-MM-DD format')
  let anchor
  if (values.anchor !== undefined) {
    const match = /^([\da-f]{16}):(\d+)$/.exec(values.anchor)
    if (!match) throw new Error('--anchor must be a 16-digit hex shard followed by : and its sequence number')
    anchor = ShardBlock.parse({ workchain: 0, shard: match[1], seqno: Number(match[2]) })
  }

  const signal = new AbortController()
  const stop = () => signal.abort(new Error('Indexing interrupted'))
  const path = resolve(values.index)
  const lock = `${path}.lock`
  await mkdir(dirname(path), { recursive: true })
  await writeFile(lock, String(process.pid), { flag: 'wx', mode: 0o600 })
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  try {
    const report = await withBridge(Number(values.port), (rpc) =>
      syncIndex(rpc, path, since, limit, anchor, signal.signal)
    )
    console.log(JSON.stringify(report))
  } finally {
    process.removeListener('SIGINT', stop)
    process.removeListener('SIGTERM', stop)
    await rm(lock, { force: true })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main().catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
}
