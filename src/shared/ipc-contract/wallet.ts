import { z } from 'zod'
import { defineEvent, defineRequest } from './definition'
import { WALLET_CONTRACT_CHANNELS } from './channels'
import { WALLET_MAX_COMMENT_BYTES } from '../constants'
import { MAX_SWAP_SLIPPAGE_BPS, MIN_SWAP_SLIPPAGE_BPS, SWAP_PROTOCOLS, SWAP_ROUTE_PREFERENCES } from '../wallet-swap'

export const WalletStateSchema = z.object({
  isCreated: z.boolean(),
  address: z.string(),
  addressRaw: z.string(),
  publicKey: z.string(),
  balance: z.string().regex(/^\d+$/),
  decryptFailed: z.boolean().optional(),
  systemStorageBlocked: z.boolean().optional(),
  weakEncryption: z.boolean().optional(),
  isLocked: z.boolean().optional(),
  needsPasswordSetup: z.boolean().optional(),
  passwordProtected: z.boolean().optional(),
  backupVerified: z.boolean().optional(),
  walletVersion: z.enum(['v3R1', 'v3R2', 'v4R2', 'v5R1']).optional(),
})

export type WalletState = z.infer<typeof WalletStateSchema>

export const WalletTransactionSchema = z.object({
  execution: z.enum(['succeeded', 'failed', 'partial', 'unknown']).optional(),
  operationId: z.string().optional(),
  operationState: z.string().optional(),
  dnsAuctionDomain: z.string().max(130).optional(),
  reserveKeyRegistration: z.boolean().optional(),
  reserveKeyHashes: z
    .object({ mlHash: z.string().regex(/^[a-f0-9]{128}$/), slhHash: z.string().regex(/^[a-f0-9]{128}$/) })
    .optional(),
  jetton: z
    .object({
      master: z.string().min(1),
      sender: z.string().min(1),
      amount: z.string().regex(/^\d+$/),
      symbol: z.string().optional(),
      decimals: z.number().int().min(0).max(255).optional(),
      settlement: z.enum(['confirmed', 'failed']).optional(),
    })
    .optional(),
  nft: z
    .object({
      address: z.string().min(1),
      sender: z.string().min(1),
      name: z.string().optional(),
      collection: z.string().optional(),
    })
    .optional(),
  id: z.string().min(1),
  type: z.enum(['send', 'receive', 'x402']),
  amount: z.string().regex(/^\d+$/),
  address: z.string().min(1),
  timestamp: z.number().finite().nonnegative(),
  status: z.enum(['pending', 'confirmed', 'failed']),
  hash: z.string().optional(),
  lt: z.string().optional(),
  fee: z.string().optional(),
  comment: z.string().optional(),
  commentEncrypted: z.boolean().optional(),
  encryptedComment: z.object({ sender: z.string(), body: z.string().max(8192) }).optional(),
  x402Domain: z.string().optional(),
  x402Url: z.string().optional(),
})

export type WalletTransaction = z.infer<typeof WalletTransactionSchema>

const WalletProfileIdSchema = z.union([z.literal('legacy'), z.uuid()])
const WalletProfileNameSchema = z.string().trim().min(1).max(48)
export const WalletProfileSchema = z.object({
  id: WalletProfileIdSchema,
  name: WalletProfileNameSchema.nullable(),
  number: z.number().int().positive().optional(),
  address: z.string(),
  addressRaw: z.string(),
})
export const WalletProfilesSchema = z.object({
  activeId: WalletProfileIdSchema.nullable(),
  profiles: z.array(WalletProfileSchema),
  passwordShared: z.boolean().optional(),
  needsPreviousPassword: z.boolean().optional(),
  nextNumber: z.number().int().positive().optional(),
})
export type WalletProfiles = z.infer<typeof WalletProfilesSchema>

export const WalletSnapshotSchema = WalletStateSchema.extend({
  revision: z.number().int().nonnegative().safe(),
  sessionRevision: z.number().int().nonnegative().safe(),
  transactions: z.array(WalletTransactionSchema),
  accounts: WalletProfilesSchema.optional(),
})
export type WalletSnapshot = z.infer<typeof WalletSnapshotSchema>

export const DnsResolveResultSchema = z
  .object({
    wallet: z.string().nullable(),
    site_adnl: z.string().nullable(),
    has_storage: z.boolean(),
    storage_bag_id: z.string().nullable(),
    next_resolver: z.string().nullable(),
    owner: z.string().nullable(),
    nft_address: z.string().nullable(),
    collection: z.string().nullable(),
    editor: z.string().nullable(),
    initialized: z.boolean(),
    expiring_at: z.number().int().nonnegative().nullable(),
    text_records: z.record(z.string(), z.string()).optional(),
  })
  .passthrough()
export type DnsResolveResult = z.infer<typeof DnsResolveResultSchema>

export const PaymentNotificationSchema = z.object({
  id: z.string().min(1).max(256),
  domain: z.string().min(1).max(253),
  url: z.string().max(16_384),
  amount: z.string().regex(/^\d+$/),
  payTo: z.string().min(1),
  payToFriendly: z.string().optional(),
  status: z.enum(['pending', 'approved', 'rejected', 'completed', 'failed']),
  error: z.string().optional(),
})
export type PaymentNotification = z.infer<typeof PaymentNotificationSchema>

