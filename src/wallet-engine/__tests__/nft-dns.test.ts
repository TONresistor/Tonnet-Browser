import { Address, beginCell, Cell, Dictionary } from '@ton/core'
import { keyPairFromSeed } from '@ton/crypto'
import { createEncryptedCommentBody, decryptEncryptedComment } from '../encrypted-comment'
import { WalletQueryService } from '../query-service'
import { createHash } from 'node:crypto'
import { describe, it, expect, vi } from 'vitest'
import {
  auctionHistoryFields,
  resolveAuctionRefunds,
  readNftDns,
  prepareDnsAction,
  lookupTonName,
  prepareTonBid,
} from '../nft-dns'

const ton = 'EQC3dNlesgVD8YbAazcauIrXBPfiVhMMr5YYk2in0Mtsz0Bz'
const telegram = 'EQCA14o1-VWhS2efqoh_9M1b_A9DtKTuoqfmkn83AbJzwnPi'
const owner = Address.parseRaw('0:' + '11'.repeat(32))
const item = Address.parseRaw('0:' + '22'.repeat(32))
const boc = (cell: Cell) => cell.toBoc().toString('base64')
const addr = (address: Address) => boc(beginCell().storeAddress(address).endCell())
const hash = (s: string) => BigInt('0x' + createHash('sha256').update(s).digest('hex'))
function fixture(collection = ton) {
  const records = Dictionary.empty(Dictionary.Keys.BigUint(256), Dictionary.Values.Cell())
  const state = { owner, canonical: item, listed: false, records, stamp: 1700000000 }
  const runMethod = vi.fn(async (_address: string, method: string, params?: unknown[]) => {
    const result = (stack: unknown[]) => ({ exit_code: 0, stack })
    switch (method) {
      case 'get_last_fill_up_time':
        return result([String(state.stamp)])
      case 'get_nft_data':
        return result(['-1', '42', addr(Address.parse(collection)), addr(state.owner)])
      case 'get_nft_address_by_index':
        return result([addr(state.canonical)])
      case 'get_telemint_token_name':
      case 'get_domain':
        return result([boc(beginCell().storeStringTail('alice').endCell())])
      case 'get_auction_info':
        return result([null, '0', '0'])
      case 'get_telemint_auction_config':
        return result([state.listed ? addr(owner) : null, '0', '0', '0', '0', '0'])
      case 'dnsresolve':
        expect(params?.[1]).toBe(0)
        return result(['8', records.size ? boc(beginCell().storeDictDirect(records).endCell()) : null])
      default:
        throw new Error(method)
    }
  })
  return { state, runMethod }
}

describe('NFT DNS', () => {
  it.each([ton, telegram])(
    'reads the full record dictionary and preserves unknown values for %s',
    async (collection) => {
      const f = fixture(collection)
      const read = () => readNftDns(f, item.toString())
      expect((await read()).records).toEqual([])
      f.state.records.set(
        hash('wallet'),
        beginCell().storeUint(0x9fd3, 16).storeAddress(owner).storeUint(0, 8).endCell()
      )
      f.state.records.set(3n, beginCell().storeUint(0xffff, 16).endCell())
      const info = await read()
      expect(info.available).toBe(true)
      expect(info.records).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ kind: 'wallet', value: owner.toString({ bounceable: false }) }),
          expect.objectContaining({ kind: 'unknown' }),
        ])
      )
      f.state.canonical = owner
      await expect(read()).rejects.toThrow('collection mismatch')
    }
  )
  it('disables changes for listed usernames', async () => {
    const f = fixture(telegram)
    f.state.listed = true
    expect((await readNftDns(f, item.toString())).available).toBe(false)
  })
})

type Change = Parameters<typeof prepareDnsAction>[4]
function prepare(f: ReturnType<typeof fixture>, action: Change) {
  return readNftDns(f, item.toString()).then((info) =>
    prepareDnsAction(f, item.toString(), owner.toRawString(), info.revision, action, () => {})
  )
}

function applyRecord(f: ReturnType<typeof fixture>, payload: string) {
  const body = Cell.fromBase64(payload).beginParse()
  expect(body.loadUint(32)).toBe(0x4eb1f0f9)
  body.skip(64)
  const key = body.loadUintBig(256)
  if (body.remainingRefs) f.state.records.set(key, body.loadRef())
  else f.state.records.delete(key)
  body.endParse()
  return key
}

