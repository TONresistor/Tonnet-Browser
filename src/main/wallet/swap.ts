import { randomBytes, randomUUID } from 'node:crypto'
import { Address, beginCell, Cell, Dictionary, type Slice } from '@ton/core'
import { z } from 'zod'
import type { WalletBridgePort } from '../../wallet-engine'
import {
  MAX_SWAP_GAS_NANO,
  MAX_SWAP_SLIPPAGE_BPS,
  MIN_SWAP_SLIPPAGE_BPS,
  SWAP_PROTOCOLS,
  SWAP_QUOTE_TTL_SECONDS,
  SWAP_ROUTE_LABELS,
  SWAP_ROUTE_PREFERENCES,
  SWAP_SLIPPAGE_BPS,
  type SwapAsset,
  type SwapRoutePreference,
} from '../../shared/wallet-swap'
import { getWalletSwapAssets } from './swap-catalog'

const ROUTER_QUOTE_URL = 'https://mainnet.api.dedust.io/v4/router/quote'
const DEDUST_FACTORY = Address.parse('EQBfBWT7X2BHg9tXAxzhz2aKiNTU1tpt5NsiK0uSDW_YAJ67')
// Pool code cells from the DeDust CPMM v2 SDK PoolV1 and PoolV2 wrappers.
const CPMM_V2_POOL_CODE_HASHES = new Set([
  '3997a5c1ee8923e93cf3a6a98ea3ef9482c64dd8aea2ba8365689e14d99c760d',
  '5851780d2386e989b9ab956da7cec5c69a667b9e525f628dcba5eb02c1ee0367',
])
const STON_V1_ROUTER = Address.parse('EQB3ncyBUTjZUA5EnFKR5_EnOMI9V1tTEAAPaiU71gc4TiUt')
const PTON_V1_MASTER = Address.parse('EQCM3B12QK1e4yZSf8GtBRT0aLMNyEsBc_DhVfRRtOEffLez')
const PTON_V2_MASTER = Address.parse('EQBnGWMCf3-FZZq1W4IWcWiGAc3PHuZ0_H-7sad2oY00o83S')
const STON_ROUTERS = new Set(
  [
    'EQCS4UEa5UaJLzOyyKieqQOQ2P9M-7kXpkO5HnP3Bv250cN3',
    'EQBCtlN7Zy96qx-3yH0Yi4V0SNtQ-8RbhYaNs65MC4Hwfq31',
    'EQACn16m9OrZ-mw186M4NlIpVP8Tb3q6SV9aX8NjSgVfJTo9',
    'EQDQ6j53q21HuZtw6oclm7z4LU2cG6S2OKvpSSMH548d7kJT',
  ].map((address) => Address.parse(address).toRawString())
)
const DEDUST_ROUTER_MARKER = beginCell().storeUint(0x2e1cfa82, 32).endCell()
const Protocol = z.enum(SWAP_PROTOCOLS)
const RoutePreference = z.enum(SWAP_ROUTE_PREFERENCES)
const Units = z.string().regex(/^\d{1,37}$/)
const Route = z.object({
  in_minter: z.string(),
  out_minter: z.string(),
  in_amount: Units,
  out_amount: Units,
  pool_address: z.string(),
  protocol_slug: Protocol,
  is_stable: z.boolean(),
  stonfi_extra_details: z
    .object({ router: z.string(), from_router_wallet: z.string(), to_router_wallet: z.string() })
    .nullable()
    .optional(),
})
const Slippage = z.number().int().min(MIN_SWAP_SLIPPAGE_BPS).max(MAX_SWAP_SLIPPAGE_BPS)
const SwapData = z.object({ slippage_bps: Slippage, routes: z.tuple([z.tuple([Route])]) })
const QuoteResponse = z.object({
  in_amount: Units,
  out_amount: Units,
  swap_data: SwapData,
  display_data: z.tuple([
    z.object({
      network_fee: Units,
      steps: z.tuple([
        z.object({
          in_minter: z.object({ decimals: z.number().int() }),
          out_minter: z.object({ decimals: z.number().int() }),
        }),
      ]),
    }),
  ]),
})
const ExitCode = z.union([z.literal(0), z.literal(1)])
const Stack = z.object({ exit_code: ExitCode, stack: z.array(z.string()) })
const CpmmV2PoolData = z.object({
  exit_code: ExitCode,
  stack: z
    .tuple([z.literal('2'), z.string(), z.literal('-1'), z.string(), z.string(), z.string(), z.string()])
    .rest(z.unknown()),
})