const RecoveryMnemonicSchema = z.array(z.string().min(1).max(32)).length(24)
const WalletPasswordSchema = z.string().min(10).max(256)
const WalletVersionSchema = z.enum(['v3R1', 'v3R2', 'v4R2', 'v5R1'])
export const WalletAccountCandidateSchema = z.object({
  version: WalletVersionSchema,
  address: z.string().min(1),
  addressRaw: z.string().min(1),
  balance: z.string().regex(/^\d+$/).nullable(),
})
export type WalletAccountCandidate = z.infer<typeof WalletAccountCandidateSchema>
const MutationSchema = z.object({ success: z.literal(true) })
const mainBase = {
  direction: 'request' as const,
  caller: 'main-renderer' as const,
  authorization: 'main-window' as const,
  rateLimit: { kind: 'none' as const },
  redaction: 'sensitive' as const,
}
const passwordRateLimit = { kind: 'fixed-window' as const, maxRequests: 5, windowMs: 60_000, key: 'sender' as const }

export const walletCreateContract = defineRequest({
  ...mainBase,
  channel: WALLET_CONTRACT_CHANNELS.create,
  input: z.tuple([
    z.object({
      password: WalletPasswordSchema.optional(),
      additional: z.literal(true).optional(),
    }),
  ]),
  output: z.object({
    creationId: z.uuid(),
    sessionRevision: z.number().int().nonnegative().safe(),
    mnemonic: RecoveryMnemonicSchema,
  }),
  errors: ['WALLET_ALREADY_EXISTS', 'WALLET_PASSWORD_REQUIRED', 'INVALID_PASSWORD', 'WALLET_CREATE_FAILED'],
  redaction: 'secret',
})

export const walletCancelCreationContract = defineRequest({
  ...mainBase,
  channel: WALLET_CONTRACT_CHANNELS.cancelCreation,
  input: z.tuple([z.uuid()]),
  output: MutationSchema,
  errors: ['WALLET_CREATION_CANCEL_FAILED'],
})

export const walletGetStateContract = defineRequest({
  channel: WALLET_CONTRACT_CHANNELS.getState,
  direction: 'request',
  caller: 'main-renderer',
  authorization: 'main-window',
  rateLimit: { kind: 'none' },
  input: z.tuple([]),
  output: WalletStateSchema,
  errors: ['WALLET_STATE_UNAVAILABLE'],
  redaction: 'sensitive',
})
export const walletGetSnapshotContract = defineRequest({
  ...mainBase,
  channel: WALLET_CONTRACT_CHANNELS.getSnapshot,
  input: z.tuple([]),
  output: WalletSnapshotSchema,
  errors: ['WALLET_STATE_UNAVAILABLE'],
})
export const WalletArchiveReferenceSchema = z.object({
  walletId: WalletProfileIdSchema,
  archiveId: z.string().regex(/^\d{13}-[a-f0-9-]{36}$/),
})
const WalletArchiveSchema = WalletArchiveReferenceSchema.extend({
  address: z.string(),
  date: z.number().int().nonnegative(),
})
export type WalletArchiveReference = z.infer<typeof WalletArchiveReferenceSchema>
export type WalletArchive = z.infer<typeof WalletArchiveSchema>

export const walletListArchivesContract = defineRequest({
  ...mainBase,
  channel: WALLET_CONTRACT_CHANNELS.listArchives,
  input: z.tuple([]),
  output: z.array(WalletArchiveSchema),
  errors: ['WALLET_ARCHIVES_UNAVAILABLE'],
})
export const walletRestoreArchiveContract = defineRequest({
  ...mainBase,
  channel: WALLET_CONTRACT_CHANNELS.restoreArchive,
  rateLimit: passwordRateLimit,
  input: z.tuple([WalletArchiveReferenceSchema, WalletPasswordSchema.optional(), WalletPasswordSchema]),
  output: WalletStateSchema,
  errors: ['WALLET_RESTORE_FAILED', 'INVALID_PASSWORD', 'WALLET_ALREADY_EXISTS'],
  redaction: 'secret',
})

export const walletDeleteArchiveContract = defineRequest({
  ...mainBase,
  channel: WALLET_CONTRACT_CHANNELS.deleteArchive,
  input: z.tuple([WalletArchiveReferenceSchema]),
  output: MutationSchema,
  errors: ['WALLET_NOT_FOUND', 'WALLET_DELETE_FAILED', 'USER_CANCELLED'],
})

