import { describe, expect, it } from 'vitest'
import {
  PaymentNotificationSchema,
  WALLET_EVENT_CONTRACTS,
  walletCreateContract,
  walletDeleteContract,
  walletDeleteArchiveContract,
  walletGetStateContract,
  walletImportContract,
  walletUnlockContract,
  walletExportMnemonicContract,
  walletChangePasswordContract,
  walletCreateBackupChallengeContract,
  walletMarkBackupVerifiedContract,
  walletPayForXhrContract,
  walletSendContract,
  WalletStateSchema,
  WalletTransactionSchema,
  walletGetSnapshotContract,
  walletDecryptCommentContract,
} from '../wallet'

describe('wallet IPC contract', () => {
  const state = {
    isCreated: true,
    address: 'UQ-friendly',
    addressRaw: '0:raw',
    publicKey: 'ab'.repeat(32),
    balance: '1000000000',
  }

  it('validates the complete wallet state returned to the renderer', () => {
    expect(WalletStateSchema.parse(state)).toEqual(state)
    expect(walletGetStateContract.output.parse(state)).toEqual(state)
  })

  it('rejects non-decimal balances and missing required state', () => {
    expect(() => WalletStateSchema.parse({ ...state, balance: '-1' })).toThrow()
    expect(() => WalletStateSchema.parse({ ...state, publicKey: undefined })).toThrow()
  })

  it('derives all migrated wallet push channels from validated event contracts', () => {
    expect(WALLET_EVENT_CONTRACTS.map(({ channel }) => channel)).toEqual([
      'wallet:balance-updated',
      'wallet:state-changed',
      'wallet:new-transaction',
      'wallet:payment-req',
      'wallet:payment-made',
      'wallet:payment-failed',
      'wallet:snapshot-changed',
    ])
    expect(WALLET_EVENT_CONTRACTS[0].payload.parse(['42'])).toEqual(['42'])
    expect(() => WALLET_EVENT_CONTRACTS[0].payload.parse(['-1'])).toThrow()
    expect(() => WalletTransactionSchema.parse({ id: 'tx' })).toThrow()
  })

  it('accepts exactly 24 mnemonic words only on explicit secret flows', () => {
    const mnemonic = Array.from({ length: 24 }, (_, index) => `word${index}`)
    expect(walletCreateContract.input.parse([{}])).toEqual([{}])
    expect(walletCreateContract.input.parse([{ password: 'correct horse battery staple' }])).toBeDefined()
    expect(() => walletCreateContract.input.parse([{ password: 'short' }])).toThrow()
    const draft = { creationId: '741b22db-bfa2-4e2b-81d8-3b7bcdb9c097', sessionRevision: 1, mnemonic }
    expect(walletCreateContract.output.parse(draft)).toEqual(draft)
    expect(() => walletCreateContract.output.parse({ ...draft, mnemonic: mnemonic.slice(0, 12) })).toThrow()
    expect(() => walletCreateContract.output.parse({ ...state, mnemonic })).toThrow()
    expect(walletCreateContract.redaction).toBe('secret')
    expect(walletImportContract.input.parse([mnemonic, 'correct horse battery staple', 'v4R2'])).toBeDefined()
    expect(() => walletImportContract.input.parse([mnemonic, undefined, 'v4R2'])).toThrow()
    expect(() => walletImportContract.input.parse([mnemonic, 'correct horse battery staple', 'v4R1'])).toThrow()
  })

  it('enforces the wallet comment limit in UTF-8 bytes rather than characters', () => {
    expect(walletSendContract.input.parse(['UQ-recipient', '1', 'a'.repeat(123)])).toBeDefined()
    expect(walletSendContract.input.parse(['UQ-recipient', '1', 'private memo', true])).toEqual([
      'UQ-recipient',
      '1',
      'private memo',
      true,
    ])
    expect(() => walletSendContract.input.parse(['UQ-recipient', '1', '😀'.repeat(65)])).toThrow()
  })

  it('restricts XHR payment requests to an owning tonsite session', () => {
    expect(walletPayForXhrContract.caller).toBe('tonsite')
    expect(walletPayForXhrContract.authorization).toBe('owning-tonsite-session')
    expect(walletPayForXhrContract.rateLimit).toEqual({
      kind: 'fixed-window',
      maxRequests: 5,
      windowMs: 1_000,
      key: 'sender',
    })
    expect(() => walletPayForXhrContract.input.parse([{ url: 'file:///etc/passwd' }])).toThrow()
  })

  it('rate-limits password-authenticated operations in the main process', () => {
    for (const contract of [
      walletUnlockContract,
      walletExportMnemonicContract,
      walletChangePasswordContract,
      walletCreateBackupChallengeContract,
      walletMarkBackupVerifiedContract,
    ]) {
      expect(contract.rateLimit).toEqual({ kind: 'fixed-window', maxRequests: 5, windowMs: 60_000, key: 'sender' })
      expect(contract.redaction).toBe('secret')
    }
  })

  it('requires a password to delete a wallet', () => {
    expect(walletDeleteContract.input.parse(['correct horse battery staple'])).toEqual(['correct horse battery staple'])
    expect(() => walletDeleteContract.input.parse([])).toThrow()
    expect(() => walletDeleteContract.input.parse(['short'])).toThrow()
    expect(walletDeleteContract.redaction).toBe('secret')
  })

  it('requires a scoped reference to delete an old wallet backup', () => {
    const target = { walletId: 'legacy', archiveId: '1780000000000-42c55a1a-069e-448b-8585-529a08a0192c' }
    expect(walletDeleteArchiveContract.input.parse([target])).toEqual([target])
    expect(() => walletDeleteArchiveContract.input.parse([{ ...target, archiveId: '../wallet-key.dat' }])).toThrow()
    expect(() => walletDeleteArchiveContract.input.parse([])).toThrow()
  })

  it('validates payment notifications before renderer delivery', () => {
    const notification = {
      id: 'payment-1',
      domain: 'example.com',
      url: 'https://example.com/resource',
      amount: '100000000',
      payTo: '0:' + 'ab'.repeat(32),
      status: 'pending' as const,
    }
    expect(PaymentNotificationSchema.parse(notification)).toEqual(notification)
    expect(() => PaymentNotificationSchema.parse({ ...notification, amount: '-1' })).toThrow()
  })

  it('exposes versioned view snapshots without the signed operation journal', () => {
    const view = walletGetSnapshotContract.output.parse({
      ...state,
      revision: 5,
      sessionRevision: 2,
      transactions: [],
      operations: [{ boc: 'signed' }],
    })
    expect(view).toMatchObject({ revision: 5, sessionRevision: 2, transactions: [] })
    expect(view).not.toHaveProperty('operations')
    expect(() => walletGetSnapshotContract.output.parse({ ...view, revision: -1 })).toThrow()
    expect(walletDecryptCommentContract.caller).toBe('main-renderer')
    expect(walletDecryptCommentContract.redaction).toBe('secret')
    expect(() => walletDecryptCommentContract.input.parse([{ sender: 'sender', body: 'x'.repeat(8193) }])).toThrow()
  })
})