export class WalletSwapError extends Error {
  constructor(
    readonly code: 'SWAP_UNAVAILABLE' | 'SWAP_NO_ROUTE' | 'SWAP_INVALID_ROUTE' | 'SWAP_BALANCE',
    message: string
  ) {
    super(message)
  }
}

async function postQuote(body: object): Promise<unknown> {
  const response = await fetch(ROUTER_QUOTE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(8_000),
  }).catch(() => {
    throw new WalletSwapError('SWAP_UNAVAILABLE', 'DeDust is unavailable. Try again.')
  })
  if (!response.ok) throw new WalletSwapError('SWAP_UNAVAILABLE', 'DeDust could not prepare this swap. Try again.')
  return response.json().catch(() => invalidRoute())
}

function invalidRoute(): never {
  throw new WalletSwapError('SWAP_INVALID_ROUTE', 'The swap route could not be verified.')
}

function noRoute(preference: SwapRoutePreference): never {
  throw new WalletSwapError(
    'SWAP_NO_ROUTE',
    preference === 'auto'
      ? 'No route available for this swap'
      : `No route available on ${SWAP_ROUTE_LABELS[preference]} for this swap`
  )
}

function isKnownRouter(route: z.infer<typeof Route>): boolean {
  if (route.protocol_slug !== 'stonfi_v1' && route.protocol_slug !== 'stonfi_v2') return true
  const address = route.stonfi_extra_details?.router
  if (!address) return false
  const router = Address.parse(address)
  return route.protocol_slug === 'stonfi_v1' ? router.equals(STON_V1_ROUTER) : STON_ROUTERS.has(router.toRawString())
}

const NoRoute = z.union([z.object({ out_amount: z.literal('0') }), z.object({ swap_is_possible: z.literal(false) })])

async function loadDirectQuote(request: object, preference: SwapRoutePreference) {
  let protocols = preference === 'auto' ? Protocol.options : [preference]
  while (protocols.length) {
    const raw = await postQuote({ ...request, protocols })
    if (NoRoute.safeParse(raw).success) noRoute(preference)
    const quote = QuoteResponse.parse(raw)
    const route = quote.swap_data.routes[0][0]
    if (!protocols.includes(route.protocol_slug)) noRoute(preference)
    if (isKnownRouter(route)) return { quote, route }
    if (preference !== 'auto') noRoute(preference)
    protocols = protocols.filter((protocol) => protocol !== route.protocol_slug)
  }
  noRoute(preference)
}

function matchesAsset(value: string, asset: SwapAsset): boolean {
  if (asset.master === 'native') return value === 'native'
  return Address.parse(value.replace(/^jetton:/, '')).equals(Address.parse(asset.master))
}