export const walletSelectAccountContract = defineRequest({
  ...mainBase,
  channel: WALLET_CONTRACT_CHANNELS.selectAccount,
  input: z.tuple([WalletProfileIdSchema]),
  output: MutationSchema,
  errors: ['WALLET_SELECT_FAILED'],
})
export const walletRenameAccountContract = defineRequest({
  ...mainBase,
  channel: WALLET_CONTRACT_CHANNELS.renameAccount,
  input: z.tuple([WalletProfileIdSchema, WalletProfileNameSchema]),
  output: MutationSchema,
  errors: ['WALLET_RENAME_FAILED'],
})
export const walletDecryptCommentContract = defineRequest({
  ...mainBase,
  channel: WALLET_CONTRACT_CHANNELS.decryptComment,
  input: z.tuple([z.object({ sender: z.string().min(1).max(128), body: z.string().min(1).max(8192) })]),
  output: z.string(),
  errors: ['WALLET_LOCKED', 'ENCRYPTED_COMMENT_UNAVAILABLE'],
  redaction: 'secret',
})
export const walletRetrySystemStorageContract = defineRequest({
  ...mainBase,
  channel: WALLET_CONTRACT_CHANNELS.retrySystemStorage,
  input: z.tuple([]),
  output: MutationSchema,
  errors: ['WALLET_SYSTEM_STORAGE_AVAILABLE'],
})
export const walletGetBalanceContract = defineRequest({
  ...mainBase,
  channel: WALLET_CONTRACT_CHANNELS.getBalance,
  input: z.tuple([]),
  output: z.string().regex(/^\d+$/),
  errors: ['WALLET_UNAVAILABLE', 'BALANCE_READ_FAILED'],
})
export const walletResolveRecipientContract = defineRequest({
  ...mainBase,
  channel: WALLET_CONTRACT_CHANNELS.resolveRecipient,
  input: z.tuple([z.string().min(1).max(1_024)]),
  output: z.object({ address: z.string().min(1), domain: z.string().optional() }),
  errors: ['INVALID_RECIPIENT', 'DNS_RESOLUTION_FAILED', 'BRIDGE_DISCONNECTED'],
})
const WalletSendJettonSchema = z.object({
  master: z.string().min(1).max(64),
  decimals: z.number().int().min(0).max(255),
})
export type WalletSendJetton = z.infer<typeof WalletSendJettonSchema>

const transferComment = z
  .string()
  .refine((value) => new TextEncoder().encode(value).length <= WALLET_MAX_COMMENT_BYTES)
  .optional()

export const walletSendContract = defineRequest({
  ...mainBase,
  channel: WALLET_CONTRACT_CHANNELS.send,
  input: z.tuple([
    z.string().min(1).max(1_024),
    z.string().regex(/^\d+$/),
    transferComment,
    z.boolean().optional(),
    z.string().uuid().optional(),
    WalletSendJettonSchema.optional(),
    z.number().int().nonnegative().safe().optional(),
  ]),
  output: WalletTransactionSchema,
  errors: [
    'WALLET_UNAVAILABLE',
    'BRIDGE_DISCONNECTED',
    'INVALID_RECIPIENT',
    'DNS_RESOLUTION_FAILED',
    'BALANCE_READ_FAILED',
    'TRANSFER_PREFLIGHT_FAILED',
    'INVALID_AMOUNT',
    'COMMENT_TOO_LONG',
    'ENCRYPTED_COMMENT_UNAVAILABLE',
    'INSUFFICIENT_BALANCE',
    'WALLET_LOCKED',
    'WALLET_PASSWORD_REQUIRED',
    'WALLET_BACKUP_REQUIRED',
    'USER_CANCELLED',
    'SIGNING_FAILED',
    'TRANSFER_EXPIRED',
    'TRANSACTION_PENDING',
    'OPERATION_CONFLICT',
    'JOURNAL_UNREADABLE',
    'JOURNAL_LOCKED',
    'IDENTITY_CHANGED',
    'INVALID_ACCOUNT',
  ],
  redaction: 'secret',
})
const SwapMasterSchema = z.union([z.literal('native'), z.string().regex(/^[A-Za-z0-9_-]{48}$/)])
const SwapAssetSchema = z.object({
  master: SwapMasterSchema,
  name: z.string().min(1).max(100),
  symbol: z.string().min(1).max(24),
  decimals: z.number().int().min(0).max(18),
  aliases: z.array(z.string().max(67)).max(2).optional(),
})
const SwapRoutePreferenceSchema = z.enum(SWAP_ROUTE_PREFERENCES)
const SwapSlippageSchema = z.number().int().min(MIN_SWAP_SLIPPAGE_BPS).max(MAX_SWAP_SLIPPAGE_BPS)
const SwapUnitsSchema = z.string().regex(/^\d{1,37}$/)
const SwapQuoteSchema = z.object({
  id: z.string().uuid(),
  from: SwapAssetSchema,
  to: SwapAssetSchema,
  amount: SwapUnitsSchema,
  receive: SwapUnitsSchema,
  minReceived: SwapUnitsSchema,
  slippageBps: SwapSlippageSchema,
  gas: SwapUnitsSchema,
  protocol: z.enum(SWAP_PROTOCOLS),
  routePreference: SwapRoutePreferenceSchema,
  expiresAt: z.number().int().positive(),
})
export type WalletSwapQuote = z.infer<typeof SwapQuoteSchema>

