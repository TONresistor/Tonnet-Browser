/**
 * TON transfer comment (memo) codec.
 *
 * A text comment is the standard TEP message body: a 32-bit zero opcode
 * followed by the comment text in snake format (chunked across cell refs for
 * strings longer than one cell). encode/decode here are the symmetric pair and
 * are kept together so they cannot drift.
 */

import { beginCell, Cell } from '@ton/core'
import { isEncryptedCommentBody } from './encrypted-comment'
import type { WalletTransaction } from './schemas'
import { WALLET_MAX_COMMENT_BYTES } from './constants'

/** Build a standard text-comment message body (op=0 + snake string). */
export function encodeCommentBody(text: string): Cell {
  return beginCell().storeUint(0, 32).storeStringTail(text).endCell()
}

/**
 * Decode a base64 BOC message body as a text comment.
 * Returns undefined when the body is absent, not a text comment (op !== 0),
 * malformed, or empty.
 */
export function decodeCommentBody(body?: string): string | undefined {
  if (!body) return undefined
  try {
    const slice = Cell.fromBase64(body).beginParse()
    if (slice.remainingBits < 32) return undefined
    if (slice.loadUint(32) !== 0) return undefined
    const text = slice.loadStringTail()
    return text.length > 0 ? text : undefined
  } catch {
    return undefined
  }
}

/** UTF-8 byte length of a comment — the unit the on-chain cap is measured in. */
export function commentByteLength(text: string): number {
  return Buffer.byteLength(text, 'utf8')
}

/** True when the comment fits within WALLET_MAX_COMMENT_BYTES. */
export function isCommentWithinLimit(text: string): boolean {
  return commentByteLength(text) <= WALLET_MAX_COMMENT_BYTES
}

export function normalizeComment(comment?: string): string | undefined {
  if (typeof comment !== 'string') return undefined
  const trimmed = comment.trim()
  if (!trimmed) return undefined
  if (!isCommentWithinLimit(trimmed)) throw new Error('Comment exceeds maximum length')
  return trimmed
}

export function readNftTransfer(
  direction: 'send' | 'receive',
  source: string | null | undefined,
  destination: string | null | undefined,
  body: string | null | undefined
): Partial<WalletTransaction> | undefined {
  if (!body || body.length > 8192 || !source) return
  try {
    const slice = Cell.fromBase64(body).beginParse()
    const outgoing = direction === 'send'
    if (slice.loadUint(32) !== (outgoing ? 0x5fcc3d14 : 0x05138d91)) return
    slice.skip(64)
    const owner = slice.loadAddress().toString({ bounceable: false })
    const sender = outgoing ? source : owner
    if (outgoing) {
      slice.loadMaybeAddress()
      slice.loadMaybeRef()
      slice.loadCoins()
    }
    const payload = slice.loadBit() ? slice.loadRef() : slice.asCell()
    const encoded = payload.toBoc().toString('base64')
    const result: Partial<WalletTransaction> =
      outgoing && destination ? { address: owner, nft: { address: destination, sender } } : {}
    if (isEncryptedCommentBody(encoded))
      return { ...result, comment: undefined, commentEncrypted: true, encryptedComment: { sender, body: encoded } }
    const comment = decodeCommentBody(encoded)
    return { ...result, comment }
  } catch {
    return undefined
  }
}