export async function quoteWalletSwap(
  fromMaster: string,
  toMaster: string,
  decimalAmount: string,
  slippageBps = SWAP_SLIPPAGE_BPS,
  routePreference: SwapRoutePreference = 'auto'
) {
  Slippage.parse(slippageBps)
  RoutePreference.parse(routePreference)
  if ((fromMaster === 'native') === (toMaster === 'native')) invalidRoute()
  const assets = await getWalletSwapAssets()
  const from = assets.find((asset) => asset.master === fromMaster)
  const to = assets.find((asset) => asset.master === toMaster)
  if (!from || !to) invalidRoute()
  const [whole, fraction = ''] = decimalAmount.split('.')
  if (fraction.length > from.decimals) invalidRoute()
  const units = BigInt((whole || '0') + fraction.padEnd(from.decimals, '0'))
  if (units < 1n || units >= 1n << 120n) invalidRoute()
  const amount = units.toString()
  const startedAt = Math.floor(Date.now() / 1_000)
  const request = {
    in_minter: from.master,
    out_minter: to.master,
    amount,
    swap_mode: 'exact_in',
    slippage_bps: slippageBps,
    only_verified_pools: true,
    max_splits: 1,
    max_length: 1,
  }
  const { quote, route } = await loadDirectQuote(request, routePreference)
  const displayRoute = quote.display_data[0]
  const [step] = displayRoute.steps
  const gas = BigInt(displayRoute.network_fee)
  const minReceived = (BigInt(quote.out_amount) * BigInt(10_000 - slippageBps)) / 10_000n
  if (
    quote.swap_data.slippage_bps !== slippageBps ||
    BigInt(quote.in_amount) !== units ||
    step.in_minter.decimals !== from.decimals ||
    step.out_minter.decimals !== to.decimals ||
    route.in_amount !== quote.in_amount ||
    route.out_amount !== quote.out_amount ||
    !matchesAsset(route.in_minter, from) ||
    !matchesAsset(route.out_minter, to) ||
    gas <= 0n ||
    gas > MAX_SWAP_GAS_NANO ||
    minReceived <= 0n ||
    BigInt(quote.out_amount) >= 1n << 120n
  )
    invalidRoute()

  return {
    display: {
      id: randomUUID(),
      from,
      to,
      amount: quote.in_amount,
      receive: quote.out_amount,
      minReceived: minReceived.toString(),
      slippageBps,
      gas: gas.toString(),
      protocol: route.protocol_slug,
      routePreference,
      expiresAt: startedAt + SWAP_QUOTE_TTL_SECONDS,
    },
    route,
  }
}

export type PreparedSwap = Awaited<ReturnType<typeof quoteWalletSwap>>

const MAX_PENDING_QUOTES = 16

export function isQuoteExpired(quote: PreparedSwap): boolean {
  return quote.display.expiresAt * 1_000 <= Date.now()
}

export class SwapQuotes {
  private readonly pending = new Map<string, { quote: PreparedSwap; session: number }>()

  remember(quote: PreparedSwap, session: number): void {
    for (const [id, saved] of this.pending) {
      if (saved.session !== session || isQuoteExpired(saved.quote)) this.pending.delete(id)
    }
    if (this.pending.size >= MAX_PENDING_QUOTES) {
      const oldest = this.pending.keys().next().value
      if (oldest !== undefined) this.pending.delete(oldest)
    }
    this.pending.set(quote.display.id, { quote, session })
  }

  take(id: string, session: number): PreparedSwap | undefined {
    const saved = this.pending.get(id)
    if (!saved) return undefined
    this.pending.delete(id)
    if (saved.session !== session || isQuoteExpired(saved.quote)) return undefined
    return saved.quote
  }
}

type Bridge = Pick<WalletBridgePort, 'runMethod'>
type SwapBridge = Bridge & Pick<WalletBridgePort, 'getAccountInformation'>

const sliceArg = (cell: Cell) => ({ type: 'slice', boc: cell.toBoc().toString('base64') })
const addressArg = (address: Address) => sliceArg(beginCell().storeAddress(address).endCell())

async function getter(bridge: Bridge, contract: Address, name: string, params: unknown[] = []) {
  const result = await bridge.runMethod(contract.toString(), name, params)
  return Stack.parse(result).stack
}

async function getterAddress(bridge: Bridge, contract: Address, name: string, params: unknown[]) {
  const [value] = await getter(bridge, contract, name, params)
  if (!value) invalidRoute()
  return Cell.fromBase64(value).beginParse().loadAddress()
}

const jettonWallet = (bridge: Bridge, master: Address, owner: Address) =>
  getterAddress(bridge, master, 'get_wallet_address', [addressArg(owner)])

async function readJettonBalance(bridge: Bridge, wallet: Address, master: Address, owner: Address) {
  const [balance, walletOwner, walletMaster] = await getter(bridge, wallet, 'get_wallet_data')
  if (!balance || !walletOwner || !walletMaster) invalidRoute()
  requireAddress(Cell.fromBase64(walletOwner).beginParse().loadAddress(), owner)
  requireAddress(Cell.fromBase64(walletMaster).beginParse().loadAddress(), master)
  return Units.parse(balance)
}