describe('record changes', () => {
  it.each([ton, telegram])('round trips one record at a time and retains unknown keys for %s', async (collection) => {
    const f = fixture(collection)
    const sentinel = beginCell().storeBit(true).endCell()
    f.state.records.set(7n, sentinel)
    const changes: Change[] = [
      { op: 'set', kind: 'wallet', value: owner.toString() },
      { op: 'set', kind: 'adnl', value: 'ab'.repeat(32) },
      { op: 'set', kind: 'storageBag', value: 'ef'.repeat(32) },
      { op: 'set', kind: 'siteStorage', value: 'cd'.repeat(32) },
      { op: 'set', kind: 'resolver', value: item.toString() },
      { op: 'set', kind: 'messenger', value: Buffer.alloc(32, 19).toString('base64url') },
      { op: 'set', kind: 'text', value: 'été'.repeat(115), category: 'profile' },
    ]
    for (const action of changes) {
      const plan = await prepare(f, action)
      expect(plan.confirmed(await readNftDns(f, item.toString()))).toBe(false)
      applyRecord(f, plan.message.payload!)
      if (action.op === 'set' && action.kind === 'adnl')
        expect(f.state.records.get(hash('site'))!.bits.toString()).toBe('AD01' + 'AB'.repeat(32) + '00')
      expect(plan.confirmed(await readNftDns(f, item.toString()))).toBe(true)
    }
    expect(f.state.records.size).toBe(7)
    expect(f.state.records.get(hash('msg_id'))!.beginParse().loadUint(16)).toBe(0x1eda)
    const site = f.state.records.get(hash('site'))!
    const bag = f.state.records.get(hash('storage'))!
    expect(site.bits.toString()).toBe('7473' + 'CD'.repeat(32))
    expect(bag.bits.toString()).toBe('7473' + 'EF'.repeat(32))
    const removeBag = await prepare(f, { op: 'delete', key: hash('storage').toString(16).padStart(64, '0') })
    expect(applyRecord(f, removeBag.message.payload!)).toBe(hash('storage'))
    expect(f.state.records.get(hash('site'))).toBe(site)
    const key = hash('profile').toString(16).padStart(64, '0')
    const edit = await prepare(f, { op: 'set', kind: 'text', key, value: 'updated' })
    expect(applyRecord(f, edit.message.payload!)).toBe(hash('profile'))
    const remove = await prepare(f, { op: 'delete', key })
    expect(applyRecord(f, remove.message.payload!)).toBe(hash('profile'))
    expect(remove.confirmed(await readNftDns(f, item.toString()))).toBe(true)
    expect(f.state.records.get(7n)).toBe(sentinel)
  })
  it('rejects reserved text keys and stale data before signing', async () => {
    const f = fixture()
    await expect(prepare(f, { op: 'set', kind: 'text', category: 'wallet', value: 'abc' })).rejects.toMatchObject({
      code: 'INVALID_DNS_RECORD',
    })
    const plan = await prepare(f, { op: 'set', kind: 'wallet', value: owner.toString() })
    f.state.records.set(5n, beginCell().endCell())
    await expect(plan.check()).rejects.toMatchObject({ code: 'DNS_CHANGED' })
  })
})

it('renews a .ton without replacing records and never renews usernames or an unknown date', async () => {
  const f = fixture()
  f.state.records.set(hash('profile'), beginCell().storeBit(false).endCell())
  const info = await readNftDns(f, item.toString())
  const action = { op: 'renew' as const, expectedDate: f.state.stamp + 31622400 }
  expect(info.renewAt).toBe(action.expectedDate)
  const renew = await prepare(f, action)
  expect(applyRecord(f, renew.message.payload!)).toBe(0n)
  expect(renew.confirmed(info)).toBe(false)
  f.state.stamp += 600
  expect(renew.confirmed(await readNftDns(f, item.toString()))).toBe(true)
  await expect(renew.check()).rejects.toMatchObject({ code: 'DNS_CHANGED' })
  f.state.stamp = 0
  expect((await readNftDns(f, item.toString())).renewAt).toBeNull()
  await expect(prepare(f, action)).rejects.toThrow()
  await expect(prepare(fixture(telegram), action)).rejects.toThrow()
})

