import type { WalletBridgePort } from './bridge-port'
import type { WalletTransaction } from './schemas'
import assert from 'node:assert/strict'
import { Address, beginCell, Cell, internal, loadMessage, loadOutList, loadTransaction } from '@ton/core'
import { mnemonicToMlDsa44Seed, mnemonicToSlhDsaSha2_192sSeed, sha512_sync, signVerify } from '@ton/crypto'
import { buildExternalWalletBoc } from './wallet-boc'
import { createWalletContract, deriveWalletKeyPair } from './wallet-versions'

const RESERVE_KEY_OPCODE = 0x5253564b
const FORMAT_VERSION = 2
const MAINNET_GLOBAL_ID = -239
const ML_DSA_TAG = 1
const SLH_DSA_TAG = 2
export const RESERVE_KEY_AMOUNT = '1000000'

export async function deriveReserveKeyBinding(words: string[], wallet: Address) {
  const { mlDsa44, slhDsaSha2_192s } = await import('@ton/crypto/post-quantum.mjs')

  function hashKey(seed: Buffer, publicKeyFromSeed: (seed: Buffer) => Uint8Array): Buffer {
    try {
      return sha512_sync(Buffer.from(publicKeyFromSeed(seed)))
    } finally {
      seed.fill(0)
    }
  }

  const ml = hashKey(await mnemonicToMlDsa44Seed(words), mlDsa44.publicKeyFromSeed)
  const slh = hashKey(await mnemonicToSlhDsaSha2_192sSeed(words), slhDsaSha2_192s.publicKeyFromSeed)
  return { body: buildReserveKeyBody(wallet, ml, slh), mlHash: ml.toString('hex'), slhHash: slh.toString('hex') }
}

export function buildReserveKeyBody(wallet: Address, ml: Buffer, slh: Buffer) {
  return beginCell()
    .storeUint(RESERVE_KEY_OPCODE, 32)
    .storeUint(FORMAT_VERSION, 8)
    .storeInt(MAINNET_GLOBAL_ID, 32)
    .storeAddress(wallet)
    .storeUint(ML_DSA_TAG, 8)
    .storeBuffer(ml)
    .storeRef(beginCell().storeUint(SLH_DSA_TAG, 8).storeBuffer(slh))
    .endCell()
}

export function hasReserveKeyOpcode(body: Cell) {
  return !body.isExotic && body.bits.length >= 32 && body.beginParse().preloadUint(32) === RESERVE_KEY_OPCODE
}

export async function findReserveKeyPublication(
  bridge: WalletBridgePort,
  wallet: Address,
  binding: Cell,
  signal: AbortSignal
): Promise<WalletTransaction | undefined> {
  const address = wallet.toRawString()
  const snapshot = await bridge.getWalletSnapshot(address)
  let lt = snapshot.last_tx_lt
  let hash = snapshot.last_tx_hash
  const account = BigInt('0x' + wallet.hash.toString('hex'))
  while (lt !== '0') {
    signal.throwIfAborted()
    const records = await bridge.getRawTransactions(address, 100, lt, hash, snapshot.masterchain.seqno)
    if (!records.length) throw new Error('Incomplete wallet history')
    for (const record of records) {
      if (!record.boc) throw new Error('Missing transaction body')
      const tx = loadTransaction(Cell.fromBase64(record.boc).beginParse())
      if (
        tx.address !== account ||
        tx.lt.toString() !== lt ||
        tx.hash().toString('hex') !== hash ||
        tx.prevTransactionLt >= tx.lt
      )
        throw new Error('Invalid transaction history')
      if (tx.description.type === 'generic' && !tx.description.aborted) {
        const match = tx.outMessages
          .values()
          .find(
            ({ info, body }) =>
              info.type === 'internal' &&
              !info.bounced &&
              info.src.equals(wallet) &&
              info.dest.equals(wallet) &&
              body.equals(binding)
          )
        if (match?.info.type === 'internal')
          return {
            id: hash,
            hash,
            lt,
            address: wallet.toString({ bounceable: false }),
            type: 'send',
            status: 'confirmed',
            timestamp: tx.now * 1000,
            amount: match.info.value.coins.toString(),
            fee: tx.totalFees.coins.toString(),
            reserveKeyRegistration: true,
            reserveKeyHashes: reserveKeyHashes(binding),
          }
      }
      lt = tx.prevTransactionLt.toString()
      hash = tx.prevTransactionHash.toString(16).padStart(64, '0')
    }
  }
}