export async function getWalletSwapJettonBalance(bridge: SwapBridge, master: string, owner: Address) {
  const { address, isTestOnly } = Address.parseFriendly(master)
  if (isTestOnly || address.workChain !== 0) invalidRoute()
  const wallet = await jettonWallet(bridge, address, owner)
  const state = await bridge.getAccountInformation(wallet.toString())
  if (state.status === 'uninit') return '0'
  if (state.status !== 'active') invalidRoute()
  return readJettonBalance(bridge, wallet, address, owner)
}

function requireAddress(actual: Address | null, expected: Address) {
  if (!actual?.equals(expected)) invalidRoute()
}

function checkDeadline(deadline: bigint, expiresAt: number) {
  const now = BigInt(Math.floor(Date.now() / 1_000))
  if (deadline <= now || deadline > now + 3_660n || deadline < BigInt(expiresAt)) invalidRoute()
}

function checkEmpty(slice: Slice) {
  if (slice.remainingBits !== 0 || slice.remainingRefs !== 0) invalidRoute()
}

function checkDedustPayload(payload: Slice, owner: Address, pool: Address, swap: PreparedSwap) {
  requireAddress(payload.loadAddress(), pool)
  if (payload.loadBit() || payload.loadCoins() !== BigInt(swap.display.minReceived) || payload.loadMaybeRef())
    invalidRoute()
  const params = payload.loadRef().beginParse()
  checkDeadline(params.loadUintBig(32), swap.display.expiresAt)
  const recipient = params.loadMaybeAddress()
  if (recipient) requireAddress(recipient, owner)
  if (params.loadMaybeAddress()) invalidRoute()
  // DeDust Router v2 tags the success and refund notifications with this marker.
  const fulfill = params.loadMaybeRef()
  const reject = params.loadMaybeRef()
  if ((fulfill && !fulfill.equals(DEDUST_ROUTER_MARKER)) || (reject && !reject.equals(DEDUST_ROUTER_MARKER)))
    invalidRoute()
  checkEmpty(params)
  checkEmpty(payload)
}

function checkStonPayload(payload: Slice, owner: Address, outputWallet: Address, swap: PreparedSwap) {
  if (payload.loadUint(32) !== 0x6664de2a) invalidRoute()
  requireAddress(payload.loadAddress(), outputWallet)
  requireAddress(payload.loadAddress(), owner)
  requireAddress(payload.loadAddress(), owner)
  checkDeadline(payload.loadUintBig(64), swap.display.expiresAt)
  const params = payload.loadRef().beginParse()
  if (params.loadCoins() !== BigInt(swap.display.minReceived)) invalidRoute()
  requireAddress(params.loadAddress(), owner)
  if (params.loadCoins() || params.loadMaybeRef() || params.loadCoins() || params.loadMaybeRef()) invalidRoute()
  params.loadUint(16)
  if (params.loadMaybeAddress()) invalidRoute()
  checkEmpty(params)
  checkEmpty(payload)
}

function checkCpmmV2Payload(payload: Slice, owner: Address, swap: PreparedSwap) {
  const payment = payload.loadRef().beginParse()
  if (payment.loadUint(32) !== 0xc442500f || payment.loadCoins() !== BigInt(swap.display.minReceived)) invalidRoute()
  checkDeadline(payment.loadUintBig(40), swap.display.expiresAt)
  if (payment.loadMaybeRef() || payment.loadBit() || payment.loadBit()) invalidRoute()
  checkEmpty(payment)

  const payout = payload.loadRef().beginParse()
  for (let outcome = 0; outcome < 2; outcome++) {
    requireAddress(payout.loadAddress(), owner)
    if (payout.loadCoins() || payout.loadMaybeRef() || payout.loadBit()) invalidRoute()
  }
  requireAddress(payout.loadAddress(), owner)
  checkEmpty(payout)
  checkEmpty(payload)
}

function checkStonV1Payload(payload: Slice, owner: Address, outputWallet: Address, swap: PreparedSwap) {
  if (payload.loadUint(32) !== 0x25938561) invalidRoute()
  requireAddress(payload.loadAddress(), outputWallet)
  if (payload.loadCoins() !== BigInt(swap.display.minReceived)) invalidRoute()
  requireAddress(payload.loadAddress(), owner)
  if (payload.loadBit()) invalidRoute()
  checkEmpty(payload)
}

