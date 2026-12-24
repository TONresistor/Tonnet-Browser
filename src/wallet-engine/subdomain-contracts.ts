// Mainnet subdomains-tolk v5.0.0. Each parent has its own collection address.
export const SUBDOMAIN_V5 = {
  factory: 'EQADqpHyfQRvWQGxPqJt6Jyu_c2oqxFZgvfdfxb4UZkCE8R9',
  collection: '85a44fd403473e5d74575fd606e3aac2873a46e16b944eb68e74b08604397856',
  item: 'fafb9b13e3b47c3323023aeb0a9a87277ea5a756886e8a2a6438488dfdf6e349',
} as const

// Indexer hints are only used for discovery. Check the actual contracts again on the bridge.
export function isSubdomainNft(itemHash: unknown, collectionHash: unknown) {
  const matches = (value: unknown, hash: string) =>
    typeof value === 'string' && (value.toLowerCase() === hash || value === Buffer.from(hash, 'hex').toString('base64'))
  return (
    matches(itemHash, SUBDOMAIN_V5.item) && (collectionHash == null || matches(collectionHash, SUBDOMAIN_V5.collection))
  )
}