export const walletGetSwapAssetsContract = defineRequest({
  ...mainBase,
  channel: WALLET_CONTRACT_CHANNELS.getSwapAssets,
  input: z.tuple([]),
  output: z.array(SwapAssetSchema).max(2_000),
  rateLimit: { kind: 'fixed-window', maxRequests: 5, windowMs: 5_000, key: 'sender' },
  errors: ['RATE_LIMITED'],
})

export const walletGetSwapAssetLogoContract = defineRequest({
  ...mainBase,
  channel: WALLET_CONTRACT_CHANNELS.getSwapAssetLogo,
  input: z.tuple([SwapMasterSchema]),
  output: z.string().startsWith('data:image/').nullable(),
  rateLimit: { kind: 'fixed-window', maxRequests: 80, windowMs: 5_000, key: 'sender' },
  errors: ['RATE_LIMITED', 'INVALID_INPUT'],
})

export const walletGetSwapJettonBalanceContract = defineRequest({
  ...mainBase,
  channel: WALLET_CONTRACT_CHANNELS.getSwapJettonBalance,
  input: z.tuple([z.string().regex(/^[A-Za-z0-9_-]{48}$/)]),
  output: SwapUnitsSchema,
  rateLimit: { kind: 'fixed-window', maxRequests: 10, windowMs: 5_000, key: 'sender' },
  errors: ['WALLET_LOCKED', 'BRIDGE_DISCONNECTED', 'SWAP_BALANCE', 'IDENTITY_CHANGED'],
})

export const walletQuoteSwapContract = defineRequest({
  ...mainBase,
  channel: WALLET_CONTRACT_CHANNELS.quoteSwap,
  input: z.tuple([
    SwapMasterSchema,
    SwapMasterSchema,
    z.string().regex(/^\d{0,37}(?:\.\d{0,18})?$/),
    SwapSlippageSchema,
    SwapRoutePreferenceSchema,
  ]),
  output: SwapQuoteSchema,
  rateLimit: { kind: 'fixed-window', maxRequests: 8, windowMs: 5_000, key: 'sender' },
  errors: ['WALLET_LOCKED', 'SWAP_UNAVAILABLE', 'SWAP_NO_ROUTE', 'SWAP_INVALID_ROUTE', 'SWAP_EXPIRED'],
})

export const walletExecuteSwapContract = defineRequest({
  ...mainBase,
  channel: WALLET_CONTRACT_CHANNELS.executeSwap,
  input: z.tuple([z.string().uuid()]),
  output: z.enum(['sent', 'unconfirmed']),
  errors: [
    'WALLET_LOCKED',
    'BRIDGE_DISCONNECTED',
    'SWAP_EXPIRED',
    'SWAP_UNAVAILABLE',
    'SWAP_INVALID_ROUTE',
    'SWAP_BALANCE',
    'SWAP_SEND_FAILED',
    'INSUFFICIENT_BALANCE',
    'USER_CANCELLED',
    'TRANSFER_EXPIRED',
    'TRANSFER_PREFLIGHT_FAILED',
    'TRANSACTION_PENDING',
    'IDENTITY_CHANGED',
  ],
  redaction: 'secret',
})

export const walletGetHistoryContract = defineRequest({
  ...mainBase,
  channel: WALLET_CONTRACT_CHANNELS.getHistory,
  input: z.tuple([z.number().int().min(1).max(1_000).optional()]),
  output: z.array(WalletTransactionSchema),
  errors: ['WALLET_HISTORY_FAILED'],
})
const thumbnailKey = z.string().regex(/^[a-f0-9]{64}$/)
const nftSession = z.number().int().nonnegative().safe()
const assetOffset = z.number().int().nonnegative().safe()
const assetPage = z.union([
  assetOffset,
  z.object({ offset: assetOffset, session: nftSession, background: z.boolean() }).strict(),
])
export type WalletAssetPageQuery = z.infer<typeof assetPage>
const WalletJettonSchema = z.object({
  master: z.string().min(1),
  balance: z.string().regex(/^\d+$/),
  name: z.string().optional(),
  logo: z.string().optional(),
  thumbnailKey: thumbnailKey.optional(),
  symbol: z.string().optional(),
  decimals: z.number().int().min(0).max(255).optional(),
})
export type WalletJetton = z.infer<typeof WalletJettonSchema>

export const walletGetJettonsContract = defineRequest({
  ...mainBase,
  channel: WALLET_CONTRACT_CHANNELS.getJettons,
  input: z.tuple([assetPage]),
  output: z.discriminatedUnion('status', [
    z.object({ status: z.literal('disabled') }),
    z.object({
      status: z.literal('ready'),
      jettons: z.array(WalletJettonSchema),
      nextOffset: z.number().int().positive().safe().nullable(),
    }),
  ]),
  errors: ['WALLET_JETTONS_FAILED', 'WALLET_LOCKED', 'WALLET_UNAVAILABLE', 'IDENTITY_CHANGED'],
})
const nftDnsKind = z.enum(['ton', 'telegram', 'subdomain'])
const WalletNftSchema = z.object({
  address: z.string().min(1),
  name: z.string().optional(),
  collection: z.string().optional(),
  thumbnail: z.string().optional(),
  thumbnailKey: thumbnailKey.optional(),
  description: z.string().optional(),
  dnsKind: nftDnsKind.optional(),
  collectionDescription: z.string().optional(),
  collectionAddress: z.string().optional(),
  ownerAddress: z.string().optional(),
  index: z.string().regex(/^\d+$/).optional(),
  onSale: z.boolean().optional(),
  attributes: z.array(z.object({ label: z.string(), value: z.string() })).optional(),
})
export type WalletNft = z.infer<typeof WalletNftSchema>

