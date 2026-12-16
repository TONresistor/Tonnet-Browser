import { Address } from '@ton/core'
import {
  auctionHistoryFields,
  isReserveKeyMessage,
  readEncryptedTransferComment,
  readNftTransfer,
} from '../../wallet-engine'
import { createLogger } from '../../shared/logger'
import type { WalletTransaction } from '../../shared/types'
import type { TonIndexerClient, TonIndexerMessage, TonIndexerTransaction } from '../indexer/client'

const log = createLogger('wallet:indexer')

function toFriendly(raw?: string): string {
  if (!raw) return ''
  try {
    return Address.parse(raw).toString({ bounceable: true, urlSafe: true })
  } catch {
    return raw
  }
}

function toHexHash(hash?: string): string {
  if (!hash) return ''
  if (/^[0-9a-fA-F]{64}$/.test(hash)) return hash.toLowerCase()
  try {
    return Buffer.from(hash, 'base64').toString('hex')
  } catch {
    return hash
  }
}

function messageComment(message: TonIndexerMessage | null | undefined): string | undefined {
  const comment = message?.message_content?.decoded?.comment
  return typeof comment === 'string' && comment ? comment : undefined
}

function mapTransaction(tx: TonIndexerTransaction, wallet: string): WalletTransaction | null {
  const outs = tx.out_msgs ?? []
  const inMsg = tx.in_msg
  const isRegistration = (message: TonIndexerMessage) =>
    isReserveKeyMessage(wallet, {
      source: message.source,
      destination: message.destination,
      body: message.message_content?.body,
    })
  const registration = tx.description.aborted ? undefined : outs.find(isRegistration)
  const outgoing = registration ?? outs[0]

  let type: 'send' | 'receive' = 'receive'
  let amount = '0'
  let counterparty = ''
  let comment: string | undefined

  if (outgoing) {
    type = 'send'
    amount = outgoing.value ?? '0'
    counterparty = outgoing.destination ?? ''
    comment = messageComment(outgoing)
  } else if (inMsg) {
    type = 'receive'
    amount = inMsg.value ?? '0'
    counterparty = inMsg.source ?? ''
    comment = messageComment(inMsg)
  }

  const message = type === 'send' ? outgoing : inMsg
  const nft = readNftTransfer(
    type,
    message?.source || (outgoing ? wallet : undefined),
    message?.destination,
    message?.message_content?.body
  )
  const encryptedComment = readEncryptedTransferComment(message?.source, message?.message_content?.body, type)
  if (amount === '0' && !encryptedComment && !nft) return null

  const rawTime = Number(tx.now)
  if (!rawTime || !Number.isFinite(rawTime)) return null

  const hash = toHexHash(tx.hash)
  return {
    id: hash || tx.lt || '',
    type,
    amount,
    address: toFriendly(counterparty),
    timestamp: rawTime * 1000,
    status: 'confirmed',
    hash,
    lt: tx.lt || undefined,
    fee: tx.total_fees,
    comment: encryptedComment ? undefined : comment || undefined,
    ...((registration || (!outgoing && inMsg && isRegistration(inMsg))) && { reserveKeyRegistration: true }),
    ...auctionHistoryFields(type, counterparty, message?.message_content?.body),
    ...nft,
    ...(encryptedComment && { commentEncrypted: true, encryptedComment }),
  }
}

export async function enrichReceivedJettons(
  indexer: TonIndexerClient,
  address: string,
  history: WalletTransaction[],
  includeUnmatched = true
): Promise<WalletTransaction[]> {
  if (!indexer.isEnabled() || (!includeUnmatched && !history.some((tx) => tx.type === 'receive' && tx.hash)))
    return history
  const actions = await indexer.getReceivedJettonActions(address, Math.min(1000, Math.max(50, history.length)))
  const byHash = new Map<string, typeof actions>()
  for (const action of actions) {
    for (const hash of action.transactions) {
      const key = toHexHash(hash)
      const matches = byHash.get(key) ?? []
      matches.push(action)
      byHash.set(key, matches)
    }
  }
  const matched = new Set<string>()
  const enriched = history.map((tx) => {
    if (tx.type !== 'receive' || !tx.hash) return tx
    const hash = toHexHash(tx.hash)
    const matches = byHash.get(hash)
    if (!matches || !tx.address) return tx
    const source = Address.parse(tx.address)
    const match = matches.find((action) => action.wallet.equals(source))
    if (!match) return tx
    matched.add(hash)
    return { ...tx, jetton: match.jetton }
  })
  if (includeUnmatched) {
    for (const { receipt, wallet, jetton } of actions) {
      if (!receipt) continue
      const hash = toHexHash(receipt.hash)
      if (matched.has(hash)) continue
      matched.add(hash)
      enriched.push({
        id: hash,
        hash,
        type: 'receive',
        amount: '0',
        address: wallet.toString(),
        status: 'confirmed',
        timestamp: receipt.timestamp,
        jetton,
      })
    }
  }
  return enriched
}

export async function enrichReceivedAssets(
  indexer: TonIndexerClient,
  address: string,
  history: WalletTransaction[],
  includeUnmatched: boolean
): Promise<WalletTransaction[]> {
  if (!indexer.isEnabled() || !address) return history
  const readReceipts = includeUnmatched || history.some((tx) => tx.type === 'receive' && tx.hash)
  const [enriched, receipts, settlements] = await Promise.all([
    readReceipts ? enrichReceivedJettons(indexer, address, history, includeUnmatched).catch(() => history) : history,
    readReceipts
      ? indexer.getReceivedNftActions(address, Math.min(1000, Math.max(50, history.length))).catch(() => [])
      : [],
    indexer.getSentJettonSettlements(address, history).catch(() => undefined),
  ])
  const byHash = new Map(receipts.map((receipt) => [toHexHash(receipt.hash), receipt]))
  const matched = new Set<string>()
  const result = enriched.map((tx) => {
    if (!tx.hash) return tx
    const key = toHexHash(tx.hash)
    if (tx.type === 'send' && tx.jetton) {
      const settlement = settlements?.get(key)
      return settlement ? { ...tx, status: settlement, jetton: { ...tx.jetton, settlement } } : tx
    }
    if (tx.type !== 'receive') return tx
    const receipt = byHash.get(key)
    if (!receipt) return tx
    matched.add(key)
    const forwarded =
      !tx.comment && !tx.encryptedComment
        ? readNftTransfer('receive', receipt.nft.address, address, receipt.body)
        : undefined
    return { ...tx, ...forwarded, nft: receipt.nft }
  })
  if (includeUnmatched) {
    for (const [hash, receipt] of byHash) {
      if (matched.has(hash)) continue
      result.push({
        id: hash,
        hash,
        type: 'receive',
        amount: '0',
        address: receipt.nft.address,
        status: 'confirmed',
        timestamp: receipt.timestamp,
        fee: receipt.fee,
        ...readNftTransfer('receive', receipt.nft.address, address, receipt.body),
        nft: receipt.nft,
      })
    }
  }
  return result
}

export async function fetchHistoryViaIndexer(
  indexer: TonIndexerClient,
  address: string,
  limit: number
): Promise<WalletTransaction[]> {
  if (!address) return []
  const txs = await indexer.getTransactions({ account: address, limit, sort: 'desc' })
  log.info(`Indexer returned ${txs.length} transaction(s)`)
  return txs.map((tx) => mapTransaction(tx, address)).filter((tx): tx is WalletTransaction => tx !== null)
}