export function reserveKeyHashes(body: Cell) {
  return {
    mlHash: body.beginParse().skip(347).loadBuffer(64).toString('hex'),
    slhHash: body.refs[0].beginParse().skip(8).loadBuffer(64).toString('hex'),
  }
}

export function isReserveKeyMessage(
  wallet: string,
  message: { source?: string | null; destination?: string | null; body?: string | null }
): boolean {
  if (!message.source || !message.destination || !message.body) return false
  try {
    const address = Address.parse(wallet)
    if (!Address.parse(message.source).equals(address) || !Address.parse(message.destination).equals(address))
      return false
    const body = Cell.fromBase64(message.body)
    if (body.isExotic || body.bits.length !== 859 || body.refs.length !== 1) return false
    const [slh] = body.refs
    if (slh.isExotic || slh.bits.length !== 520 || slh.refs.length !== 0) return false
    const slice = body.beginParse()
    return (
      slice.loadUint(32) === RESERVE_KEY_OPCODE &&
      slice.loadUint(8) === FORMAT_VERSION &&
      slice.loadInt(32) === MAINNET_GLOBAL_ID &&
      slice.preloadUint(3) === 0b100 &&
      slice.loadAddress().equals(address) &&
      slice.loadUint(8) === ML_DSA_TAG &&
      slh.beginParse().loadUint(8) === SLH_DSA_TAG
    )
  } catch {
    return false
  }
}

export async function checkReserveKeyRuntime(pass: (message: string) => void): Promise<void> {
  const words = (
    'century property cereal retire proud umbrella combine pretty shop obscure tired once ' +
    'proof brave little siren ritual mass float ahead border shadow piano snap'
  ).split(' ')
  const vectorAddress = Address.parseRaw('0:007f71dc28e7578e06bd16bbe15361dddfa56a40222dc4910261e05aa6c14bce')
  const vector = await deriveReserveKeyBinding(words, vectorAddress)
  assert.equal(vector.body.hash().toString('hex'), '14580f60e8ac59aa781df507237f422cdef57c9c3d083eaa0b1bfa31d65fbf6e')
  pass('packaged ML-DSA-44 and SLH-DSA-SHA2-192s reproduce the RSVK v2 test vector')

  const keys = await deriveWalletKeyPair(words)
  try {
    const wallet = createWalletContract('v5R1', keys.publicKey)
    const { body } = await deriveReserveKeyBinding(words, wallet.address)
    const amount = BigInt(RESERVE_KEY_AMOUNT)
    const { boc } = buildExternalWalletBoc({
      walletContract: wallet,
      secretKey: keys.secretKey,
      messages: [internal({ to: wallet.address, value: amount, bounce: false, body })],
      seqno: 1,
      maxTimeout: 300,
    })
    const { body: signed } = loadMessage(Cell.fromBase64(boc).beginParse())
    const signatureSlice = signed.beginParse()
    const unsigned = beginCell().storeBits(signatureSlice.loadBits(signatureSlice.remainingBits - 512))
    for (const ref of signed.refs) unsigned.storeRef(ref)
    assert(signVerify(unsigned.endCell().hash(), signatureSlice.loadBuffer(64), keys.publicKey))
    const actions = signed.beginParse().skip(128).loadMaybeRef()
    assert(actions)
    const list = loadOutList(actions.beginParse())
    assert.equal(list.length, 1)
    const [action] = list
    assert(action.type === 'sendMsg' && action.outMsg.info.type === 'internal')
    assert.equal(action.outMsg.info.value.coins, amount)
    const self = wallet.address.toRawString()
    assert(
      isReserveKeyMessage(self, {
        source: self,
        destination: action.outMsg.info.dest.toRawString(),
        body: action.outMsg.body.toBoc().toString('base64'),
      })
    )
    pass('packaged wallet signed and decoded the reserve key self-transfer offline')
  } finally {
    keys.secretKey.fill(0)
    words.fill('')
  }
}