const nftAddress = z.string().min(1).max(80)
const dnsKey = z.string().regex(/^[a-f0-9]{64}$/)
const dnsRevision = z.union([dnsKey, z.literal('empty')])
const nftDnsRecord = z.object({
  key: dnsKey,
  kind: z.enum(['wallet', 'adnl', 'siteStorage', 'storageBag', 'messenger', 'resolver', 'text', 'unknown']),
  value: z.string(),
})
export const walletNftDnsContract = defineRequest({
  ...mainBase,
  channel: WALLET_CONTRACT_CHANNELS.nftDns,
  input: z.tuple([nftAddress]),
  output: z.object({
    name: z.string(),
    renewAt: z.number().int().positive().nullable(),
    kind: nftDnsKind,
    session: nftSession,
    revision: dnsRevision,
    claimable: z.boolean().optional(),
    delegated: z.boolean().optional(),
    editable: z.boolean(),
    records: z.array(nftDnsRecord),
  }),
  errors: ['WALLET_DNS_FAILED', 'IDENTITY_CHANGED', 'WALLET_LOCKED', 'BRIDGE_DISCONNECTED'],
})
export type WalletNftDnsInfo = z.infer<typeof walletNftDnsContract.output>
const nftDnsAction = z.discriminatedUnion('op', [
  z
    .object({
      op: z.literal('set'),
      kind: z.enum(['wallet', 'adnl', 'siteStorage', 'storageBag', 'messenger', 'resolver', 'text']),
      key: dnsKey.optional(),
      category: z.string().min(1).max(126).optional(),
      value: z.string().max(8192),
    })
    .strict(),
  z
    .object({
      op: z.literal('transfer'),
      recipient: nftAddress,
      comment: transferComment,
      encrypted: z.boolean().optional(),
    })
    .strict(),
  z.object({ op: z.literal('claim'), name: z.string().max(130) }).strict(),
  z.object({ op: z.literal('renew'), expectedDate: z.number().int().positive().safe() }).strict(),
  z.object({ op: z.literal('delete'), key: dnsKey }).strict(),
])
export const walletChangeNftDnsContract = defineRequest({
  ...mainBase,
  channel: WALLET_CONTRACT_CHANNELS.changeNftDns,
  redaction: 'secret',
  input: z.tuple([
    z.object({ address: nftAddress, session: nftSession, revision: dnsRevision, action: nftDnsAction }).strict(),
  ]),
  output: z.enum(['confirmed', 'pending', 'cancelled']),
  errors: [
    'WALLET_DNS_FAILED',
    'INVALID_DNS_RECORD',
    'ENCRYPTED_COMMENT_UNAVAILABLE',
    'DNS_CHANGED',
    'IDENTITY_CHANGED',
    'WALLET_LOCKED',
    'WALLET_BACKUP_REQUIRED',
    'BRIDGE_DISCONNECTED',
    'INSUFFICIENT_BALANCE',
    'TRANSACTION_PENDING',
  ],
})
export type WalletNftDnsRequest = z.infer<typeof walletChangeNftDnsContract.input>[0]
export const walletGetNftsContract = defineRequest({
  ...mainBase,
  channel: WALLET_CONTRACT_CHANNELS.getNfts,
  input: z.tuple([z.union([assetPage, z.object({ wonForSession: nftSession }).strict()])]),
  output: z.discriminatedUnion('status', [
    z.object({ status: z.literal('disabled') }),
    z.object({
      status: z.literal('ready'),
      session: nftSession,
      nfts: z.array(WalletNftSchema),
      nextOffset: z.number().int().positive().safe().nullable(),
    }),
  ]),
  errors: ['WALLET_NFTS_FAILED', 'WALLET_LOCKED', 'WALLET_UNAVAILABLE', 'IDENTITY_CHANGED'],
})
export const walletGetAssetThumbnailContract = defineRequest({
  ...mainBase,
  channel: WALLET_CONTRACT_CHANNELS.getAssetThumbnail,
  input: z.tuple([thumbnailKey]),
  output: z.string().startsWith('data:image/').nullable(),
  errors: ['IDENTITY_CHANGED', 'WALLET_LOCKED'],
})
export const walletClearHistoryContract = defineRequest({
  ...mainBase,
  channel: WALLET_CONTRACT_CHANNELS.clearHistory,
  input: z.tuple([]),
  output: z.object({ success: z.literal(true) }),
  errors: ['WALLET_HISTORY_CLEAR_FAILED'],
})
export const walletExportKeyContract = defineRequest({
  ...mainBase,
  channel: WALLET_CONTRACT_CHANNELS.exportKey,
  input: z.tuple([]),
  output: z.object({ publicKey: z.string(), address: z.string(), addressRaw: z.string() }),
  errors: ['WALLET_NOT_FOUND'],
  redaction: 'sensitive',
})
const paymentDecision = <const TChannel extends string>(channel: TChannel) =>
  defineRequest({
    ...mainBase,
    channel,
    input: z.tuple([z.string().min(1).max(256)]),
    output: z.object({ success: z.literal(true) }),
    errors: ['INVALID_PAYMENT_ID', 'PAYMENT_DECISION_FAILED'],
  })
