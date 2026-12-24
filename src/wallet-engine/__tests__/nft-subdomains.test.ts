import { Address, beginCell, Cell, Dictionary } from '@ton/core'
import { createHash } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import { prepareDnsAction, readNftDns } from '../nft-dns'
import { SUBDOMAIN_V5 } from '../subdomain-contracts'

// Exercise real BOC hashing with synthetic bytecode.
vi.mock('../subdomain-contracts', async (importOriginal) => {
  const { SUBDOMAIN_V5 } = await importOriginal<typeof import('../subdomain-contracts')>()
  const { beginCell } = await import('@ton/core')
  return {
    SUBDOMAIN_V5: {
      ...SUBDOMAIN_V5,
      item: beginCell().storeBit(true).endCell().hash().toString('hex'),
      collection: beginCell().storeBit(false).endCell().hash().toString('hex'),
    },
  }
})

const address = (n: number) => new Address(0, Buffer.alloc(32, n))
const [item, collection, parent, owner, creator, recipient] = [1, 2, 3, 4, 5, 6].map(address)
const factory = Address.parse(SUBDOMAIN_V5.factory)
const boc = (c: Cell) => c.toBoc().toString('base64')
const addr = (a: Address) => boc(beginCell().storeAddress(a).endCell())
const label = beginCell().storeStringTail('alice').endCell()
const index = BigInt('0x' + label.hash().toString('hex')).toString()
const key = (name: string) => BigInt('0x' + createHash('sha256').update(name).digest('hex'))

function fixture(linked = false) {
  const root = Address.parse(
    linked ? 'EQCA14o1-VWhS2efqoh_9M1b_A9DtKTuoqfmkn83AbJzwnPi' : 'EQC3dNlesgVD8YbAazcauIrXBPfiVhMMr5YYk2in0Mtsz0Bz'
  )
  const records = Dictionary.empty(Dictionary.Keys.BigUint(256), Dictionary.Values.Cell())
  const state = { owner, parent, collection, item, index, delegated: true, invalidCode: '' }
  const getAccountInformation = async (target: string) => ({
    status: 'active' as const,
    balance: '0',
    code: boc(
      beginCell()
        .storeBit((target === item.toString()) !== (target === state.invalidCode))
        .endCell()
    ),
  })
  const runMethod = async (target: string, method: string, params?: unknown[]) => {
    const result = (...stack: unknown[]) => ({ exit_code: 0, stack })
    if (target === item.toString()) {
      if (method === 'get_nft_data') return result('-1', state.index, addr(collection), addr(state.owner))
      if (method === 'get_domain') return result(boc(label))
      if (method === 'dnsresolve' && params?.[1] === 0)
        return result('8', records.size ? boc(beginCell().storeDictDirect(records).endCell()) : null)
    }
    if (target === collection.toString()) {
      if (method === 'get_nft_address_by_index' && params?.[0] === state.index) return result(addr(state.item))
      if (method === 'get_parent_domain') return result(addr(parent))
      if (method === 'get_linked_admin') return result(addr(linked ? creator : factory))
    }
    if (target === factory.toString()) {
      expect(method).toBe(linked ? 'get_linked_collection_address' : 'get_collection_address')
      expect(params).toEqual((linked ? [parent, creator] : [parent]).map((a) => ({ type: 'slice', boc: addr(a) })))
      return result(addr(state.collection))
    }
    if (target === parent.toString()) {
      if (method === 'get_nft_data') return result('-1', '23', addr(root), addr(creator))
      if (method === (linked ? 'get_telemint_token_name' : 'get_domain'))
        return result(
          boc(
            beginCell()
              .storeStringTail(linked ? 'some_user' : 'example')
              .endCell()
          )
        )
      if (method === 'dnsresolve' && params?.[1] === key('dns_next_resolver').toString())
        return result(
          '8',
          boc(
            beginCell()
              .storeUint(0xba93, 16)
              .storeAddress(state.delegated ? collection : recipient)
              .endCell()
          )
        )
    }
    if (target === root.toString() && method === 'get_nft_address_by_index' && params?.[0] === '23')
      return result(addr(state.parent))
    throw new Error('Unexpected getter ' + method)
  }
  const bridge = { runMethod, getAccountInformation }
  const read = () => readNftDns(bridge, item.toString())
  const prepare = (action: Parameters<typeof prepareDnsAction>[4], revision = 'empty') =>
    prepareDnsAction(bridge, item.toString(), owner.toString(), revision, action, () => {})
  return { state, records, read, prepare }
}

it.each([false, true])('verifies the parent and edits the item only (Linked origin %s)', async (linked) => {
  const { state, records, read, prepare } = fixture(linked)
  const name = linked ? 'alice.some_user.t.me' : 'alice.example.ton'
  expect(await read()).toMatchObject({
    kind: 'subdomain',
    name,
    available: true,
    delegated: true,
    renewAt: null,
    winner: null,
  })
  state.delegated = false
  expect(await read()).toMatchObject({ delegated: false, available: true })
  const set = await prepare({ op: 'set', kind: 'wallet', value: owner.toString() })
  expect(set.review.name).toBe(name)
  expect(set.message.address).toBe(item.toString())
  const body = Cell.fromBase64(set.message.payload!).beginParse()
  expect(body.loadUint(32)).toBe(0x4eb1f0f9)
  body.skip(64)
  expect(body.loadUintBig(256)).toBe(key('wallet'))
  records.set(key('wallet'), body.loadRef())
  const changed = await read()
  expect(set.confirmed(changed)).toBe(true)
  await expect(set.check()).rejects.toMatchObject({ code: 'DNS_CHANGED' })
  const remove = await prepare({ op: 'delete', key: changed.records[0].key }, changed.revision)
  expect(Cell.fromBase64(remove.message.payload!).refs).toHaveLength(0)
  records.clear()
  expect(remove.confirmed(await read())).toBe(true)
  await expect(prepare({ op: 'renew', expectedDate: 1 })).rejects.toThrow()
  await expect(prepare({ op: 'claim', name })).rejects.toThrow()
  const transfer = await prepare({ op: 'transfer', recipient: recipient.toString() })
  expect(transfer.message.address).toBe(item.toString())
  state.owner = recipient
  expect(transfer.confirmed(await read())).toBe(true)
  await expect(transfer.check()).rejects.toMatchObject({ code: 'DNS_CHANGED' })
  await expect(prepare({ op: 'set', kind: 'wallet', value: owner.toString() })).rejects.toMatchObject({
    code: 'DNS_CHANGED',
  })
})

it('rejects unverified code, factory, parent, item and label before editing', async () => {
  for (const change of [
    { invalidCode: item.toString() },
    { invalidCode: collection.toString() },
    { collection: creator },
    { parent: creator },
    { item: creator },
    { index: '42' },
  ]) {
    const { state, prepare } = fixture()
    Object.assign(state, change)
    await expect(prepare({ op: 'set', kind: 'wallet', value: owner.toString() })).rejects.toThrow(
      /mismatch|Unsupported subdomain/
    )
  }
})