it.each([ton, telegram])(
  'prepares only the NFT transfer and checks the actual new owner for %s',
  async (collection) => {
    const f = fixture(collection)
    const recipient = Address.parseRaw('0:' + '77'.repeat(32))
    const plan = await prepare(f, { op: 'transfer', recipient: recipient.toString() })
    const body = Cell.fromBase64(plan.message.payload!).beginParse()
    expect(body.loadUint(32)).toBe(0x5fcc3d14)
    body.skip(64)
    expect(body.loadAddress().equals(recipient)).toBe(true)
    expect(body.loadAddress().equals(owner)).toBe(true)
    expect(plan.confirmed(await readNftDns(f, item.toString()))).toBe(false)
    f.state.owner = recipient
    expect(plan.confirmed(await readNftDns(f, item.toString()))).toBe(true)
    await expect(plan.check()).rejects.toMatchObject({ code: 'DNS_CHANGED' })
  }
)

it('distinguishes a failed lookup from an empty dictionary and checks the signing session again', async () => {
  const f = fixture()
  f.runMethod.mockRejectedValueOnce(new Error('offline'))
  await expect(readNftDns(f, item.toString())).rejects.toThrow('offline')
  const session = vi.fn()
  const plan = await prepareDnsAction(
    f,
    item.toString(),
    owner.toRawString(),
    'empty',
    { op: 'set', kind: 'resolver', value: item.toString() },
    session
  )
  session.mockImplementation(() => {
    throw new Error('wallet switched')
  })
  await expect(plan.check()).rejects.toThrow('wallet switched')
})

it.each([false, true])('reads forwarded NFT comments from both wallets (encrypted=%s)', async (encrypted) => {
  const f = fixture()
  const alice = keyPairFromSeed(Buffer.alloc(32, 7))
  const bob = keyPairFromSeed(Buffer.alloc(32, 8))
  const recipient = Address.parseRaw('0:' + '77'.repeat(32))
  const comment = 'Bonjour TON 🌍'.repeat(12)
  const action = { op: 'transfer' as const, recipient: recipient.toString(), comment, encrypted }
  if (encrypted) await expect(prepare(f, action)).rejects.toMatchObject({ code: 'ENCRYPTED_COMMENT_UNAVAILABLE' })
  const plan = await prepareDnsAction(
    f,
    item.toString(),
    owner.toRawString(),
    'empty',
    action,
    () => {},
    async (to, text) => {
      expect(Address.parse(to).equals(recipient)).toBe(true)
      return createEncryptedCommentBody({
        senderAddress: owner,
        senderSecretKey: alice.secretKey,
        recipientPublicKey: bob.publicKey,
        comment: text,
      })
    }
  )
  const transfer = Cell.fromBase64(plan.message.payload!).beginParse()
  transfer.skip(32 + 64)
  transfer.loadAddress()
  transfer.loadAddress()
  transfer.loadMaybeRef()
  expect(transfer.loadCoins()).toBeGreaterThan(0n)
  const notification = beginCell()
    .storeUint(0x05138d91, 32)
    .storeUint(0, 64)
    .storeAddress(owner)
    .storeSlice(transfer)
    .endCell()
  const history = new WalletQueryService(() => null)
  const tx = { hash: 'tx', lt: '1', now: 1 }
  const sent = history.convertRawTransaction({
    ...tx,
    out_msgs: [{ source: owner.toString(), destination: item.toString(), value: '1', body: plan.message.payload }],
  })!
  const received = history.convertRawTransaction({
    ...tx,
    in_msg: { source: item.toString(), destination: recipient.toString(), value: '1', body: boc(notification) },
  })!
  expect(sent.address).toBe(recipient.toString({ bounceable: false }))
  for (const [entry, keys] of [
    [sent, alice],
    [received, bob],
  ] as const) {
    if (encrypted) {
      expect(entry.comment).toBeUndefined()
      await expect(decryptEncryptedComment(entry.encryptedComment!, keys.secretKey)).resolves.toBe(comment)
    } else expect(entry.comment).toBe(comment)
  }
})