export const walletApprovePaymentContract = paymentDecision(WALLET_CONTRACT_CHANNELS.approvePayment)
export const walletRejectPaymentContract = paymentDecision(WALLET_CONTRACT_CHANNELS.rejectPayment)
export const walletPayForXhrContract = defineRequest({
  direction: 'request',
  channel: WALLET_CONTRACT_CHANNELS.payForXhr,
  caller: 'tonsite',
  authorization: 'owning-tonsite-session',
  rateLimit: { kind: 'fixed-window', maxRequests: 5, windowMs: 1_000, key: 'sender' },
  input: z.tuple([
    z.object({
      url: z
        .string()
        .url()
        .max(16_384)
        .refine((value) => {
          const protocol = new URL(value).protocol
          return protocol === 'http:' || protocol === 'https:'
        }),
    }),
  ]),
  output: MutationSchema,
  errors: ['RATE_LIMITED', 'INVALID_URL', 'CROSS_ORIGIN', 'PAYMENT_FAILED'],
  redaction: 'secret',
})
export type WalletImportTarget = { kind: 'primary' } | { kind: 'add' } | { kind: 'recover'; walletId: string }

export const walletImportContract = defineRequest({
  ...mainBase,
  channel: WALLET_CONTRACT_CHANNELS.importWallet,
  input: z.tuple([
    RecoveryMnemonicSchema,
    WalletPasswordSchema,
    WalletVersionSchema,
    z.union([z.literal(true), WalletProfileIdSchema]).optional(),
  ]),
  output: WalletStateSchema,
  errors: [
    'INVALID_MNEMONIC',
    'WALLET_PASSWORD_REQUIRED',
    'INVALID_PASSWORD',
    'WALLET_IMPORT_FAILED',
    'WALLET_ALREADY_EXISTS',
    'WALLET_RECOVERY_MISMATCH',
    'USER_CANCELLED',
  ],
  redaction: 'secret',
})
export const walletDiscoverAccountsContract = defineRequest({
  ...mainBase,
  channel: WALLET_CONTRACT_CHANNELS.discoverAccounts,
  input: z.tuple([RecoveryMnemonicSchema]),
  output: z.array(WalletAccountCandidateSchema).length(4),
  errors: ['INVALID_MNEMONIC', 'BRIDGE_DISCONNECTED', 'ACCOUNT_DISCOVERY_FAILED'],
  redaction: 'secret',
})
export const walletExportMnemonicContract = defineRequest({
  ...mainBase,
  rateLimit: passwordRateLimit,
  channel: WALLET_CONTRACT_CHANNELS.exportMnemonic,
  input: z.tuple([WalletPasswordSchema.optional(), WalletProfileIdSchema.optional()]),
  output: z.object({ mnemonic: RecoveryMnemonicSchema }),
  errors: ['USER_CANCELLED', 'INVALID_PASSWORD', 'MNEMONIC_UNAVAILABLE'],
  redaction: 'secret',
})
export const walletEstimateReserveKeyFeeContract = defineRequest({
  ...mainBase,
  channel: WALLET_CONTRACT_CHANNELS.estimateReserveKeyFee,
  rateLimit: { kind: 'fixed-window', maxRequests: 5, windowMs: 5000, key: 'sender' },
  input: z.tuple([]),
  output: z.string().regex(/^[1-9]\d*$/),
  errors: ['TRANSFER_PREFLIGHT_FAILED', 'INSUFFICIENT_BALANCE', 'BRIDGE_DISCONNECTED', 'WALLET_BACKUP_REQUIRED'],
})
export const walletPublishReserveKeysContract = defineRequest({
  ...mainBase,
  rateLimit: passwordRateLimit,
  channel: WALLET_CONTRACT_CHANNELS.publishReserveKeys,
  input: z.tuple([WalletPasswordSchema.optional()]),
  output: WalletTransactionSchema,
  errors: [
    'WALLET_UNAVAILABLE',
    'WALLET_LOCKED',
    'WALLET_BACKUP_REQUIRED',
    'INVALID_PASSWORD',
    'MNEMONIC_UNAVAILABLE',
    'BRIDGE_DISCONNECTED',
    'USER_CANCELLED',
    'INSUFFICIENT_BALANCE',
    'TRANSACTION_PENDING',
    'SEND_IN_PROGRESS',
    'IDENTITY_CHANGED',
    'RESERVE_KEY_PUBLICATION_FAILED',
  ],
  redaction: 'secret',
})
export const walletDeleteContract = defineRequest({
  ...mainBase,
  rateLimit: passwordRateLimit,
  channel: WALLET_CONTRACT_CHANNELS.deleteWallet,
  input: z.tuple([WalletPasswordSchema, WalletProfileIdSchema.optional()]),
  output: WalletStateSchema,
  errors: [
    'WALLET_NOT_FOUND',
    'WALLET_PASSWORD_REQUIRED',
    'INVALID_PASSWORD',
    'WALLET_DELETE_FAILED',
    'USER_CANCELLED',
  ],
  redaction: 'secret',
})
export const walletUnlockContract = defineRequest({
  ...mainBase,
  rateLimit: passwordRateLimit,
  channel: WALLET_CONTRACT_CHANNELS.unlock,
  input: z.tuple([WalletPasswordSchema, WalletPasswordSchema.optional()]),
  output: WalletStateSchema,
  errors: ['WALLET_NOT_FOUND', 'INVALID_PASSWORD', 'WALLET_PREVIOUS_PASSWORD_REQUIRED', 'WALLET_UNLOCK_FAILED'],
  redaction: 'secret',
})
export const walletLockContract = defineRequest({
  ...mainBase,
  channel: WALLET_CONTRACT_CHANNELS.lock,
  input: z.tuple([]),
  output: WalletStateSchema,
  errors: ['WALLET_NOT_FOUND'],
})
export const walletSetupPasswordContract = defineRequest({
  ...mainBase,
  channel: WALLET_CONTRACT_CHANNELS.setupPassword,
  input: z.tuple([WalletPasswordSchema]),
  output: WalletStateSchema,
  errors: ['WALLET_NOT_FOUND', 'WALLET_PASSWORD_SETUP_FAILED'],
  redaction: 'secret',
})
export const walletMarkBackupVerifiedContract = defineRequest({
  ...mainBase,
  rateLimit: passwordRateLimit,
  channel: WALLET_CONTRACT_CHANNELS.markBackupVerified,
  input: z.tuple([
    z.uuid(),
    WalletPasswordSchema.optional(),
    z.array(z.string().min(1).max(32)).length(3),
    z.uuid().optional(),
  ]),
  output: WalletStateSchema,
  errors: ['WALLET_NOT_FOUND', 'BACKUP_VERIFICATION_FAILED'],
  redaction: 'secret',
})
export const walletCreateBackupChallengeContract = defineRequest({
  ...mainBase,
  rateLimit: passwordRateLimit,
  channel: WALLET_CONTRACT_CHANNELS.createBackupChallenge,
  input: z.tuple([WalletPasswordSchema.optional(), z.uuid().optional()]),
  output: z.object({
    challengeId: z.string().uuid(),
    indexes: z.array(z.number().int().min(0).max(23)).length(3),
  }),
  errors: ['WALLET_NOT_FOUND', 'INVALID_PASSWORD', 'BACKUP_CHALLENGE_FAILED'],
  redaction: 'secret',
})
export const walletChangePasswordContract = defineRequest({
  ...mainBase,
  rateLimit: passwordRateLimit,
  channel: WALLET_CONTRACT_CHANNELS.changePassword,
  input: z.tuple([WalletPasswordSchema, WalletPasswordSchema]),
  output: WalletStateSchema,
  errors: ['WALLET_NOT_FOUND', 'INVALID_PASSWORD', 'WALLET_PASSWORD_CHANGE_FAILED'],
  redaction: 'secret',
})
export const walletPageOpenContract = defineRequest({
  ...mainBase,
  channel: WALLET_CONTRACT_CHANNELS.pageOpen,
  input: z.tuple([z.boolean()]),
  output: MutationSchema,
  errors: ['WALLET_PAGE_STATE_FAILED'],
})
export const walletSensitiveDisplayContract = defineRequest({
  ...mainBase,
  channel: WALLET_CONTRACT_CHANNELS.sensitiveDisplay,
  input: z.tuple([z.boolean()]),
  output: MutationSchema,
  errors: ['SENSITIVE_DISPLAY_FAILED'],
  redaction: 'sensitive',
})
const auctionDomain = z
  .string()
  .max(130)
  .regex(/^[a-z0-9][a-z0-9-]{2,124}[a-z0-9]\.ton$/)