async function validateCpmmV2Pool(bridge: SwapBridge, pool: Address, jetton: Address) {
  if (pool.workChain !== 0) invalidRoute()
  const account = await bridge.getAccountInformation(pool.toString())
  if (
    account.status !== 'active' ||
    !account.code ||
    !CPMM_V2_POOL_CODE_HASHES.has(Cell.fromBase64(account.code).hash().toString('hex'))
  )
    invalidRoute()

  const [data, tokenWallet] = await Promise.all([
    bridge.runMethod(pool.toString(), 'get_pool_data'),
    jettonWallet(bridge, jetton, pool),
  ])
  const [, , , assetX, assetY, walletsByAssets, assetsByWallets] = CpmmV2PoolData.parse(data).stack
  const x = Cell.fromBase64(assetX).beginParse().loadMaybeAddress()
  const y = Cell.fromBase64(assetY).beginParse().loadMaybeAddress()
  if (!((x === null && y?.equals(jetton)) || (y === null && x?.equals(jetton)))) invalidRoute()

  const keys = Dictionary.Keys.BigUint(256)
  const wallets = Dictionary.loadDirect(keys, Dictionary.Values.Address(), Cell.fromBase64(walletsByAssets))
  requireAddress(wallets.get(BigInt(`0x${jetton.hash.toString('hex')}`)) ?? null, tokenWallet)
  const assets = Dictionary.loadDirect(
    keys,
    {
      parse: (cell) => cell.loadMaybeAddress(),
      serialize: (address, builder) => builder.storeAddress(address),
    },
    Cell.fromBase64(assetsByWallets)
  )
  requireAddress(assets.get(BigInt(`0x${tokenWallet.hash.toString('hex')}`)) ?? null, jetton)
}

async function resolveSwapRoute(bridge: SwapBridge, owner: Address, swap: PreparedSwap) {
  const { display, route } = swap
  const buysJetton = display.from.master === 'native'
  const jetton = Address.parse((buysJetton ? display.to : display.from).master)
  const jettonAsset = sliceArg(
    beginCell().storeUint(1, 4).storeInt(jetton.workChain, 8).storeBuffer(jetton.hash).endCell()
  )
  const nativeAsset = sliceArg(beginCell().storeUint(0, 4).endCell())
  const quotedPool = Address.parse(route.pool_address)
  const sourceWallet = buysJetton ? null : await jettonWallet(bridge, jetton, owner)
  if (sourceWallet) {
    const balance = await readJettonBalance(bridge, sourceWallet, jetton, owner)
    if (BigInt(balance) < BigInt(display.amount))
      throw new WalletSwapError('SWAP_BALANCE', 'Insufficient jetton balance.')
  }

  if (route.protocol_slug === 'dedust') {
    const [vault, pool] = await Promise.all([
      getterAddress(bridge, DEDUST_FACTORY, 'get_vault_address', [buysJetton ? nativeAsset : jettonAsset]),
      getterAddress(bridge, DEDUST_FACTORY, 'get_pool_address', [
        route.is_stable ? '1' : '0',
        nativeAsset,
        jettonAsset,
      ]),
    ])
    requireAddress(quotedPool, pool)
    return { destination: sourceWallet ?? vault, swapTarget: vault, pool, outputWallet: null }
  }

  if (route.protocol_slug === 'dedust_v3') {
    await validateCpmmV2Pool(bridge, quotedPool, jetton)
    return { destination: sourceWallet ?? quotedPool, swapTarget: quotedPool, pool: quotedPool, outputWallet: null }
  }

  const details = route.stonfi_extra_details
  if (!details) invalidRoute()
  const router = Address.parse(details.router)
  if (!isKnownRouter(route)) invalidRoute()
  const ptonMaster = route.protocol_slug === 'stonfi_v1' ? PTON_V1_MASTER : PTON_V2_MASTER
  const [ptonWallet, tokenWallet] = await Promise.all([
    jettonWallet(bridge, ptonMaster, router),
    jettonWallet(bridge, jetton, router),
  ])
  const inputWallet = buysJetton ? ptonWallet : tokenWallet
  const outputWallet = buysJetton ? tokenWallet : ptonWallet
  requireAddress(Address.parse(details.from_router_wallet), inputWallet)
  requireAddress(Address.parse(details.to_router_wallet), outputWallet)
  const pool = await getterAddress(bridge, router, 'get_pool_address', [
    addressArg(inputWallet),
    addressArg(outputWallet),
  ])
  requireAddress(quotedPool, pool)
  return { destination: sourceWallet ?? inputWallet, swapTarget: router, pool, outputWallet }
}

