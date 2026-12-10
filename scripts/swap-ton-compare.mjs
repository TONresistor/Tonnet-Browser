import { readFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { Address, beginCell, Cell } from '@ton/core'
import { z } from 'zod'
import { DEDUST_V2_CODE_HASHES, readDedustConfig, readPoolIndex, withBridge } from './swap-ton-index.mjs'

const ROUTER_QUOTE_URL = 'https://mainnet.api.dedust.io/v4/router/quote'
const ROUTES = ['dedust', 'dedust_v3', 'stonfi_v1', 'stonfi_v2']
const BPS = 10_000n
const Amount = z.string().regex(/^[1-9]\d{0,36}$/)
const Cases = z.array(z.object({ jetton: z.string(), buy: Amount, sell: Amount })).min(1)
const Stack = z.object({ exit_code: z.union([z.literal(0), z.literal(1)]), stack: z.array(z.string()) })
const Quote = z.object({
  out_amount: Amount,
  in_amount: Amount,
  swap_data: z.object({
    routes: z.tuple([
      z.tuple([
        z.object({
          pool_address: z.string(),
          protocol_slug: z.enum(ROUTES),
          stonfi_extra_details: z
            .object({ router: z.string(), from_router_wallet: z.string(), to_router_wallet: z.string() })
            .nullish(),
        }),
      ]),
    ]),
  }),
})

const addressFromStack = (value) => Cell.fromBase64(value).beginParse().loadAddress()
const sliceArgument = (builder) => ({ type: 'slice', boc: builder.endCell().toBoc().toString('base64') })
const addressArgument = (address) => sliceArgument(beginCell().storeAddress(address))

async function runGetter(rpc, address, method, params = []) {
  return Stack.parse(await rpc('lite.runMethod', { address, method, params })).stack
}

async function referenceQuote(protocol, jetton, buy, amount) {
  const native = 'native'
  const response = await fetch(ROUTER_QUOTE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      in_minter: buy ? native : jetton.toString(),
      out_minter: buy ? jetton.toString() : native,
      amount,
      swap_mode: 'exact_in',
      slippage_bps: 50,
      only_verified_pools: true,
      max_splits: 1,
      max_length: 1,
      protocols: [protocol],
    }),
    redirect: 'error',
    signal: AbortSignal.timeout(8_000),
  })
  if (!response.ok) throw new Error(`Reference quote HTTP ${response.status}`)
  const raw = await response.json()
  if (raw?.out_amount === '0' || raw?.swap_is_possible === false) return null
  const quote = Quote.parse(raw)
  const route = quote.swap_data.routes[0][0]
  if (quote.in_amount !== amount || route.protocol_slug !== protocol) throw new Error('Reference route mismatch')
  return { route, amountOut: BigInt(quote.out_amount) }
}

async function quoteDedustV1(rpc, pool, jetton, amount, buy) {
  const argument = beginCell().storeUint(buy ? 0 : 1, 4)
  if (!buy) argument.storeInt(jetton.workChain, 8).storeBuffer(jetton.hash)
  const [outAsset, outAmount] = await runGetter(rpc, pool, 'estimate_swap_out', [sliceArgument(argument), amount])
  const asset = Cell.fromBase64(outAsset).beginParse()
  const tag = asset.loadUint(4)
  const sameAsset = buy
    ? tag === 1 && asset.loadInt(8) === jetton.workChain && asset.loadBuffer(32).equals(jetton.hash)
    : tag === 0
  if (!sameAsset) throw new Error('DeDust pool output asset mismatch')
  return BigInt(outAmount)
}

function constantProduct(input, reserveIn, reserveOut) {
  if (input <= 0n || reserveIn <= 0n || reserveOut <= 0n) return 0n
  return (input * reserveOut) / (reserveIn + input)
}