const bidAmount = z.string().regex(/^[1-9][0-9]{0,18}$/)
const auctionTime = z.number().int().positive().safe()
export const dnsLookupContract = defineRequest({
  ...mainBase,
  channel: WALLET_CONTRACT_CHANNELS.dnsLookup,
  input: z.tuple([auctionDomain]),
  output: z.object({
    state: z.enum(['available', 'auction', 'taken', 'expired', 'reserved']),
    item: z.string(),
    owner: z.string().optional(),
    minimum: bidAmount.optional(),
    highest: z.string().optional(),
    bidder: z.string().optional(),
    end: auctionTime.optional(),
    duration: auctionTime.optional(),
  }),
  errors: ['BRIDGE_DISCONNECTED', 'DNS_RESOLUTION_FAILED'],
})
export type DnsListing = z.infer<typeof dnsLookupContract.output>
export const dnsBidContract = defineRequest({
  ...mainBase,
  channel: WALLET_CONTRACT_CHANNELS.dnsBid,
  input: z.tuple([
    z
      .object({
        domain: auctionDomain,
        amount: bidAmount,
        state: z.enum(['available', 'auction']),
        minimum: bidAmount,
        end: auctionTime.optional(),
      })
      .strict(),
  ]),
  output: z.enum(['submitted', 'pending', 'cancelled', 'changed', 'wallet', 'balance', 'failed']),
  errors: ['BRIDGE_DISCONNECTED', 'DNS_BID_FAILED'],
})
export type DnsBid = z.infer<typeof dnsBidContract.input>[0]