describe('TON DNS auction', () => {
  it('labels outbid refunds only for the canonical domain contract', async () => {
    const f = fixture()
    const query = new WalletQueryService(() => null)
    const body = boc(beginCell().storeUint(0x557cea20, 32).storeUint(17, 64).endCell())
    const receipt = query.convertRawTransaction({
      hash: 'refund',
      lt: '10',
      now: 123,
      in_msg: { source: item.toString(), destination: owner.toString(), value: '1000000000', body },
    })!
    const [refund] = await resolveAuctionRefunds(f, [receipt], [])
    expect(refund).toMatchObject({ dnsAuctionDomain: 'alice.ton', type: 'receive', amount: '1000000000' })
    expect(
      (await resolveAuctionRefunds(f, [{ ...receipt, address: owner.toString() }], []))[0].dnsAuctionDomain
    ).toBeUndefined()
    f.runMethod.mockClear()
    expect((await resolveAuctionRefunds(f, [receipt], [refund]))[0].dnsAuctionDomain).toBe('alice.ton')
    expect(f.runMethod).not.toHaveBeenCalled()
  })
  it('allows only the verified winner to claim, edit or transfer after the auction ends', async () => {
    const f = fixture()
    const index = BigInt('0x' + beginCell().storeStringTail('alice').endCell().hash().toString('hex'))
    const empty = boc(beginCell().storeAddress(null).endCell())
    let end = Math.floor(Date.now() / 1000) + 100
    let claimed = false
    const bridge = {
      getAccountInformation: async () => ({ status: 'active' as const, balance: '999000000' }),
      emulateTransaction: vi.fn().mockResolvedValue({ success: true }),
      runMethod: async (address: string, method: string, params?: unknown[]) => {
        if (method === 'get_nft_data')
          return {
            exit_code: 0,
            stack: ['-1', String(index), addr(Address.parse(ton)), claimed ? addr(f.state.owner) : empty],
          }
        if (method === 'get_auction_info' && !claimed)
          return { exit_code: 0, stack: [addr(owner), '1000000000', String(end)] }
        return f.runMethod(address, method, params)
      },
    }
    const prepareAs = (account: Address, action: Change) =>
      prepareDnsAction(bridge, item.toString(), account.toRawString(), 'empty', action, () => {})
    const recipient = Address.parseRaw('0:' + '77'.repeat(32))
    const claim: Change = { op: 'claim', name: 'alice.ton' }
    const edit: Change = { op: 'set', kind: 'wallet', value: owner.toString() }
    const transfer: Change = { op: 'transfer', recipient: recipient.toString(), comment: 'hello' }
    for (const action of [claim, edit, transfer])
      await expect(prepareAs(owner, action)).rejects.toMatchObject({ code: 'DNS_CHANGED' })
    end -= 200
    for (const action of [claim, edit, transfer])
      await expect(prepareAs(item, action)).rejects.toMatchObject({ code: 'DNS_CHANGED' })
    expect(bridge.emulateTransaction).not.toHaveBeenCalled()
    bridge.emulateTransaction.mockResolvedValueOnce({ success: false })
    await expect(prepareAs(owner, edit)).rejects.toMatchObject({ code: 'DNS_CHANGED' })
    const update = await prepareAs(owner, edit)
    const send = await prepareAs(owner, transfer)
    await update.check()
    await send.check()
    expect(send.message.amount).toBe('51000001')
    const sent = Cell.fromBase64(send.message.payload).beginParse()
    expect(sent.loadUint(32)).toBe(0x5fcc3d14)
    sent.skip(64)
    expect(sent.loadAddress().equals(recipient)).toBe(true)
    expect(sent.loadAddress().equals(owner)).toBe(true)
    const plan = await prepareAs(owner, claim)
    expect(plan.message.amount).toBe('4000000')
    const body = Cell.fromBase64(plan.message.payload!).beginParse()
    expect(body.loadUint(32)).toBe(0x5fcc3d14)
    body.skip(64)
    expect(body.loadAddress().equals(owner)).toBe(true)
    expect(body.loadMaybeAddress()).toBeNull()
    expect(body.loadMaybeRef()).toBeNull()
    expect(body.loadCoins()).toBe(0n)
    expect(body.loadBit()).toBe(false)
    body.endParse()
    expect(plan.confirmed(await readNftDns(bridge, item.toString()))).toBe(false)
    claimed = true
    await expect(plan.check()).rejects.toMatchObject({ code: 'DNS_CHANGED' })
    await expect(send.check()).rejects.toMatchObject({ code: 'DNS_CHANGED' })
    expect(plan.confirmed(await readNftDns(bridge, item.toString()))).toBe(true)
    expect(applyRecord(f, update.message.payload)).toBe(hash('wallet'))
    expect(update.confirmed(await readNftDns(bridge, item.toString()))).toBe(true)
    f.state.owner = recipient
    expect(send.confirmed(await readNftDns(bridge, item.toString()))).toBe(true)
  })

  it('distinguishes unregistered names from reserved ones and checks bids against the latest state', async () => {
    const label = '13121312'
    const name = label + '.ton'
    const index = BigInt('0x' + beginCell().storeStringTail(label).endCell().hash().toString('hex')).toString()
    let end = Math.floor(Date.now() / 1000) + 900
    let leader = owner
    let active = false
    let highest = '20000000000'
    const bridge = {
      getAccountInformation: async () => ({ status: active ? ('active' as const) : ('uninit' as const), balance: '0' }),
      emulateTransaction: vi.fn().mockResolvedValue({ success: true, exit_code: 0 }),
      runMethod: async (_address: string, method: string, params?: unknown[]) => {
        const result = (stack: unknown[]) => ({ exit_code: 0, stack })
        if (method === 'get_nft_address_by_index') {
          expect(params).toEqual([index])
          return result([addr(item)])
        }
        if (method === 'get_nft_data') return result(['-1', index, addr(Address.parse(ton)), addr(owner)])
        if (method === 'get_last_fill_up_time') return result([String(end - 960)])
        if (method === 'get_auction_info')
          return highest === '0' ? result([null, '0', '0']) : result([addr(leader), highest, String(end)])
        throw new Error(method)
      },
    }
    bridge.emulateTransaction.mockResolvedValueOnce({ success: false, exit_code: 205 })
    expect((await lookupTonName(bridge, name)).state).toBe('reserved')
    const first = { state: 'available' as const, minimum: highest }
    expect(await lookupTonName(bridge, name)).toMatchObject({ ...first, duration: 3600 })
    const plan = await prepareTonBid(bridge, name, highest, owner.toString(), first)
    expect(plan.message.address).toBe(ton)
    expect(auctionHistoryFields('send', ton, plan.message.payload)).toEqual({ dnsAuctionDomain: name })
    expect(auctionHistoryFields('send', owner.toString(), plan.message.payload)).toEqual({})
    const body = Cell.fromBase64(plan.message.payload).beginParse()
    expect(body.loadUint(32)).toBe(0)
    expect(body.loadStringTail()).toBe(label)
    active = true
    await expect(plan.recheck()).rejects.toMatchObject({ code: 'DNS_CHANGED' })
    const ongoing = { state: 'auction' as const, minimum: '21000000000', end }
    expect(await lookupTonName(bridge, name)).toMatchObject(ongoing)
    await expect(prepareTonBid(bridge, name, highest, owner.toString(), ongoing)).rejects.toMatchObject({
      code: 'DNS_CHANGED',
    })
    await expect(prepareTonBid(bridge, name, ongoing.minimum, owner.toRawString(), ongoing)).rejects.toMatchObject({
      code: 'DNS_CHANGED',
    })
    const other = Address.parseRaw('0:' + '44'.repeat(32))
    const raise = await prepareTonBid(bridge, name, ongoing.minimum, other.toString(), ongoing)
    expect(raise.message.address).toBe(item.toString())
    expect(auctionHistoryFields('send', raise.message.address, raise.message.payload, true)).toEqual({
      dnsAuctionDomain: name,
    })
    leader = other
    await expect(raise.recheck()).rejects.toMatchObject({ code: 'DNS_CHANGED' })
    end = Math.floor(Date.now() / 1000) - 1
    const won = await lookupTonName(bridge, name)
    expect(won).toMatchObject({
      state: 'taken',
      owner: other.toString({ bounceable: false }),
      end: end - 960 + 31622400,
    })
    expect(won.minimum).toBeUndefined()
    expect(won.highest).toBeUndefined()
    highest = '0'
    expect(await lookupTonName(bridge, name)).toMatchObject({
      state: 'taken',
      owner: owner.toString({ bounceable: false }),
    })
    await expect(lookupTonName(bridge, 'sub.alice.ton')).rejects.toThrow()
  })
})
