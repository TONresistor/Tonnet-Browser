import { Address } from '@ton/core'
import { z } from 'zod'
import { GRAM_ASSET, type SwapAsset } from '../../shared/wallet-swap'

const DEDUST_ASSET_ORIGIN = 'https://assets.dedust.io'
const DEDUST_ASSETS_URL = `${DEDUST_ASSET_ORIGIN}/list.json`
const STON_ASSET_ORIGIN = 'https://asset.ston.fi'
const STON_ASSETS_URL = 'https://api.ston.fi/v1/assets/'
const CATALOG_SIZE_LIMIT = 2_000
const CATALOG_LIFETIME_MS = 15 * 60_000
const RETRY_MS = 30_000

const AssetDetails = z.object({
  name: z.string().trim().min(1).max(100),
  symbol: z.string().trim().min(1).max(24),
  decimals: z.number().int().min(0).max(18),
})

const DedustAssetEntry = AssetDetails.extend({
  address: z.string().max(64),
  type: z.literal('jetton'),
  image: z.string().max(512).optional(),
})

const StonAssetEntry = z.object({
  kind: z.literal('Jetton'),
  contract_address: z.string().max(64),
  meta: AssetDetails.omit({ name: true }).extend({
    display_name: AssetDetails.shape.name,
    image_url: z.string().max(512).nullish(),
  }),
})

const StonAssetImage = z.object({
  asset: z.object({ contract_address: z.string().max(64), image_url: z.string().max(512) }),
})

interface AssetLogo {
  url: string
  origin: string
}

interface CatalogEntry {
  asset: SwapAsset
  logo?: AssetLogo
}

function normalizeJetton(asset: SwapAsset): SwapAsset | undefined {
  try {
    const { address, isTestOnly } = Address.parseFriendly(asset.master)
    if (isTestOnly || address.workChain !== 0) return
    return {
      ...asset,
      master: address.toString({ bounceable: true }),
      aliases: [address.toString({ bounceable: false }), address.toRawString()],
    }
  } catch {
    return undefined
  }
}

function dedustLogo(image?: string): AssetLogo | undefined {
  const url = image && URL.parse(image)
  if (
    url &&
    url.origin === DEDUST_ASSET_ORIGIN &&
    !url.username &&
    !url.password &&
    url.pathname.startsWith('/images/') &&
    /\.(?:avif|gif|jpeg|jpg|png|webp)$/i.test(url.pathname)
  )
    return { url: url.href, origin: DEDUST_ASSET_ORIGIN }
}

function stonLogo(master: string, image?: string | null): AssetLogo | undefined {
  const url = image && URL.parse(image)
  if (
    url &&
    url.origin === STON_ASSET_ORIGIN &&
    !url.username &&
    !url.password &&
    url.pathname.startsWith(`/img/${master}/`)
  )
    return { url: url.href, origin: STON_ASSET_ORIGIN }
}

async function loadDedustCatalogue(): Promise<CatalogEntry[]> {
  const response = await fetch(DEDUST_ASSETS_URL, { redirect: 'error', signal: AbortSignal.timeout(5_000) })
  if (!response.ok) throw new Error('Failed to load the DeDust asset catalog')
  const rows = z
    .array(z.unknown())
    .max(CATALOG_SIZE_LIMIT)
    .parse(await response.json())
  return rows.flatMap((row) => {
    const parsed = DedustAssetEntry.safeParse(row).data
    if (!parsed) return []
    const { address, name, symbol, decimals, image } = parsed
    const asset = normalizeJetton({ master: address, name, symbol, decimals })
    return asset ? [{ asset, logo: dedustLogo(image) }] : []
  })
}