async function quoteDedustV2(rpc, pool, jetton, amount, buy) {
  const state = await rpc('lite.getAccountState', { address: pool })
  if (
    state.status !== 'active' ||
    !state.code ||
    !state.data ||
    !DEDUST_V2_CODE_HASHES.has(Cell.fromBase64(state.code).hash().toString('hex'))
  )
    throw new Error('Unrecognized DeDust v2 pool')

  // Read configuration and reserves from the same account state.
  const data = Cell.fromBase64(state.data)
  const config = readDedustConfig(data)
  if (!config.jetton?.equals(jetton) || config.feeIn > 2 || BigInt(config.baseFee) >= BPS)
    throw new Error('DeDust v2 pool configuration mismatch')
  const storage = data.beginParse()
  storage.loadRef()
  storage.loadRef()
  storage.loadRef()
  storage.loadMaybeRef()
  if (storage.loadUint(2) !== 2) throw new Error('DeDust v2 pool is not initialized')
  storage.skip(1)
  if (!storage.loadBit()) throw new Error('DeDust v2 swap is disabled')
  storage.loadCoins()
  const reserveX = storage.loadCoins()
  const reserveY = storage.loadCoins()
  const inX = buy === config.nativeFirst
  const reserveIn = inX ? reserveX : reserveY
  const reserveOut = inX ? reserveY : reserveX
  const input = BigInt(amount)
  const fee = BigInt(config.baseFee)

  // The protocol can collect fees from the input or output asset.
  // This estimate is measured against the router and is not used to send swaps.
  const feeOnInput = config.feeIn === 0 || config.feeIn === (inX ? 1 : 2)
  const netInput = feeOnInput ? input - (input * fee) / BPS : input
  const grossOutput = constantProduct(netInput, reserveIn, reserveOut)
  return feeOnInput ? grossOutput : grossOutput - (grossOutput * fee) / BPS
}

async function quoteStonV2(rpc, pool, wallets, amount) {
  const [type, state] = await Promise.all([
    runGetter(rpc, pool, 'get_pool_type'),
    runGetter(rpc, pool, 'get_pool_data'),
  ])
  const poolType = Cell.fromBase64(type[0]).beginParse().loadStringTail()
  if (poolType !== 'constant_product') throw new Error(`STON.fi v2 pool type not yet compared: ${poolType}`)

  const [locked, router, , reserve0, reserve1, wallet0, wallet1, lpFee, protocolFee] = state
  const source = Address.parse(wallets.from_router_wallet)
  const destination = Address.parse(wallets.to_router_wallet)
  const first = addressFromStack(wallet0)
  const second = addressFromStack(wallet1)
  const from0 = first.equals(source)
  if (
    BigInt(locked) !== 0n ||
    !addressFromStack(router).equals(Address.parse(wallets.router)) ||
    !((from0 && second.equals(destination)) || (second.equals(source) && first.equals(destination)))
  )
    throw new Error('STON.fi pool state does not match the quote')

  const fee = BigInt(lpFee)
  const protocol = BigInt(protocolFee)
  if (fee < 0n || fee >= BPS || protocol < 0n || protocol >= BPS) throw new Error('Invalid STON.fi pool fees')
  const reserveIn = BigInt(from0 ? reserve0 : reserve1)
  const reserveOut = BigInt(from0 ? reserve1 : reserve0)
  const input = BigInt(amount) * (BPS - fee)
  const gross = constantProduct(input, reserveIn * BPS, reserveOut)
  return gross - (gross * protocol + BPS - 1n) / BPS
}

async function quoteViaBridge(rpc, route, jetton, amount, buy) {
  const pool = Address.parse(route.pool_address).toString()
  switch (route.protocol_slug) {
    case 'dedust':
      return quoteDedustV1(rpc, pool, jetton, amount, buy)
    case 'dedust_v3':
      return quoteDedustV2(rpc, pool, jetton, amount, buy)
    case 'stonfi_v1':
    case 'stonfi_v2': {
      const wallets = route.stonfi_extra_details
      if (!wallets) throw new Error('Missing STON.fi router wallets')
      if (route.protocol_slug === 'stonfi_v2') return quoteStonV2(rpc, pool, wallets, amount)
      const [output] = await runGetter(rpc, pool, 'get_expected_outputs', [
        amount,
        addressArgument(Address.parse(wallets.from_router_wallet)),
      ])
      return BigInt(output)
    }
  }
}