type ResolvedSwapRoute = Awaited<ReturnType<typeof resolveSwapRoute>>

// Keep the jetton wallet gas margin and forward value used by each direct route.
const JETTON_SWAP_GAS: Record<PreparedSwap['display']['protocol'], { quoteOverhead: bigint; walletGas: bigint }> = {
  dedust: { quoteOverhead: 0n, walletGas: 50_000_000n },
  dedust_v3: { quoteOverhead: 0n, walletGas: 50_000_000n },
  stonfi_v1: { quoteOverhead: 50_000_000n, walletGas: 45_000_000n },
  stonfi_v2: { quoteOverhead: 0n, walletGas: 60_000_000n },
}

function createSwapMessage(route: ResolvedSwapRoute, owner: Address, swap: PreparedSwap) {
  const { display } = swap
  const protocol = display.protocol
  const buysJetton = display.from.master === 'native'
  const amount = BigInt(display.amount)
  const minimum = BigInt(display.minReceived)
  const deadline = Math.floor(Date.now() / 1_000) + 3_600
  const queryId = randomBytes(8).readBigUInt64BE()
  const gas = JETTON_SWAP_GAS[protocol]
  const attachedGas = BigInt(display.gas) - (buysJetton ? 0n : gas.quoteOverhead)
  const forwardGas = attachedGas - (buysJetton ? 0n : gas.walletGas)
  if (forwardGas <= 0n) invalidRoute()

  const payload = beginCell()
  if (protocol === 'dedust') {
    payload
      .storeAddress(route.pool)
      .storeBit(false)
      .storeCoins(minimum)
      .storeMaybeRef(null)
      .storeRef(
        beginCell()
          .storeUint(deadline, 32)
          .storeAddress(null)
          .storeAddress(null)
          .storeMaybeRef(DEDUST_ROUTER_MARKER)
          .storeMaybeRef(DEDUST_ROUTER_MARKER)
      )
  } else if (protocol === 'dedust_v3') {
    const payout = beginCell()
    for (let outcome = 0; outcome < 2; outcome++) {
      payout.storeAddress(owner).storeCoins(0).storeMaybeRef(null).storeBit(false)
    }
    payout.storeAddress(owner)
    payload
      .storeRef(beginCell().storeUint(0xc442500f, 32).storeCoins(minimum).storeUint(deadline, 40).storeUint(0, 3))
      .storeRef(payout)
  } else {
    if (!route.outputWallet) invalidRoute()
    if (protocol === 'stonfi_v1') {
      payload
        .storeUint(0x25938561, 32)
        .storeAddress(route.outputWallet)
        .storeCoins(minimum)
        .storeAddress(owner)
        .storeBit(false)
    } else {
      payload
        .storeUint(0x6664de2a, 32)
        .storeAddress(route.outputWallet)
        .storeAddress(owner)
        .storeAddress(owner)
        .storeUint(deadline, 64)
        .storeRef(
          beginCell()
            .storeCoins(minimum)
            .storeAddress(owner)
            .storeCoins(0)
            .storeMaybeRef(null)
            .storeCoins(0)
            .storeMaybeRef(null)
            .storeUint(0, 16)
            .storeAddress(null)
        )
    }
  }

  const body = beginCell()
  if (!buysJetton || protocol === 'stonfi_v1') {
    const forwarded =
      protocol === 'dedust' || protocol === 'dedust_v3'
        ? beginCell()
            .storeUint(protocol === 'dedust' ? 0xe3a0d482 : 0xcbc33949, 32)
            .storeBuilder(payload)
        : payload
    body
      .storeUint(0x0f8a7ea5, 32)
      .storeUint(queryId, 64)
      .storeCoins(amount)
      .storeAddress(route.swapTarget)
      .storeAddress(owner)
      .storeMaybeRef(null)
      .storeCoins(forwardGas)
      .storeMaybeRef(forwarded)
  } else if (protocol === 'stonfi_v2') {
    body.storeUint(0x01f3835d, 32).storeUint(queryId, 64).storeCoins(amount).storeAddress(owner).storeMaybeRef(payload)
  } else {
    body
      .storeUint(protocol === 'dedust' ? 0xea06185d : 0xa5a7cbf8, 32)
      .storeUint(queryId, 64)
      .storeCoins(amount)
      .storeBuilder(payload)
  }

  return {
    address: route.destination.toString({ bounceable: true }),
    amount: (attachedGas + (buysJetton ? amount : 0n)).toString(),
    payload: body.endCell().toBoc().toString('base64'),
  }
}