async function loadStonCatalogue(): Promise<CatalogEntry[]> {
  const response = await fetch(new URL('query', STON_ASSETS_URL), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ condition: 'asset:essential', limit: 25 }),
    redirect: 'error',
    signal: AbortSignal.timeout(5_000),
  })
  if (!response.ok) throw new Error('Failed to load the STON.fi asset catalog')
  const { asset_list: rows } = z.object({ asset_list: z.array(z.unknown()).max(25) }).parse(await response.json())
  return rows.flatMap((row) => {
    const parsed = StonAssetEntry.safeParse(row).data
    if (!parsed) return []
    const { symbol, display_name, decimals, image_url } = parsed.meta
    const asset = normalizeJetton({ master: parsed.contract_address, name: display_name, symbol, decimals })
    return asset ? [{ asset, logo: stonLogo(asset.master, image_url) }] : []
  })
}

let catalog: SwapAsset[] = [GRAM_ASSET]
let catalogueJettonMetadata: ReadonlyMap<string, SwapAsset> = new Map()
let dedustEntries: CatalogEntry[] = []
let stonEntries: CatalogEntry[] = []
let logos = new Map<string, AssetLogo>()
const stonLogoUrls = new Map<string, Promise<AssetLogo | undefined>>()
let refreshAt = 0
let pending: Promise<SwapAsset[]> | undefined

async function refreshCatalog() {
  const [dedust, ston] = await Promise.allSettled([loadDedustCatalogue(), loadStonCatalogue()])
  if (dedust.status === 'fulfilled') dedustEntries = dedust.value
  if (ston.status === 'fulfilled') stonEntries = ston.value

  const assets = new Map<string, SwapAsset>([[GRAM_ASSET.master, GRAM_ASSET]])
  const nextLogos = new Map<string, AssetLogo>()
  for (const { asset, logo } of [...dedustEntries, ...stonEntries]) {
    if (!assets.has(asset.master) && assets.size < CATALOG_SIZE_LIMIT) assets.set(asset.master, asset)
    if (logo && assets.has(asset.master) && !nextLogos.has(asset.master)) nextLogos.set(asset.master, logo)
  }
  catalog = [...assets.values()]
  catalogueJettonMetadata = new Map(
    catalog
      .filter((asset) => asset.master !== 'native')
      .map((asset) => [Address.parse(asset.master).toRawString(), asset])
  )
  logos = nextLogos
  stonLogoUrls.clear()
  refreshAt =
    Date.now() + (dedust.status === 'fulfilled' && ston.status === 'fulfilled' ? CATALOG_LIFETIME_MS : RETRY_MS)
  return catalog
}

export function getWalletSwapAssets(): Promise<SwapAsset[]> {
  if (Date.now() < refreshAt) return Promise.resolve(catalog)
  pending ??= refreshCatalog().finally(() => {
    pending = undefined
  })
  return pending
}

export async function getCatalogueJettonMetadata() {
  await getWalletSwapAssets()
  return catalogueJettonMetadata
}

export function getCachedCatalogueJettonMetadata() {
  if (catalogueJettonMetadata.size && Date.now() >= refreshAt) void getWalletSwapAssets().catch(() => undefined)
  return catalogueJettonMetadata
}

async function getStonLogo(master: string): Promise<AssetLogo | undefined> {
  try {
    const response = await fetch(new URL(master, STON_ASSETS_URL), {
      redirect: 'error',
      signal: AbortSignal.timeout(3_000),
    })
    if (!response.ok) return
    const { asset } = StonAssetImage.parse(await response.json())
    if (Address.parse(asset.contract_address).toString() !== master) return
    return stonLogo(master, asset.image_url)
  } catch {
    // Keep the generic token icon when metadata is unavailable.
  }
}

export async function getWalletSwapLogo(master: string): Promise<{ url: string; origin: string } | undefined> {
  if (master === 'native') return
  const assets = await getWalletSwapAssets()
  const logo = logos.get(master)
  if (logo) return logo
  if (!assets.some((asset) => asset.master === master)) return

  let pending = stonLogoUrls.get(master)
  if (!pending) {
    pending = getStonLogo(master)
    stonLogoUrls.set(master, pending)
  }
  return pending
}