export const dnsResolveContract = defineRequest({
  ...mainBase,
  channel: WALLET_CONTRACT_CHANNELS.dnsResolve,
  input: z.tuple([z.string().min(1).max(253)]),
  output: DnsResolveResultSchema,
  errors: ['INVALID_DOMAIN', 'DNS_RESOLUTION_FAILED', 'BRIDGE_DISCONNECTED'],
})

export const walletBalanceUpdatedContract = defineEvent({
  channel: WALLET_CONTRACT_CHANNELS.balanceUpdated,
  direction: 'event',
  recipient: 'main-renderer',
  payload: z.tuple([z.string().regex(/^\d+$/)]),
  redaction: 'sensitive',
})

export const walletStateChangedContract = defineEvent({
  channel: WALLET_CONTRACT_CHANNELS.stateChanged,
  direction: 'event',
  recipient: 'main-renderer',
  payload: z.tuple([WalletStateSchema]),
  redaction: 'sensitive',
})
export const walletSnapshotChangedContract = defineEvent({
  channel: WALLET_CONTRACT_CHANNELS.snapshotChanged,
  direction: 'event',
  recipient: 'main-renderer',
  payload: z.tuple([WalletSnapshotSchema]),
  redaction: 'sensitive',
})

export const walletNewTransactionContract = defineEvent({
  channel: WALLET_CONTRACT_CHANNELS.newTransaction,
  direction: 'event',
  recipient: 'main-renderer',
  payload: z.tuple([WalletTransactionSchema]),
  redaction: 'sensitive',
})

const paymentEvent = <const TChannel extends string>(channel: TChannel) =>
  defineEvent({
    channel,
    direction: 'event',
    recipient: 'main-renderer',
    payload: z.tuple([PaymentNotificationSchema]),
    redaction: 'secret',
  })
export const walletPaymentRequestedContract = paymentEvent(WALLET_CONTRACT_CHANNELS.paymentRequested)
export const walletPaymentMadeContract = paymentEvent(WALLET_CONTRACT_CHANNELS.paymentMade)
export const walletPaymentFailedContract = paymentEvent(WALLET_CONTRACT_CHANNELS.paymentFailed)

export const WALLET_EVENT_CONTRACTS = [
  walletBalanceUpdatedContract,
  walletStateChangedContract,
  walletNewTransactionContract,
  walletPaymentRequestedContract,
  walletPaymentMadeContract,
  walletPaymentFailedContract,
  walletSnapshotChangedContract,
] as const

export const walletRetryOperationContract = defineRequest({
  ...mainBase,
  channel: WALLET_CONTRACT_CHANNELS.retryOperation,
  input: z.tuple([z.string().min(1).max(256)]),
  output: WalletTransactionSchema,
  errors: ['OPERATION_RETRY_FAILED'],
  redaction: 'secret',
})

export const WALLET_REQUEST_CONTRACTS = [
  walletGetSnapshotContract,
  walletListArchivesContract,
  walletRestoreArchiveContract,
  walletDeleteArchiveContract,
  walletSelectAccountContract,
  walletRenameAccountContract,
  walletDecryptCommentContract,
  walletRetryOperationContract,
  walletCreateContract,
  walletCancelCreationContract,
  walletGetStateContract,
  walletRetrySystemStorageContract,
  walletGetBalanceContract,
  walletResolveRecipientContract,
  walletSendContract,
  walletGetSwapAssetsContract,
  walletGetSwapAssetLogoContract,
  walletGetSwapJettonBalanceContract,
  walletQuoteSwapContract,
  walletExecuteSwapContract,
  walletGetHistoryContract,
  walletGetJettonsContract,
  walletChangeNftDnsContract,
  walletNftDnsContract,
  walletGetNftsContract,
  walletGetAssetThumbnailContract,
  walletClearHistoryContract,
  walletExportKeyContract,
  walletApprovePaymentContract,
  walletRejectPaymentContract,
  walletPayForXhrContract,
  walletImportContract,
  walletDiscoverAccountsContract,
  walletExportMnemonicContract,
  walletEstimateReserveKeyFeeContract,
  walletPublishReserveKeysContract,
  walletDeleteContract,
  walletUnlockContract,
  walletLockContract,
  walletSetupPasswordContract,
  walletMarkBackupVerifiedContract,
  walletCreateBackupChallengeContract,
  walletChangePasswordContract,
  walletPageOpenContract,
  walletSensitiveDisplayContract,
  dnsLookupContract,
  dnsBidContract,
  dnsResolveContract,
] as const
