/**
 * IPC handlers for wallet operations.
 */

import type { WalletState, WalletTransaction } from '../../../shared/types'
import { createHash } from 'node:crypto'
import { Address } from '@ton/core'
import { app, systemPreferences } from 'electron'
import { IpcBoundaryError, toError, log } from './shared'
import { emitContractToRenderer } from '../../events/renderer-events'
import { getMainWindow } from '../../windows/main'
import { WALLET_HISTORY_DEFAULT_LIMIT } from '../../wallet/constants'
import { hasLocalDnsArtwork, isTonDomain } from '../../../shared/utils/ton'
import type { WalletAssetRequest } from '../../indexer/client'
import type { ServiceRegistry } from '../../services'
import {
  walletBalanceUpdatedContract,
  walletGetStateContract,
  walletGetSnapshotContract,
  walletSelectAccountContract,
  walletListArchivesContract,
  walletRestoreArchiveContract,
  walletDeleteArchiveContract,
  walletRenameAccountContract,
  walletDecryptCommentContract,
  walletSnapshotChangedContract,
  walletRetrySystemStorageContract,
  walletNewTransactionContract,
  walletStateChangedContract,
  walletApprovePaymentContract,
  walletClearHistoryContract,
  walletCreateContract,
  walletCancelCreationContract,
  walletDeleteContract,
  walletExportKeyContract,
  walletExportMnemonicContract,
  walletEstimateReserveKeyFeeContract,
  walletPublishReserveKeysContract,
  walletGetBalanceContract,
  walletGetHistoryContract,
  walletGetJettonsContract,
  dnsLookupContract,
  dnsBidContract,
  walletChangeNftDnsContract,
  walletNftDnsContract,
  walletGetNftsContract,
  walletGetAssetThumbnailContract,
  walletImportContract,
  walletDiscoverAccountsContract,
  walletPayForXhrContract,
  walletRejectPaymentContract,
  walletResolveRecipientContract,
  walletSendContract,
  walletGetSwapAssetsContract,
  walletGetSwapAssetLogoContract,
  walletGetSwapJettonBalanceContract,
  walletQuoteSwapContract,
  walletExecuteSwapContract,
  type WalletSendJetton,
  type WalletAssetPageQuery,
  type WalletImportTarget,
  walletRetryOperationContract,
  walletUnlockContract,
  walletLockContract,
  walletSetupPasswordContract,
  walletMarkBackupVerifiedContract,
  walletCreateBackupChallengeContract,
  walletChangePasswordContract,
  walletPageOpenContract,
  walletSensitiveDisplayContract,
} from '../../../shared/ipc-contract/wallet'
import { WALLET_SYSTEM_STORAGE_RETRY_TOKEN } from '../../../shared/constants'
import { getReserveKeyMessages } from '../../../shared/reserve-key-messages'
import { getSwapSystemMessages } from '../../../shared/swap-system-messages'
import { getWalletTransferMessages } from '../../../shared/wallet-transfer-messages'
import { PreviousWalletPasswordRequired, WalletAlreadyRegistered, WalletRecoveryMismatch } from '../../wallet/manager'
import { getSetting } from '../../settings'
import { TonConnectManifestLoader } from '../../tonconnect/manifest-loader'

import { ipcFailure, ownIpcEmitterListener, secureContractHandle, tonsiteContractHandle } from '../contract-handler'
import {
  requestWalletDeletionApproval,
  requestWalletReplacementApproval,
  requestWalletTransferApproval,
} from '../../wallet/wallet-approval'
import { deriveWalletAccount, discoverWalletAccounts } from '../../wallet/wallet-versions'
import {
  WalletDecryptionError,
  WalletEngineError,
  WalletSystemStorageError,
  readNftDns,
  lookupTonName,
  prepareTonBid,
  prepareDnsAction,
} from '../../../wallet-engine'

import {
  buildWalletSwap,
  getWalletSwapJettonBalance,
  quoteWalletSwap,
  WalletSwapError,
  isQuoteExpired,
  SwapQuotes,
} from '../../wallet/swap'
import { SWAP_PROTOCOL_LABELS, SWAP_ROUTE_LABELS, type SwapAsset } from '../../../shared/wallet-swap'
import { getWalletSwapAssets, getWalletSwapLogo } from '../../wallet/swap-catalog'

function formatSwapAmount(amount: string, { symbol, decimals }: SwapAsset): string {
  if (decimals === 0) return `${amount} ${symbol}`
  const padded = amount.padStart(decimals + 1, '0')
  const fractional = padded.slice(-decimals).replace(/0+$/, '')
  return `${padded.slice(0, -decimals)}${fractional ? `.${fractional}` : ''} ${symbol}`
}

const assetImageLoader = new TonConnectManifestLoader()
const assetImageSession = {
  fetch: (url: string, { signal }: { signal: AbortSignal }) =>
    fetch(url, { redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(3_000)]) }),
}

interface CachedAssetImage {
  expiresAt: number
  image: Promise<string | null>
}

const assetImages = new Map<string, CachedAssetImage>()
const ASSET_IMAGE_CACHE_LIMIT = 96
const ASSET_IMAGE_MAX_AGE = 10 * 60_000

function loadAssetImage(url?: string, origin = 'https://proxy.toncenter.com'): Promise<string | null> {
  if (!url || URL.parse(url)?.origin !== origin) return Promise.resolve(null)
  const now = Date.now()
  const cached = assetImages.get(url)
  if (cached && cached.expiresAt > now) return cached.image

  const entry: CachedAssetImage = {
    expiresAt: now + ASSET_IMAGE_MAX_AGE,
    image: assetImageLoader.loadIcon(assetImageSession, url).then((image) => {
      if (!image && assetImages.get(url) === entry) assetImages.delete(url)
      return image
    }),
  }
  assetImages.delete(url)
  assetImages.set(url, entry)
  if (assetImages.size > ASSET_IMAGE_CACHE_LIMIT) {
    const oldest = assetImages.keys().next()
    if (!oldest.done) assetImages.delete(oldest.value)
  }
  return entry.image
}
function formatWalletAddress(address: string): string {
  try {
    return Address.parse(address).toString({ bounceable: false })
  } catch {
    return address
  }
}

function formatHistoryTransaction(transaction: WalletTransaction): WalletTransaction {
  const { nft, jetton } = transaction
  return {
    ...transaction,
    address: formatWalletAddress(transaction.address),
    ...(nft && {
      nft: { ...nft, address: formatWalletAddress(nft.address), sender: formatWalletAddress(nft.sender) },
    }),
    ...(jetton && {
      jetton: { ...jetton, master: formatWalletAddress(jetton.master), sender: formatWalletAddress(jetton.sender) },
      ...(transaction.type === 'send' &&
        transaction.status === 'pending' &&
        transaction.operationState === 'included' &&
        transaction.execution === 'succeeded' &&
        !jetton.settlement && {
          status: 'confirmed' as const,
        }),
    }),
  }
}