async function quoteIndexedPools(rpc, pools, jetton, amount, buy, referencePool, referenceOutput) {
  let best
  let unavailable = 0
  for (let offset = 0; offset < pools.length; offset += 4) {
    const results = await Promise.allSettled(
      pools.slice(offset, offset + 4).map(async (pool) => {
        const output =
          pool === referencePool && referenceOutput !== undefined
            ? referenceOutput
            : await quoteDedustV2(rpc, Address.parse(pool).toString(), jetton, amount, buy)
        return { pool, output }
      })
    )
    for (const result of results) {
      if (result.status === 'rejected') unavailable++
      else if (result.value.output > 0n && (!best || result.value.output > best.output)) best = result.value
    }
  }
  return {
    indexedCandidates: pools.length,
    indexedUnavailable: unavailable,
    indexedBestOut: best?.output.toString() ?? null,
    indexedBestIsReference: best ? best.pool === referencePool : undefined,
  }
}

async function compare(rpc, index, item, spec, protocol, buy) {
  const direction = buy ? 'buy' : 'sell'
  const jetton = Address.parse(spec.jetton)
  const result = { case: item, protocol, direction }
  if (jetton.workChain !== 0) throw new Error('Expected a workchain 0 jetton')
  const amount = buy ? spec.buy : spec.sell
  const candidates =
    protocol === 'dedust_v3'
      ? Object.entries(index.pools)
          .filter(([, pool]) => pool.jetton === jetton.toRawString())
          .map(([address]) => address)
      : undefined
  const apiStart = performance.now()
  const reference = await referenceQuote(protocol, jetton, buy, amount)
  const apiMs = Math.round(performance.now() - apiStart)
  if (!reference) {
    const indexedQuote = candidates ? await quoteIndexedPools(rpc, candidates, jetton, amount, buy) : undefined
    return { ...result, status: 'no_reference_route', apiMs, ...indexedQuote }
  }

  const address = Address.parse(reference.route.pool_address).toRawString()
  const indexed = candidates?.includes(address)
  try {
    const chainStart = performance.now()
    const output = await quoteViaBridge(rpc, reference.route, jetton, amount, buy)
    const bridgeMsOnKnownPool = Math.round(performance.now() - chainStart)
    if (output <= 0n) throw new Error('TON returned an empty quote')
    const indexedQuote = candidates
      ? await quoteIndexedPools(rpc, candidates, jetton, amount, buy, address, output)
      : undefined
    return {
      ...result,
      status: 'compared',
      pool: address,
      indexed,
      apiMs,
      bridgeMsOnKnownPool,
      apiOut: reference.amountOut.toString(),
      bridgeOut: output.toString(),
      deltaUnits: (output - reference.amountOut).toString(),
      ...indexedQuote,
    }
  } catch (error) {
    return { ...result, status: 'chain_unavailable', pool: address, indexed, apiMs, error: error.message }
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      port: { type: 'string', default: '32287' },
      index: { type: 'string', default: '.cache/dedust-v2-pools.json' },
      cases: { type: 'string' },
      help: { type: 'boolean' },
    },
  })
  if (values.help) {
    console.log('node scripts/swap-ton-compare.mjs --cases PATH [--port 32287] [--index PATH]')
    console.log('Cases must be a JSON array of { jetton, buy, sell }, with amounts in base units.')
    return
  }
  if (!values.cases) throw new Error('Pass --cases with a JSON array of {jetton,buy,sell} in base units')
  const cases = Cases.parse(JSON.parse(await readFile(values.cases, 'utf8')))
  const index = await readPoolIndex(values.index)
  let compared = 0
  let referenceV2 = 0
  let indexedV2 = 0
  await withBridge(Number(values.port), async (rpc) => {
    for (const [item, spec] of cases.entries()) {
      const reports = await Promise.all(
        ROUTES.flatMap((protocol) =>
          [true, false].map((buy) =>
            compare(rpc, index, item, spec, protocol, buy).catch((error) => ({
              case: item,
              protocol,
              direction: buy ? 'buy' : 'sell',
              status: 'reference_unavailable',
              error: error.message,
            }))
          )
        )
      )
      for (const report of reports) {
        if (report.status === 'compared') compared++
        if (report.protocol === 'dedust_v3' && report.indexed !== undefined) {
          referenceV2++
          if (report.indexed && report.indexedBestOut) indexedV2++
        }
        console.log(JSON.stringify(report))
      }
    }
  })
  console.log(
    JSON.stringify({
      compared,
      referenceV2,
      indexedV2,
      indexSince: new Date(index.since * 1_000).toISOString(),
      pendingIndexBlocks: index.pending.length,
    })
  )
}

await main().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
