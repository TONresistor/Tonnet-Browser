export interface SwapAsset {
  master: string
  name: string
  symbol: string
  decimals: number
  aliases?: string[]
}

export const GRAM_ASSET = { symbol: 'GRAM', name: 'Gram', decimals: 9, master: 'native' } as const satisfies SwapAsset

export const SWAP_PROTOCOLS = ['dedust', 'dedust_v3', 'stonfi_v1', 'stonfi_v2'] as const
export const SWAP_ROUTE_PREFERENCES = ['auto', ...SWAP_PROTOCOLS] as const
export type SwapRoutePreference = (typeof SWAP_ROUTE_PREFERENCES)[number]
export const SWAP_PROTOCOL_LABELS = {
  dedust: 'DeDust v1',
  dedust_v3: 'DeDust v2',
  stonfi_v1: 'STON.fi v1',
  stonfi_v2: 'STON.fi v2',
} as const
export const SWAP_ROUTE_LABELS = { auto: 'Auto', ...SWAP_PROTOCOL_LABELS } as const
export const SWAP_SLIPPAGE_BPS = 50
export const MIN_SWAP_SLIPPAGE_BPS = 1
export const MAX_SWAP_SLIPPAGE_BPS = 500
export const SWAP_QUOTE_TTL_SECONDS = 45
export const MAX_SWAP_GAS_NANO = 350_000_000n