function registerWalletImport(
  {
    walletManager,
    overlayManager,
    paymentInterceptor,
  }: Pick<ServiceRegistry, 'walletManager' | 'overlayManager' | 'paymentInterceptor'>,
  disconnectActiveWallet: () => Promise<void>,
  clearAccountScopedState: () => Promise<void>
): void {
  secureContractHandle(walletImportContract, async (mnemonic, password, walletVersion, additional?: true | string) => {
    const target: WalletImportTarget =
      typeof additional === 'string'
        ? { kind: 'recover', walletId: additional }
        : additional
          ? { kind: 'add' }
          : { kind: 'primary' }
    const current = walletManager.getState()
    if (target.kind === 'primary' && (current.isCreated || current.decryptFailed)) {
      const revision = walletManager.snapshot().sessionRevision
      let replacement: Awaited<ReturnType<typeof deriveWalletAccount>>
      try {
        replacement = await deriveWalletAccount(mnemonic, walletVersion)
      } catch {
        ipcFailure('INVALID_MNEMONIC', 'Invalid mnemonic phrase')
      }
      if (!(await requestWalletReplacementApproval(overlayManager, current.address, replacement))) {
        ipcFailure('USER_CANCELLED', 'Wallet import cancelled')
      }
      if (walletManager.snapshot().sessionRevision !== revision) {
        ipcFailure('WALLET_IMPORT_FAILED', 'The active wallet changed during recovery')
      }
    }
    if (target.kind === 'primary') paymentInterceptor.clearAccountState()
    let result: WalletState
    try {
      if (target.kind === 'recover') {
        const { profile } = await walletManager.walletTarget(target.walletId)
        const recovered = await deriveWalletAccount(mnemonic, walletVersion)
        if (profile.addressRaw !== recovered.addressRaw) throw new WalletRecoveryMismatch()
        if (!(await requestWalletReplacementApproval(overlayManager, profile.address, recovered, profile.name, true)))
          ipcFailure('USER_CANCELLED', 'Wallet recovery cancelled')
        return await walletManager.recoverProfile(
          target.walletId,
          mnemonic,
          password,
          walletVersion,
          disconnectActiveWallet
        )
      }
      result =
        target.kind === 'add'
          ? await walletManager.importAdditionalWallet(mnemonic, password, walletVersion, disconnectActiveWallet)
          : await walletManager.importWallet(mnemonic, password, walletVersion)
    } catch (error) {
      if (error instanceof IpcBoundaryError) throw error
      if (error instanceof WalletAlreadyRegistered)
        ipcFailure('WALLET_ALREADY_EXISTS', 'This wallet is already in your wallet list')
      if (error instanceof WalletRecoveryMismatch)
        ipcFailure('WALLET_RECOVERY_MISMATCH', 'The recovery phrase does not match this wallet')
      if (error instanceof WalletDecryptionError && target.kind !== 'primary')
        ipcFailure('INVALID_PASSWORD', 'Invalid Wallet password', false, error)
      const message = toError(error).message
      const code =
        message === 'Invalid mnemonic phrase'
          ? 'INVALID_MNEMONIC'
          : message.toLowerCase().includes('password') && message.toLowerCase().includes('required')
            ? 'WALLET_PASSWORD_REQUIRED'
            : 'WALLET_IMPORT_FAILED'
      ipcFailure(
        code,
        code === 'INVALID_MNEMONIC'
          ? 'Invalid mnemonic phrase'
          : code === 'WALLET_PASSWORD_REQUIRED'
            ? 'An app password is required on this system'
            : 'Unable to import wallet',
        false,
        code === 'INVALID_MNEMONIC' ? undefined : error
      )
    }
    if (target.kind === 'primary') await clearAccountScopedState()
    return result
  })
}

function registerSwapHandlers({
  walletManager,
  tonBridgeProviders,
  overlayManager,
}: Pick<ServiceRegistry, 'walletManager' | 'tonBridgeProviders' | 'overlayManager'>): void {
  const swapQuotes = new SwapQuotes()
  const getSwapErrors = () => getSwapSystemMessages(getSetting('appearance').language).errors
  const assertSwapWalletReady = () => {
    const state = walletManager.getState()
    if (!state.isCreated || state.isLocked || state.needsPasswordSetup || !state.backupVerified)
      ipcFailure('WALLET_LOCKED', getSwapErrors().locked)
    return Address.parse(state.addressRaw)
  }

  secureContractHandle(walletGetSwapAssetsContract, getWalletSwapAssets)
  secureContractHandle(walletGetSwapAssetLogoContract, async (master) => {
    const logo = await getWalletSwapLogo(master)
    return logo ? loadAssetImage(logo.url, logo.origin) : null
  })

  secureContractHandle(walletGetSwapJettonBalanceContract, async (master) => {
    const errors = getSwapErrors()
    const owner = assertSwapWalletReady()
    const session = walletManager.getSessionRevision()
    const bridge = tonBridgeProviders.wallet.getBridge()
    if (!bridge) ipcFailure('BRIDGE_DISCONNECTED', errors.disconnected)
    const balance = await getWalletSwapJettonBalance(bridge, master, owner).catch(() => {
      ipcFailure('SWAP_BALANCE', errors.balanceUnavailable)
    })
    if (session !== walletManager.getSessionRevision()) ipcFailure('IDENTITY_CHANGED', errors.balanceUnavailable)
    return balance
  })

  secureContractHandle(walletQuoteSwapContract, async (from, to, amount, slippageBps, routePreference) => {
    const errors = getSwapErrors()
    const session = walletManager.getSessionRevision()
    assertSwapWalletReady()
    try {
      const quote = await quoteWalletSwap(from, to, amount, slippageBps, routePreference)
      if (session !== walletManager.getSessionRevision() || isQuoteExpired(quote))
        ipcFailure('SWAP_EXPIRED', errors.quoteExpired)
      swapQuotes.remember(quote, session)
      return quote.display
    } catch (error) {
      if (error instanceof IpcBoundaryError) throw error
      if (error instanceof WalletSwapError && error.code === 'SWAP_NO_ROUTE') {
        ipcFailure(
          error.code,
          routePreference === 'auto'
            ? errors.noRoute
            : errors.noRouteOn.replace('{{dex}}', SWAP_ROUTE_LABELS[routePreference])
        )
      }
      if (error instanceof WalletSwapError && error.code === 'SWAP_UNAVAILABLE')
        ipcFailure(error.code, errors.unavailable)
      ipcFailure('SWAP_INVALID_ROUTE', errors.invalidRoute)
    }
  })

  secureContractHandle(walletExecuteSwapContract, async (id) => {
    const { locale, errors } = getSwapSystemMessages(getSetting('appearance').language)
    const owner = assertSwapWalletReady()
    const bridge = tonBridgeProviders.wallet.getBridge()
    if (!bridge) ipcFailure('BRIDGE_DISCONNECTED', errors.disconnected)
    const session = walletManager.getSessionRevision()
    const quote = swapQuotes.take(id, session)
    if (!quote) ipcFailure('SWAP_EXPIRED', errors.quoteExpired)
    const { display } = quote
    let message: Awaited<ReturnType<typeof buildWalletSwap>>
    try {
      message = await buildWalletSwap(bridge, owner, quote)
    } catch (error) {
      if (error instanceof WalletSwapError && error.code === 'SWAP_BALANCE') ipcFailure(error.code, errors.balanceLow)
      if (error instanceof WalletSwapError && error.code === 'SWAP_UNAVAILABLE')
        ipcFailure(error.code, errors.unavailable)
      ipcFailure('SWAP_INVALID_ROUTE', errors.invalidRoute)
    }
    if (session !== walletManager.getSessionRevision() || isQuoteExpired(quote))
      ipcFailure('SWAP_EXPIRED', errors.quoteExpired)
    try {
      const operation = await walletManager.sendTransfer(
        { operationId: id, context: 'swap', validUntil: display.expiresAt, messages: [{ ...message, bounce: true }] },
        async (review) => {
          const decision = await requestWalletTransferApproval(overlayManager, {
            source: formatWalletAddress(review.identity.addressRaw),
            address: message.address,
            amount: message.amount,
            estimatedFee: review.estimatedFee,
            swap: {
              sell: formatSwapAmount(display.amount, display.from),
              minimum: formatSwapAmount(display.minReceived, display.to),
              slippage: new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 2 }).format(
                display.slippageBps / 10_000
              ),
              route: SWAP_PROTOCOL_LABELS[display.protocol],
              expiresAt: review.validUntil,
            },
          })
          if (isQuoteExpired(quote)) throw new WalletEngineError('TRANSFER_EXPIRED', errors.quoteExpired)
          return decision.action === 'approve'
        }
      )
      if (operation.phase !== 'included') return 'unconfirmed'
      if (operation.execution === 'failed' || operation.execution === 'partial')
        ipcFailure('SWAP_SEND_FAILED', errors.sendFailed)
      return 'sent'
    } catch (error) {
      if (error instanceof IpcBoundaryError) throw error
      const operation = walletManager.getOperation(id)
      if (operation && !operation.closed) return 'unconfirmed'
      if (error instanceof WalletEngineError) {
        const messages: Record<string, string> = {
          INSUFFICIENT_BALANCE: errors.balanceLow,
          USER_CANCELLED: errors.cancelled,
          TRANSFER_EXPIRED: errors.quoteExpired,
          TRANSFER_PREFLIGHT_FAILED: errors.invalidRoute,
          TRANSACTION_PENDING: errors.pending,
          IDENTITY_CHANGED: errors.quoteExpired,
          WALLET_LOCKED: errors.locked,
        }
        if (Object.hasOwn(messages, error.code)) ipcFailure(error.code, messages[error.code], error.retryable)
      }
      ipcFailure('SWAP_SEND_FAILED', errors.sendFailed, false, error)
    }
  })
}

