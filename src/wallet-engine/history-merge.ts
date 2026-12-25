/**
 * Pure reconciliation of locally-recorded wallet transactions with the
 * authoritative on-chain list. Kept out of WalletHistoryManager (which owns the
 * encrypted store) so the merge is unit tested without electron.
 */

import type { WalletTransaction } from './schemas'

/** Dedup key: on-chain txs key by hash, local optimistic ones by id. */
export function historyKey(tx: WalletTransaction): string {
  return tx.hash ? `h:${tx.hash}` : `i:${tx.id}`
}

function txSignature(tx: WalletTransaction): string {
  return JSON.stringify(
    Object.entries(tx)
      .filter(([, value]) => value !== undefined)
      .sort(([a], [b]) => a.localeCompare(b))
  )
}

export function sameHistory(a: WalletTransaction[], b: WalletTransaction[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (txSignature(a[i]) !== txSignature(b[i])) return false
  }
  return true
}

const MATCH_WINDOW_MS = 120_000

function contentMatch(a: WalletTransaction, b: WalletTransaction): boolean {
  if (a.operationId || b.operationId) return false
  return a.address === b.address && a.amount === b.amount && Math.abs(a.timestamp - b.timestamp) < MATCH_WINDOW_MS
}

export function carryLocalMetadata(local: WalletTransaction, onChain: WalletTransaction): void {
  const confirmedRegistration =
    (local.reserveKeyRegistration && local.status === 'confirmed') ||
    (onChain.reserveKeyRegistration && onChain.status === 'confirmed')
  if (local.reserveKeyRegistration) onChain.reserveKeyRegistration = true
  if (local.hash && local.hash === onChain.hash && local.reserveKeyHashes) {
    onChain.reserveKeyHashes ??= local.reserveKeyHashes
    onChain.fee ??= local.fee
  }
  if (local.hash && local.hash === onChain.hash) {
    if (local.dnsAuctionDomain && local.type === onChain.type) onChain.dnsAuctionDomain ??= local.dnsAuctionDomain
    if (local.type === 'send' && local.jetton && !onChain.jetton) onChain.address = local.address
    onChain.jetton ??= local.jetton
    if (local.nft || onChain.nft) {
      if (local.type === 'send' && local.nft && !onChain.nft) onChain.address = local.address
      onChain.encryptedComment ??= local.encryptedComment
      if (!onChain.encryptedComment) onChain.comment ??= local.comment
    }
    onChain.nft ??= local.nft
  }
  if (local.operationId && local.operationState && !onChain.operationState) {
    onChain.operationId = local.operationId
    onChain.operationState = local.operationState
    onChain.execution = local.execution
    onChain.status = local.status
  }
  if (local.hash && local.hash === onChain.hash && onChain.type === 'send' && onChain.jetton) {
    const settlement = onChain.jetton.settlement ?? local.jetton?.settlement
    if (settlement) {
      onChain.jetton = { ...onChain.jetton, settlement }
      onChain.status = settlement
    }
  }
  if (local.type === 'x402') {
    onChain.type = 'x402'
    onChain.x402Domain ??= local.x402Domain
    onChain.x402Url ??= local.x402Url
  }
  if (local.commentEncrypted) {
    onChain.commentEncrypted = true
    onChain.comment ??= local.comment
  }
  if (confirmedRegistration) onChain.status = 'confirmed'
}

/**
 * Merge on-chain txs onto the cached list.
 *
 * A local optimistic tx (key `i:<id>`) and its confirmed on-chain counterpart
 * (key `h:<hash>`) have DIFFERENT keys, so a key-only merge kept both (a
 * duplicate) and dropped the x402 label. Here, when an on-chain tx
 * content-matches a local `i:` tx, we carry the x402 metadata onto the on-chain
 * tx and drop the superseded local one — for every status, not just pending.
 */
export function mergeHistory(
  cached: WalletTransaction[],
  onChain: WalletTransaction[],
  cacheLimit: number
): WalletTransaction[] {
  const byKey = new Map<string, WalletTransaction>()
  // Only entries without a chain hash can be superseded. Keep their insertion
  // order so two identical payments still consume one local match at a time.
  const candidates = new Map<string, WalletTransaction>()
  const supersededLocalKeys = new Set<string>()
  function remember(key: string, tx: WalletTransaction): void {
    byKey.set(key, tx)
    if (!tx.hash && !supersededLocalKeys.has(key)) candidates.set(key, tx)
  }
  for (const tx of cached) remember(historyKey(tx), { ...tx })

  for (const on of onChain) {
    const onCopy: WalletTransaction = { ...on }
    const onKey = historyKey(onCopy)

    if (on.type === 'receive' && on.reserveKeyRegistration) {
      byKey.delete(onKey)
      candidates.delete(onKey)
      continue
    }

    // Same tx re-fetched: carry an existing x402 label forward.
    const exact = byKey.get(onKey)
    if (exact) carryLocalMetadata(exact, onCopy)

    // Content-match a local optimistic (i:) tx of a different key.
    for (const [k, local] of candidates) {
      if (k === onKey) continue
      if (!(local.operationId && local.operationId === onCopy.operationId) && !contentMatch(local, onCopy)) continue
      carryLocalMetadata(local, onCopy)
      supersededLocalKeys.add(k)
      candidates.delete(k)
      break // one local per on-chain tx
    }

    remember(onKey, onCopy)
  }

  for (const k of supersededLocalKeys) byKey.delete(k)

  return [...byKey.values()].sort((a, b) => b.timestamp - a.timestamp).slice(0, cacheLimit)
}