function verifySwapMessage(
  message: ReturnType<typeof createSwapMessage>,
  route: ResolvedSwapRoute,
  owner: Address,
  swap: PreparedSwap
) {
  const { display } = swap
  requireAddress(Address.parse(message.address), route.destination)
  const buysJetton = display.from.master === 'native'
  const protocol = swap.route.protocol_slug
  const gasBudget = BigInt(display.gas)
  const attachedGas = BigInt(message.amount) - (buysJetton ? BigInt(display.amount) : 0n)
  // The aggregator can advertise a larger gas budget than the built STON.fi v1 message uses.
  if (attachedGas <= 0n || (protocol === 'stonfi_v1' ? attachedGas > gasBudget : attachedGas !== gasBudget))
    invalidRoute()

  const body = Cell.fromBase64(message.payload).beginParse()
  const opcode = body.loadUint(32)
  body.loadUintBig(64)
  if (body.loadCoins() !== BigInt(display.amount)) invalidRoute()
  let payload = body
  if (!buysJetton || protocol === 'stonfi_v1') {
    if (opcode !== 0x0f8a7ea5) invalidRoute()
    requireAddress(body.loadAddress(), route.swapTarget)
    requireAddress(body.loadAddress(), owner)
    if (body.loadMaybeRef()) invalidRoute()
    const forwardGas = body.loadCoins()
    if (forwardGas <= 0n || (buysJetton ? forwardGas !== attachedGas : forwardGas >= attachedGas)) invalidRoute()
    if (body.loadBit()) {
      payload = body.loadRef().beginParse()
      checkEmpty(body)
    } else if (protocol !== 'dedust_v3') invalidRoute()
  } else if (protocol === 'stonfi_v2') {
    if (opcode !== 0x01f3835d) invalidRoute()
    requireAddress(body.loadAddress(), owner)
    if (!body.loadBit()) invalidRoute()
    payload = body.loadRef().beginParse()
    checkEmpty(body)
  } else if (opcode !== (protocol === 'dedust_v3' ? 0xa5a7cbf8 : 0xea06185d)) invalidRoute()

  if (protocol === 'dedust') {
    if (!buysJetton && payload.loadUint(32) !== 0xe3a0d482) invalidRoute()
    checkDedustPayload(payload, owner, route.pool, swap)
  } else if (protocol === 'dedust_v3') {
    if (!buysJetton && payload.loadUint(32) !== 0xcbc33949) invalidRoute()
    checkCpmmV2Payload(payload, owner, swap)
  } else {
    if (!route.outputWallet) invalidRoute()
    if (protocol === 'stonfi_v1') checkStonV1Payload(payload, owner, route.outputWallet, swap)
    else checkStonPayload(payload, owner, route.outputWallet, swap)
  }
}

export async function buildWalletSwap(bridge: SwapBridge, owner: Address, swap: PreparedSwap) {
  const route = await resolveSwapRoute(bridge, owner, swap)
  const message = createSwapMessage(route, owner, swap)
  verifySwapMessage(message, route, owner, swap)
  return message
}