// The page and sidebar can join the same read. A click promotes an outstanding
// prefetch, including any follow-up metadata lookup, in the shared indexer queue.
function assetPageLoader<T>(
  registry: ServiceRegistry,
  load: (owner: string, offset: number, request: WalletAssetRequest) => Promise<T>
) {
  const pending = new Map<number, { request: WalletAssetRequest; result: Promise<T> }>()
  return (owner: string, session: number, query: WalletAssetPageQuery) => {
    const { offset, background } = typeof query === 'number' ? { offset: query, background: false } : query
    const priority = background ? -1 : performance.now() + 1
    const existing = pending.get(offset)
    if (existing?.request.isCurrent()) {
      if (!background) existing.request.priority = priority
      return existing.result
    }
    const { walletManager, tonIndexerClient } = registry
    const settings = getSetting('wallet')
    const request: WalletAssetRequest = {
      priority,
      isCurrent() {
        const current = getSetting('wallet')
        const state = walletManager.getState()
        return (
          walletManager.getSessionRevision() === session &&
          state.addressRaw === owner &&
          !state.isLocked &&
          tonIndexerClient.isEnabled() &&
          current.indexerEndpoint === settings.indexerEndpoint &&
          current.indexerApiKey === settings.indexerApiKey
        )
      },
    }
    const result = load(owner, offset, request)
      .then((page) => {
        if (!request.isCurrent()) throw new Error('Wallet asset request superseded')
        return page
      })
      .finally(() => {
        if (pending.get(offset)?.request === request) pending.delete(offset)
      })
    pending.set(offset, { request, result })
    return result
  }
}

export function registerWalletHandlers(registry: ServiceRegistry): void {
  const { walletManager, tonBridgeProviders, paymentInterceptor, overlayManager, tonConnectService } = registry
  const clearAccountScopedState = async (): Promise<void> => {
    try {
      await tonConnectService.clearSessions()
    } catch (error) {
      log.warn(`Failed to clear account-scoped state: ${toError(error).message}`)
    }
  }
  const disconnectActiveWallet = async () => {
    paymentInterceptor.clearAccountState()
    await tonConnectService.clearSessions()
  }
  const getViewSnapshot = () => {
    const snapshot = walletGetSnapshotContract.output.parse(walletManager.snapshot())
    return { ...snapshot, transactions: snapshot.transactions.map(formatHistoryTransaction) }
  }

  ownIpcEmitterListener(walletManager, 'balance-updated', (balance: string) => {
    emitContractToRenderer(walletBalanceUpdatedContract, balance)
  })

  ownIpcEmitterListener(walletManager, 'state-changed', (state: WalletState) => {
    emitContractToRenderer(walletStateChangedContract, state)
  })

  ownIpcEmitterListener(walletManager, 'snapshot-changed', () => {
    emitContractToRenderer(walletSnapshotChangedContract, getViewSnapshot())
  })

  ownIpcEmitterListener(walletManager, 'new-transaction', (tx: WalletTransaction) => {
    emitContractToRenderer(walletNewTransactionContract, formatHistoryTransaction(tx))
  })

  secureContractHandle(walletCreateContract, async ({ password, additional }) => {
    if (!additional && walletManager.getState().isCreated) ipcFailure('WALLET_ALREADY_EXISTS', 'Wallet already exists')
    try {
      if (!password) ipcFailure('WALLET_PASSWORD_REQUIRED', 'A wallet password is required')
      return await walletManager.beginWalletCreation(password, Boolean(additional))
    } catch (error) {
      const message = toError(error).message
      if (error instanceof WalletDecryptionError && additional)
        ipcFailure('INVALID_PASSWORD', 'Invalid Wallet password', false, error)
      if (message === 'Wallet already exists') {
        ipcFailure('WALLET_ALREADY_EXISTS', 'Wallet already exists', false, error)
      }
      if (message.toLowerCase().includes('password') && message.toLowerCase().includes('required')) {
        ipcFailure('WALLET_PASSWORD_REQUIRED', 'An app password is required on this system', false, error)
      }
      ipcFailure('WALLET_CREATE_FAILED', 'Unable to create wallet', false, error)
    }
  })

  secureContractHandle(walletCancelCreationContract, async (id) => {
    try {
      await walletManager.cancelWalletCreation(id)
      return { success: true as const }
    } catch (error) {
      ipcFailure('WALLET_CREATION_CANCEL_FAILED', 'Unable to cancel wallet creation', false, error)
    }
  })

  secureContractHandle(walletGetStateContract, () => {
    return walletManager.getState()
  })

  secureContractHandle(walletGetSnapshotContract, getViewSnapshot)

  secureContractHandle(walletListArchivesContract, async () => {
    try {
      return await walletManager.listArchives()
    } catch (error) {
      ipcFailure('WALLET_ARCHIVES_UNAVAILABLE', 'Unable to list archived wallets', false, error)
    }
  })

  secureContractHandle(walletRestoreArchiveContract, async (archive, previousPassword, password) => {
    try {
      return await walletManager.restoreArchive(archive, previousPassword, password, disconnectActiveWallet)
    } catch (error) {
      if (error instanceof WalletAlreadyRegistered)
        ipcFailure('WALLET_ALREADY_EXISTS', 'This wallet is already in your wallet list')
      if (error instanceof WalletDecryptionError)
        ipcFailure('INVALID_PASSWORD', 'Unable to open the archive with the supplied passwords', false, error)
      ipcFailure('WALLET_RESTORE_FAILED', 'Unable to restore the archived wallet', false, error)
    }
  })

  secureContractHandle(walletDeleteArchiveContract, async (reference) => {
    const target = await walletManager.archiveTarget(reference).catch(() => null)
    if (!target) ipcFailure('WALLET_NOT_FOUND', 'Wallet backup not found')
    const date = new Intl.DateTimeFormat(getSetting('appearance').language, { dateStyle: 'medium' }).format(
      target.archive.date
    )
    if (
      !(await requestWalletDeletionApproval(
        overlayManager,
        target.archive.address || 'Wallet backup',
        date,
        undefined,
        true
      ))
    )
      ipcFailure('USER_CANCELLED', 'Wallet deletion cancelled')
    try {
      await walletManager.deleteArchive(reference, target.fingerprint)
      return { success: true as const }
    } catch (error) {
      ipcFailure('WALLET_DELETE_FAILED', 'Unable to delete wallet backup', false, error)
    }
  })

  secureContractHandle(walletSelectAccountContract, async (id) => {
    try {
      await walletManager.selectAccount(id, disconnectActiveWallet)
      return { success: true as const }
    } catch (error) {
      ipcFailure('WALLET_SELECT_FAILED', 'Unable to switch wallets', false, error)
    }
  })

  secureContractHandle(walletRenameAccountContract, async (id, name) => {
    try {
      await walletManager.renameAccount(id, name)
      return { success: true as const }
    } catch (error) {
      ipcFailure('WALLET_RENAME_FAILED', 'Unable to rename wallet', false, error)
    }
  })

  secureContractHandle(walletDecryptCommentContract, async (request) => {
    if (walletManager.getState().isLocked) ipcFailure('WALLET_LOCKED', 'Unlock the wallet to decrypt this comment')
    try {
      return await walletManager.decryptComment(request)
    } catch (error) {
      ipcFailure('ENCRYPTED_COMMENT_UNAVAILABLE', 'Unable to decrypt this comment', false, error)
    }
  })

  secureContractHandle(walletRetrySystemStorageContract, () => {
    if (!walletManager.getState().systemStorageBlocked) {
      ipcFailure('WALLET_SYSTEM_STORAGE_AVAILABLE', 'System secure storage is already available')
    }
    const retryArgument = `--${WALLET_SYSTEM_STORAGE_RETRY_TOKEN}`
    const args = [...process.argv.slice(1).filter((argument) => argument !== retryArgument), retryArgument]
    app.relaunch({ args })
    app.quit()
    return { success: true as const }
  })

  secureContractHandle(walletGetBalanceContract, async () => {
    if (!walletManager.getState().isCreated) ipcFailure('WALLET_UNAVAILABLE', 'Wallet is not initialized')
    try {
      return await walletManager.getBalance()
    } catch (error) {
      ipcFailure('BALANCE_READ_FAILED', 'Unable to read wallet balance', false, error)
    }
  })

  const getTransferErrors = () => {
    const language = getSetting('appearance').language
    const { errors } = getWalletTransferMessages(language)
    const common = getSwapSystemMessages(language).errors
    return {
      ...errors,
      walletUnavailable: getReserveKeyMessages(language).errors.WALLET_UNAVAILABLE,
      disconnected: common.disconnected,
      balanceLow: common.balanceLow,
      pending: common.pending,
    }
  }

  secureContractHandle(walletResolveRecipientContract, async (input) => {
    const messages = getTransferErrors()
    try {
      return await walletManager.resolveRecipient(input)
    } catch (error) {
      const message = toError(error).message
      const code =
        message === 'Bridge not connected'
          ? 'BRIDGE_DISCONNECTED'
          : isTonDomain(input)
            ? 'DNS_RESOLUTION_FAILED'
            : 'INVALID_RECIPIENT'
      ipcFailure(
        code,
        code === 'BRIDGE_DISCONNECTED'
          ? messages.disconnected
          : code === 'DNS_RESOLUTION_FAILED'
            ? messages.dnsFailed
            : messages.invalidRecipient,
        false,
        code === 'INVALID_RECIPIENT' ? undefined : error
      )
    }
  })

  secureContractHandle(
    walletSendContract,
    async (
      to,
      amount,
      comment?: string,
      encryptedComment = false,
      operationId: string = crypto.randomUUID(),
      jetton?: WalletSendJetton,
      expectedSession?: number
    ) => {
      const messages = getTransferErrors()
      if (expectedSession !== undefined && expectedSession !== walletManager.getSessionRevision())
        ipcFailure('IDENTITY_CHANGED', messages.identityChanged)
      const state = walletManager.getState()
      if (!state.isCreated) ipcFailure('WALLET_UNAVAILABLE', messages.walletUnavailable)
      if (state.needsPasswordSetup) ipcFailure('WALLET_PASSWORD_REQUIRED', messages.passwordRequired)
      if (state.isLocked) ipcFailure('WALLET_LOCKED', messages.locked)
      if (!state.backupVerified) ipcFailure('WALLET_BACKUP_REQUIRED', messages.backupRequired)
      if (!tonBridgeProviders.wallet.getBridge()) ipcFailure('BRIDGE_DISCONNECTED', messages.disconnected)
      const walletIdentity = walletManager.getIdentitySnapshot()
      if (!walletIdentity) ipcFailure('WALLET_UNAVAILABLE', messages.walletUnavailable)
      if (BigInt(amount) <= 0n) ipcFailure('INVALID_AMOUNT', messages.invalidAmount)
      const approvalId = `wallet-transfer-${crypto.randomUUID()}`
      const session = jetton ? walletManager.getSessionRevision() : undefined
      try {
        if (jetton) {
          const master = Address.isFriendly(jetton.master) ? Address.parseFriendly(jetton.master) : undefined
          if (!master || master.isTestOnly || master.address.workChain !== 0)
            ipcFailure('INVALID_RECIPIENT', messages.wrongJetton)
          const address = master.address.toString()
          const previous = walletManager.getOperation(operationId)?.jetton
          const asset =
            previous && Address.parse(previous.master).equals(master.address)
              ? previous
              : (
                  await registry.tonIndexerClient.getJettonWallets(walletIdentity.addressRaw, 0, 1, address)
                ).jettons.find((token) => Address.parse(token.master).equals(master.address))
          if (!asset || asset.decimals !== jetton.decimals) ipcFailure('INVALID_AMOUNT', messages.precisionMissing)
          if (walletManager.getSessionRevision() !== session) ipcFailure('IDENTITY_CHANGED', messages.identityChanged)
          return formatHistoryTransaction(
            await walletManager.sendJetton(
              {
                to,
                amount,
                comment,
                encrypted: encryptedComment,
                operationId,
                asset: { master: address, decimals: jetton.decimals, symbol: asset.symbol },
              },
              async (review, token, domain) => {
                const decision = await requestWalletTransferApproval(
                  overlayManager,
                  {
                    source: formatWalletAddress(review.identity.addressRaw),
                    address: token.recipient,
                    amount: token.amount,
                    domain,
                    comment,
                    commentEncrypted: Boolean(encryptedComment && comment),
                    estimatedFee: review.estimatedFee,
                    jetton: token,
                    readOnly: true,
                  },
                  approvalId
                )
                return decision.action === 'approve'
              }
            )
          )
        }
        return await walletManager.sendNative(
          { to, amount, comment, encrypted: encryptedComment, operationId },
          async (review) =>
            requestWalletTransferApproval(
              overlayManager,
              {
                source: formatWalletAddress(review.identity.addressRaw),
                address: review.messages[0].address,
                amount: review.messages[0].amount,
                domain: review.domain,
                comment: review.comment,
                commentEncrypted: review.commentEncrypted,
                estimatedFee: review.estimatedFee,
              },
              approvalId
            )
        )
      } catch (error) {
        if (error instanceof IpcBoundaryError) throw error
        if (error instanceof WalletEngineError) {
          const copy: Record<string, string> = {
            INVALID_AMOUNT: messages.invalidAmount,
            ENCRYPTED_COMMENT_UNAVAILABLE: messages.encryptedUnavailable,
            INSUFFICIENT_BALANCE: messages.balanceLow,
            USER_CANCELLED: messages.cancelled,
            TRANSFER_EXPIRED: messages.expired,
            TRANSACTION_PENDING: messages.pending,
            OPERATION_CONFLICT: messages.prepareFailed,
            JOURNAL_UNREADABLE: messages.prepareFailed,
            JOURNAL_LOCKED: messages.locked,
            IDENTITY_CHANGED: messages.identityChanged,
            INVALID_ACCOUNT: messages.walletUnavailable,
            TRANSFER_PREFLIGHT_FAILED: messages.prepareFailed,
          }
          if (Object.hasOwn(copy, error.code))
            ipcFailure(error.code, copy[error.code], error.retryable, error.cause ?? error)
        }
        ipcFailure('SIGNING_FAILED', messages.failed, false, error)
      } finally {
        overlayManager.hide(approvalId)
      }
    }
  )

  registerSwapHandlers(registry)

  secureContractHandle(walletRetryOperationContract, async (operationId) => {
    const approvalId = `wallet-retry-${crypto.randomUUID()}`
    const jetton = walletManager.getOperation(operationId)?.jetton
    try {
      return await walletManager.retryOperation(operationId, async (review) => {
        const decision = await requestWalletTransferApproval(
          overlayManager,
          {
            source: formatWalletAddress(review.identity.addressRaw),
            address: formatWalletAddress(jetton?.recipient ?? review.messages[0].address),
            amount:
              jetton?.amount ??
              review.messages.reduce((total, message) => total + BigInt(message.amount), 0n).toString(),
            recipients: jetton ? undefined : review.messages,
            jetton,
            estimatedFee: review.estimatedFee,
            readOnly: true,
            comment: walletManager.getOperation(operationId)?.comment,
            commentEncrypted: walletManager.getOperation(operationId)?.commentEncrypted,
          },
          approvalId
        )
        return decision.action === 'approve'
      })
    } catch (error) {
      ipcFailure('OPERATION_RETRY_FAILED', 'Unable to retry the signed operation', false, error)
    } finally {
      overlayManager.hide(approvalId)
    }
  })

  secureContractHandle(walletGetHistoryContract, async (limit?: number) => {
    const safeLimit = typeof limit === 'number' && limit > 0 ? limit : WALLET_HISTORY_DEFAULT_LIMIT
    try {
      const history = await walletManager.getHistory(safeLimit)
      return history.map(formatHistoryTransaction)
    } catch (error) {
      if (error instanceof WalletEngineError && error.code === 'SUPERSEDED')
        return getViewSnapshot().transactions.slice(0, safeLimit)
      ipcFailure('WALLET_HISTORY_FAILED', 'Unable to load wallet history', false, error)
    }
  })

  const thumbnails = new Map<string, { session: number; previewUrl?: string; thumbnailUrl?: string }>()
  function rememberThumbnail(session: number, previewUrl?: string, thumbnailUrl?: string) {
    if (!previewUrl && !thumbnailUrl) return undefined
    const key = createHash('sha256')
      .update(JSON.stringify([session, previewUrl, thumbnailUrl]))
      .digest('hex')
    thumbnails.delete(key)
    thumbnails.set(key, { session, previewUrl, thumbnailUrl })
    if (thumbnails.size > 1000) thumbnails.delete(thumbnails.keys().next().value!)
    return key
  }

  const jettonPage = assetPageLoader(registry, (owner, offset, request) =>
    registry.tonIndexerClient.getJettonWallets(owner, offset, 50, undefined, request)
  )
  const nftPage = assetPageLoader(registry, (owner, offset, request) =>
    registry.tonIndexerClient.getNftItems({ ownerAddress: owner, offset, limit: 50 }, request)
  )

  secureContractHandle(walletGetJettonsContract, async (query) => {
    const state = walletManager.getState()
    if (!state.addressRaw) ipcFailure('WALLET_UNAVAILABLE', 'Wallet is not initialized')
    if (state.isLocked) ipcFailure('WALLET_LOCKED', 'Unlock the wallet before loading jettons')
    if (!registry.tonIndexerClient.isEnabled()) return { status: 'disabled' as const }
    const session = walletManager.getSessionRevision()
    if (typeof query !== 'number' && query.session !== session)
      ipcFailure('IDENTITY_CHANGED', 'Wallet session changed while loading jettons')
    const result = await jettonPage(state.addressRaw, session, query).catch((error) => {
      if (walletManager.getSessionRevision() !== session)
        ipcFailure('IDENTITY_CHANGED', 'Wallet session changed while loading jettons')
      ipcFailure('WALLET_JETTONS_FAILED', 'Unable to load jettons', false, error)
    })
    if (walletManager.getSessionRevision() !== session)
      ipcFailure('IDENTITY_CHANGED', 'Wallet session changed while loading jettons')
    const jettons = result.jettons.map(({ logoUrl, ...jetton }) => ({
      ...jetton,
      master: formatWalletAddress(jetton.master),
      thumbnailKey: rememberThumbnail(session, logoUrl),
    }))
    return { status: 'ready' as const, jettons, nextOffset: result.nextOffset }
  })

  secureContractHandle(dnsLookupContract, async (domain) => {
    const bridge = tonBridgeProviders.wallet.getBridge()
    if (!bridge) ipcFailure('BRIDGE_DISCONNECTED', 'TON is not connected')
    return lookupTonName(bridge, domain).catch((error) =>
      ipcFailure('DNS_RESOLUTION_FAILED', 'Could not verify domain', true, error)
    )
  })

  secureContractHandle(dnsBidContract, async (bid) => {
    const bridge = tonBridgeProviders.wallet.getBridge()
    if (!bridge) ipcFailure('BRIDGE_DISCONNECTED', 'TON is not connected')
    const state = walletManager.getState()
    if (!state.addressRaw || state.isLocked || state.needsPasswordSetup || !state.backupVerified)
      return 'wallet' as const
    const session = walletManager.getSessionRevision()
    const current = () =>
      session === walletManager.getSessionRevision() && tonBridgeProviders.wallet.getBridge() === bridge
    const operationId = crypto.randomUUID()
    const approvalId = 'dns-bid-' + operationId
    try {
      const plan = await prepareTonBid(bridge, bid.domain, bid.amount, state.addressRaw, bid)
      if (!current()) return 'changed' as const
      const operation = await walletManager.sendTransfer(
        {
          operationId,
          context: 'dns-bid',
          messages: [plan.message],
          ...(bid.end && { validUntil: bid.end }),
        },
        async (review) => {
          if (!current()) return false
          const decision = await requestWalletTransferApproval(
            overlayManager,
            {
              bid: bid.domain,
              source: formatWalletAddress(review.identity.addressRaw),
              address: plan.message.address,
              amount: bid.amount,
              estimatedFee: review.estimatedFee,
              readOnly: true,
            },
            approvalId
          )
          if (decision.action !== 'approve' || !current()) return false
          await plan.recheck()
          return current()
        }
      )
      if (operation.phase === 'expired' || operation.execution === 'failed' || operation.execution === 'partial')
        return 'failed' as const
      return operation.phase === 'included' ? ('submitted' as const) : ('pending' as const)
    } catch (error) {
      if (walletManager.getOperation(operationId)) return 'pending' as const
      if (error instanceof WalletEngineError) {
        if (error.code === 'USER_CANCELLED') return 'cancelled' as const
        if (error.code === 'INSUFFICIENT_BALANCE') return 'balance' as const
        if (error.code === 'DNS_CHANGED' || error.code === 'TRANSFER_EXPIRED') return 'changed' as const
        if (error.code === 'TRANSACTION_PENDING') return 'pending' as const
      }
      ipcFailure('DNS_BID_FAILED', 'Unable to prepare the bid', false, error)
    } finally {
      overlayManager.hide(approvalId)
    }
  })

  secureContractHandle(walletNftDnsContract, async (address) => {
    const session = walletManager.getSessionRevision()
    const state = walletManager.getState()
    if (!state.addressRaw || state.isLocked) ipcFailure('WALLET_LOCKED', 'Unlock the wallet first')
    const bridge = tonBridgeProviders.wallet.getBridge()
    if (!bridge) ipcFailure('BRIDGE_DISCONNECTED', 'TON is not connected')
    const { available, owner, winner, ...info } = await readNftDns(bridge, address).catch((error) =>
      ipcFailure('WALLET_DNS_FAILED', 'Unable to read DNS records', true, error)
    )
    if (session !== walletManager.getSessionRevision()) ipcFailure('IDENTITY_CHANGED', 'Wallet session changed')
    const claimable = winner === state.addressRaw && Boolean(state.backupVerified)
    return {
      ...info,
      session,
      claimable,
      editable: claimable || (available && owner === state.addressRaw && Boolean(state.backupVerified)),
    }
  })

  secureContractHandle(walletChangeNftDnsContract, async ({ address, session, revision, action }) => {
    const state = walletManager.getState()
    const errors = getTransferErrors()
    if (!state.addressRaw || state.isLocked || state.needsPasswordSetup) ipcFailure('WALLET_LOCKED', errors.locked)
    if (!state.backupVerified) ipcFailure('WALLET_BACKUP_REQUIRED', errors.backupRequired)
    const bridge = tonBridgeProviders.wallet.getBridge()
    if (!bridge) ipcFailure('BRIDGE_DISCONNECTED', errors.disconnected)
    const checkSession = () => {
      if (walletManager.getSessionRevision() !== session || tonBridgeProviders.wallet.getBridge() !== bridge)
        ipcFailure('IDENTITY_CHANGED', errors.identityChanged)
    }
    const operationId = crypto.randomUUID()
    const approvalId = 'wallet-nft-' + operationId
    try {
      const plan = await prepareDnsAction(
        bridge,
        address,
        state.addressRaw,
        revision,
        action,
        checkSession,
        async (to, comment) => {
          checkSession()
          const identity = walletManager.getIdentitySnapshot()
          if (!identity) ipcFailure('IDENTITY_CHANGED', errors.identityChanged)
          return walletManager.prepareEncryptedComment(to, comment, identity).catch((error) => {
            checkSession()
            ipcFailure('ENCRYPTED_COMMENT_UNAVAILABLE', errors.encryptedUnavailable, false, error)
          })
        }
      )
      checkSession()
      const operation = await walletManager.sendTransfer(
        {
          operationId,
          context: action.op === 'claim' ? 'dns-claim' : 'nft-dns',
          messages: [{ ...plan.message, bounce: true }],
        },
        async (review) => {
          checkSession()
          const decision = await requestWalletTransferApproval(
            overlayManager,
            {
              source: formatWalletAddress(review.identity.addressRaw),
              address: plan.message.address,
              amount: plan.message.amount,
              estimatedFee: review.estimatedFee,
              readOnly: true,
              ...(action.op === 'transfer' && { comment: action.comment?.trim(), commentEncrypted: action.encrypted }),
              dns: plan.review,
            },
            approvalId
          )
          if (decision.action !== 'approve') return false
          await plan.check()
          return true
        }
      )
      if (operation.execution === 'failed' || operation.execution === 'partial' || operation.phase === 'expired')
        ipcFailure('WALLET_DNS_FAILED', errors.failed)
      if (operation.phase !== 'included') return 'pending' as const
      for (const delay of [0, 1500, 3000]) {
        if (delay) await new Promise((resolve) => setTimeout(resolve, delay))
        checkSession()
        const next = await readNftDns(bridge, address).catch(() => null)
        checkSession()
        if (next && plan.confirmed(next)) return 'confirmed' as const
      }
      return 'pending' as const
    } catch (error) {
      if (error instanceof IpcBoundaryError) throw error
      if (error instanceof WalletEngineError) {
        if (error.code === 'USER_CANCELLED') return 'cancelled' as const
        if (error.code === 'INSUFFICIENT_BALANCE') ipcFailure(error.code, errors.balanceLow)
        if (error.code === 'TRANSACTION_PENDING') ipcFailure(error.code, errors.pending)
        if (error.code === 'DNS_CHANGED' || error.code === 'INVALID_DNS_RECORD') ipcFailure(error.code, error.message)
      }
      if (walletManager.getOperation(operationId)) return 'pending' as const
      ipcFailure('WALLET_DNS_FAILED', errors.failed, false, error)
    } finally {
      overlayManager.hide(approvalId)
    }
  })

  secureContractHandle(walletGetAssetThumbnailContract, async (key) => {
    const source = thumbnails.get(key)
    if (!source || !registry.tonIndexerClient.isEnabled()) return null
    const check = () => {
      if (walletManager.getSessionRevision() !== source.session)
        ipcFailure('IDENTITY_CHANGED', 'Wallet session changed while loading a thumbnail')
      if (walletManager.getState().isLocked) ipcFailure('WALLET_LOCKED', 'Unlock the wallet first')
    }
    check()
    const preview = await loadAssetImage(source.previewUrl)
    check()
    if (preview || !source.thumbnailUrl || source.thumbnailUrl === source.previewUrl) return preview
    const image = await loadAssetImage(source.thumbnailUrl)
    check()
    return image
  })

  secureContractHandle(walletGetNftsContract, async (query) => {
    const { tonIndexerClient } = registry
    const state = walletManager.getState()
    if (!state.addressRaw) ipcFailure('WALLET_UNAVAILABLE', 'Wallet is not initialized')
    if (state.isLocked) ipcFailure('WALLET_LOCKED', 'Unlock the wallet before loading NFTs')
    if (!tonIndexerClient.isEnabled()) return { status: 'disabled' as const }

    const session = walletManager.getSessionRevision()
    if (typeof query !== 'number' && ('wonForSession' in query ? query.wonForSession : query.session) !== session)
      ipcFailure('IDENTITY_CHANGED', 'Wallet session changed while loading NFTs')
    const page =
      typeof query !== 'number' && 'wonForSession' in query
        ? tonIndexerClient.getWonDnsAuctions(state.addressRaw).then((won) => ({
            nfts: won.filter((nft) => nft.dnsKind === 'ton'),
            nextOffset: null,
          }))
        : nftPage(state.addressRaw, session, query)
    const result = await page.catch((error) => {
      if (walletManager.getSessionRevision() !== session)
        ipcFailure('IDENTITY_CHANGED', 'Wallet session changed while loading NFTs')
      ipcFailure('WALLET_NFTS_FAILED', 'Unable to load NFTs', false, error)
    })
    if (walletManager.getSessionRevision() !== session)
      ipcFailure('IDENTITY_CHANGED', 'Wallet session changed while loading NFTs')
    const nfts = result.nfts.map(({ thumbnailUrl, previewUrl, ...nft }) => {
      const thumbnailKey = hasLocalDnsArtwork(nft.dnsKind, nft.name)
        ? undefined
        : rememberThumbnail(session, previewUrl, thumbnailUrl)
      return {
        ...nft,
        thumbnailKey,
        address: formatWalletAddress(nft.address),
        collectionAddress: nft.collectionAddress ? formatWalletAddress(nft.collectionAddress) : undefined,
        ownerAddress: nft.ownerAddress ? formatWalletAddress(nft.ownerAddress) : undefined,
      }
    })
    return { status: 'ready' as const, session, nfts, nextOffset: result.nextOffset }
  })

  secureContractHandle(walletClearHistoryContract, async () => {
    try {
      await walletManager.clearHistory()
      return { success: true as const }
    } catch (error) {
      ipcFailure('WALLET_HISTORY_CLEAR_FAILED', 'Unable to clear wallet history', false, error)
    }
  })

  secureContractHandle(walletExportKeyContract, () => {
    const state = walletManager.getState()
    if (!state.isCreated) {
      ipcFailure('WALLET_NOT_FOUND', 'No wallet exists')
    }
    // SECURITY: Only return public key, NEVER private key
    return { publicKey: state.publicKey, address: state.address, addressRaw: state.addressRaw }
  })

  secureContractHandle(walletApprovePaymentContract, async (paymentId) => {
    await paymentInterceptor.approvePayment(paymentId)
    return { success: true as const }
  })

  secureContractHandle(walletRejectPaymentContract, (paymentId) => {
    paymentInterceptor.rejectPayment(paymentId)
    return { success: true as const }
  })

  tonsiteContractHandle(
    walletPayForXhrContract,
    (event) => registry.tabManager.resolveSenderIdentity(event.sender),
    async (_domain, event, payload) => {
      const { url } = payload
      const sender = event.sender
      try {
        const reqOrigin = new URL(url).origin
        const pageOrigin = new URL(sender.getURL()).origin
        if (reqOrigin !== pageOrigin) {
          ipcFailure('CROSS_ORIGIN', 'Payment URL must match the page origin')
        }
        log.debug(`pay-for-xhr origin: ${reqOrigin}`)
      } catch {
        ipcFailure('INVALID_URL', 'Invalid payment URL')
      }
      const result = await paymentInterceptor.requestXhrPayment(sender.id, url)
      if (!result.success) ipcFailure('PAYMENT_FAILED', 'Payment could not be completed', false, result.error)
      return { success: true as const }
    }
  )

  secureContractHandle(walletDiscoverAccountsContract, async (mnemonic) => {
    const bridge = tonBridgeProviders.wallet.getBridge()
    try {
      return await discoverWalletAccounts(mnemonic, bridge ?? undefined)
    } catch (error) {
      const invalid = toError(error).message === 'Invalid mnemonic phrase'
      ipcFailure(
        invalid ? 'INVALID_MNEMONIC' : 'ACCOUNT_DISCOVERY_FAILED',
        invalid ? 'Invalid mnemonic phrase' : 'Unable to discover wallet accounts',
        false,
        invalid ? undefined : error
      )
    } finally {
      mnemonic.fill('')
    }
  })

  registerWalletImport(registry, disconnectActiveWallet, clearAccountScopedState)

  secureContractHandle(walletDeleteContract, async (password, id?: string) => {
    if (id) {
      let target: Awaited<ReturnType<typeof walletManager.walletTarget>>
      try {
        target = await walletManager.walletTarget(id)
      } catch (error) {
        ipcFailure('WALLET_NOT_FOUND', 'Wallet not found', false, error)
      }
      const accounts = walletManager.snapshot().accounts
      const next = accounts.activeId === id ? accounts.profiles.find((profile) => profile.id !== id) : undefined
      const nextWallet = next ? (next.name ? `${next.name} · ${next.address}` : next.address) : undefined
      if (
        !(await requestWalletDeletionApproval(overlayManager, target.profile.address, target.profile.name, nextWallet))
      )
        ipcFailure('USER_CANCELLED', 'Wallet deletion cancelled')
      const activeBefore = walletManager.snapshot().accounts.activeId
      try {
        const result = await walletManager.removeTarget(id, target.fingerprint, password)
        if (activeBefore === id) {
          paymentInterceptor.clearAccountState()
          await clearAccountScopedState()
        }
        return result
      } catch (error) {
        if (error instanceof WalletDecryptionError)
          ipcFailure('INVALID_PASSWORD', 'Invalid wallet password', false, error)
        ipcFailure('WALLET_DELETE_FAILED', 'Unable to delete wallet', false, error)
      }
    }
    const state = walletManager.getState()
    if (!state.isCreated && !state.decryptFailed) {
      ipcFailure('WALLET_NOT_FOUND', 'No wallet to delete')
    }
    if (!state.passwordProtected) {
      ipcFailure('WALLET_PASSWORD_REQUIRED', 'Set a wallet password before deleting the wallet')
    }
    const walletIdentity = walletManager.getIdentitySnapshot()
    if (!walletIdentity) ipcFailure('WALLET_DELETE_FAILED', 'Wallet identity is unavailable')
    try {
      await walletManager.authenticatePassword(password)
    } catch (error) {
      ipcFailure('INVALID_PASSWORD', 'Invalid wallet password', false, error)
    }
    if (!(await requestWalletDeletionApproval(overlayManager, state.address))) {
      ipcFailure('USER_CANCELLED', 'Wallet deletion cancelled')
    }
    paymentInterceptor.clearAccountState()
    let result: WalletState
    try {
      result = await walletManager.deleteWallet(password, walletIdentity)
    } catch (error) {
      if (error instanceof WalletDecryptionError) {
        ipcFailure('INVALID_PASSWORD', 'Invalid wallet password', false, error)
      }
      ipcFailure('WALLET_DELETE_FAILED', 'Unable to delete wallet', false, error)
    }
    await clearAccountScopedState()
    return result
  })

  secureContractHandle(walletExportMnemonicContract, async (password?: string, id?: string) => {
    const target = id ? await walletManager.walletTarget(id).catch(() => null) : null
    if (id && !target) ipcFailure('MNEMONIC_UNAVAILABLE', 'Unable to open the selected wallet')
    const passwordProtected = target?.passwordProtected ?? walletManager.getState().passwordProtected
    if (!passwordProtected && process.platform === 'darwin' && systemPreferences.canPromptTouchID()) {
      try {
        await systemPreferences.promptTouchID('Show TON wallet recovery phrase')
      } catch (error) {
        ipcFailure('USER_CANCELLED', 'Recovery phrase export cancelled', false, error)
      }
    }
    try {
      return id && target
        ? await walletManager.exportProfileMnemonic(id, target.fingerprint, password)
        : await walletManager.exportMnemonic(password)
    } catch (error) {
      if (error instanceof WalletDecryptionError && !(error instanceof WalletSystemStorageError)) {
        ipcFailure('INVALID_PASSWORD', 'Unable to unlock the wallet with this password', false, error)
      }
      ipcFailure('MNEMONIC_UNAVAILABLE', 'Mnemonic is unavailable', false, error)
    }
  })

  secureContractHandle(walletEstimateReserveKeyFeeContract, async () => {
    const { wallet, errors } = getReserveKeyMessages(getSetting('appearance').language)
    if (!walletManager.getState().backupVerified) ipcFailure('WALLET_BACKUP_REQUIRED', errors.WALLET_BACKUP_REQUIRED)
    if (!tonBridgeProviders.wallet.getBridge()) ipcFailure('BRIDGE_DISCONNECTED', errors.BRIDGE_DISCONNECTED)
    try {
      return await walletManager.estimateReserveKeyFee()
    } catch (error) {
      if (error instanceof WalletEngineError && error.code === 'INSUFFICIENT_BALANCE')
        ipcFailure(error.code, errors.INSUFFICIENT_BALANCE)
      ipcFailure('TRANSFER_PREFLIGHT_FAILED', wallet.feeError, true, error)
    }
  })

  secureContractHandle(walletPublishReserveKeysContract, async (password?: string) => {
    const { errors } = getReserveKeyMessages(getSetting('appearance').language)
    const state = walletManager.getState()
    if (!state.isCreated) ipcFailure('WALLET_UNAVAILABLE', errors.WALLET_UNAVAILABLE)
    if (state.isLocked || state.needsPasswordSetup) ipcFailure('WALLET_LOCKED', errors.WALLET_LOCKED)
    if (!state.backupVerified) ipcFailure('WALLET_BACKUP_REQUIRED', errors.WALLET_BACKUP_REQUIRED)
    if (!tonBridgeProviders.wallet.getBridge()) ipcFailure('BRIDGE_DISCONNECTED', errors.BRIDGE_DISCONNECTED)
    const approvalId = `wallet-reserve-keys-${crypto.randomUUID()}`
    try {
      return await walletManager.publishReserveKeys(
        password,
        async ({ address, amount, estimatedFee, mlHash, slhHash }) => {
          const decision = await requestWalletTransferApproval(
            overlayManager,
            { address, amount, estimatedFee, readOnly: true, reserveKeys: { mlHash, slhHash } },
            approvalId
          )
          return decision.action === 'approve'
        }
      )
    } catch (error) {
      if (error instanceof WalletDecryptionError) ipcFailure('INVALID_PASSWORD', errors.INVALID_PASSWORD)
      if (error instanceof WalletEngineError && Object.hasOwn(errors, error.code))
        ipcFailure(error.code, errors[error.code as keyof typeof errors], error.retryable)
      ipcFailure('RESERVE_KEY_PUBLICATION_FAILED', errors.RESERVE_KEY_PUBLICATION_FAILED)
    } finally {
      overlayManager.hide(approvalId)
    }
  })

  secureContractHandle(walletUnlockContract, async (password, previousPassword?: string) => {
    if (!walletManager.getState().isCreated) ipcFailure('WALLET_NOT_FOUND', 'No wallet exists')
    try {
      return previousPassword
        ? await walletManager.unlockShared(password, previousPassword)
        : await walletManager.unlock(password)
    } catch (error) {
      if (error instanceof PreviousWalletPasswordRequired)
        ipcFailure('WALLET_PREVIOUS_PASSWORD_REQUIRED', error.message, false, error)
      ipcFailure('INVALID_PASSWORD', 'Invalid wallet password', false, error)
    }
  })

  secureContractHandle(walletLockContract, () => {
    if (!walletManager.getState().isCreated) ipcFailure('WALLET_NOT_FOUND', 'No wallet exists')
    return walletManager.lock()
  })

  secureContractHandle(walletSetupPasswordContract, async (password) => {
    if (!walletManager.getState().isCreated) ipcFailure('WALLET_NOT_FOUND', 'No wallet exists')
    try {
      return await walletManager.setupPassword(password)
    } catch (error) {
      ipcFailure('WALLET_PASSWORD_SETUP_FAILED', 'Unable to protect the wallet', false, error)
    }
  })

  secureContractHandle(walletCreateBackupChallengeContract, async (password?: string, creationId?: string) => {
    const state = walletManager.getState()
    if (!creationId && (!state.isCreated || !state.publicKey)) ipcFailure('WALLET_NOT_FOUND', 'No wallet exists')
    try {
      return creationId
        ? await walletManager.challengeWalletCreation(creationId, password)
        : await walletManager.createBackupChallenge(password)
    } catch (error) {
      ipcFailure('BACKUP_CHALLENGE_FAILED', 'Unable to create backup challenge', false, error)
    }
  })

  secureContractHandle(
    walletMarkBackupVerifiedContract,
    async (challengeId, password, answers, creationId?: string) => {
      try {
        return creationId
          ? await walletManager.completeWalletCreation(
              creationId,
              challengeId,
              password,
              answers,
              disconnectActiveWallet
            )
          : await walletManager.verifyBackup(challengeId, password, answers)
      } catch (error) {
        ipcFailure('BACKUP_VERIFICATION_FAILED', 'Unable to verify wallet backup', false, error)
      }
    }
  )

  secureContractHandle(walletChangePasswordContract, async (currentPassword, nextPassword) => {
    if (!walletManager.getState().isCreated) ipcFailure('WALLET_NOT_FOUND', 'No wallet exists')
    try {
      return await walletManager.changePassword(currentPassword, nextPassword)
    } catch (error) {
      ipcFailure('WALLET_PASSWORD_CHANGE_FAILED', 'Unable to change wallet password', false, error)
    }
  })

  secureContractHandle(walletPageOpenContract, (open) => {
    try {
      walletManager.setPageOpen(open)
    } catch (error) {
      ipcFailure('WALLET_PAGE_STATE_FAILED', 'Unable to update wallet page state', false, error)
    }
    return { success: true as const }
  })

  secureContractHandle(walletSensitiveDisplayContract, (active) => {
    const window = getMainWindow()
    if (!window) ipcFailure('SENSITIVE_DISPLAY_FAILED', 'Main window unavailable')
    window.setContentProtection(active)
    return { success: true as const }
  })

  log.debug('Wallet handlers registered')
}
