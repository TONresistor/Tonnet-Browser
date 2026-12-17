import type { OverlayManager } from '../windows/overlay-manager'
import { getMainWindow } from '../windows/main'
import { WALLET_MAX_COMMENT_BYTES } from '../../shared/constants'
import { getReserveKeyMessages } from '../../shared/reserve-key-messages'
import { getSwapSystemMessages } from '../../shared/swap-system-messages'
import type { DnsReview } from '../../wallet-engine'
import { getDnsApprovalMessages, getWalletTransferMessages } from '../../shared/wallet-transfer-messages'
import { normalizeComment } from './comment'
import { getSetting } from '../settings'

function formatGram(nano: string, decimals = 9): string {
  const value = BigInt(nano)
  const scale = 10n ** BigInt(decimals)
  const whole = value / scale
  const fraction = (value % scale).toString().padStart(decimals, '0').replace(/0+$/, '')
  return fraction ? `${whole}.${fraction}` : `${whole}`
}

type WalletTransferApprovalResult =
  | { action: 'approve' | 'cancel' }
  | { action: 'set-memo'; comment?: string }
  | { action: 'set-encryption'; encrypted: boolean }

export function requestWalletTransferApproval(
  overlayManager: OverlayManager,
  transfer: {
    address: string
    source?: string
    amount: string
    recipients?: readonly { address: string; amount: string }[]
    domain?: string
    comment?: string
    commentEncrypted?: boolean
    estimatedFee: string
    readOnly?: boolean
    swap?: { sell: string; minimum: string; slippage: string; route: string; expiresAt: number }
    bid?: string
    dns?: DnsReview
    reserveKeys?: { mlHash: string; slhHash: string }
    jetton?: { master: string; decimals: number; symbol?: string }
  },
  id = `wallet-transfer-${crypto.randomUUID()}`
): Promise<WalletTransferApprovalResult> {
  return new Promise((resolve) => {
    const window = getMainWindow()
    if (!window) return resolve({ action: 'cancel' })
    const language = getSetting('appearance').language
    const dns = transfer.dns
    const dnsCopy = getDnsApprovalMessages(language)
    const reserveKeysCopy = transfer.reserveKeys && getReserveKeyMessages(language).approval
    const swapCopy = transfer.swap && getSwapSystemMessages(language).approval
    const sendCopy = getWalletTransferMessages(language).approval
    const bounds = window.getContentBounds()
    let settled = false
    let expiry: ReturnType<typeof setTimeout> | undefined

    const finish = (result: WalletTransferApprovalResult, hide = true): void => {
      if (settled) return
      settled = true
      clearTimeout(expiry)
      if (hide) overlayManager.hide(id)
      resolve(result)
    }

    const showReview = (memoDraft?: string, memoError?: string): void => {
      const shown = overlayManager.show(
        id,
        { x: 0, y: 0, width: bounds.width, height: bounds.height },
        {
          type: 'approval',
          iconTon: !transfer.jetton,
          wide: Boolean(reserveKeysCopy || dns),
          title: transfer.bid
            ? dnsCopy.bid
            : dns
              ? dnsCopy[dns.operation]
              : (swapCopy?.title ?? reserveKeysCopy?.title ?? sendCopy.title),
          subtitle:
            transfer.bid ??
            dns?.name ??
            transfer.swap?.route ??
            reserveKeysCopy?.subtitle ??
            (transfer.domain ? sendCopy.resolvedFrom.replace('{{domain}}', () => transfer.domain!) : 'Tonnet'),
          amount:
            transfer.swap?.sell ??
            (transfer.jetton
              ? `${formatGram(transfer.amount, transfer.jetton.decimals)} ${transfer.jetton.symbol ?? sendCopy.jetton}`
              : `${formatGram(transfer.amount)} GRAM`),
          rows: [
            ...(transfer.source ? [{ label: 'From wallet', value: transfer.source }] : []),
            ...(transfer.swap && swapCopy
              ? [
                  { label: swapCopy.minimum, value: transfer.swap.minimum },
                  { label: swapCopy.slippage, value: transfer.swap.slippage },
                  { label: swapCopy.attached, value: `${formatGram(transfer.amount)} GRAM` },
                ]
              : transfer.recipients && transfer.recipients.length > 1
                ? transfer.recipients.map((recipient, index) => ({
                    label: `${sendCopy.recipient} ${index + 1}`,
                    value: `${recipient.address} ${formatGram(recipient.amount)} GRAM`,
                  }))
                : [
                    {
                      label: dns ? dnsCopy.contract : (reserveKeysCopy?.recipient ?? sendCopy.recipient),
                      value: transfer.address,
                      stacked: Boolean(reserveKeysCopy || dns),
                    },
                  ]),
            ...(dns?.field ? [{ label: dnsCopy.record, value: dns.field, stacked: true }] : []),
            ...(dns?.value !== undefined
              ? [
                  {
                    label:
                      dns.operation === 'transfer' || dns.operation === 'claim' ? sendCopy.recipient : dnsCopy.value,
                    value: dns.value,
                    stacked: true,
                  },
                ]
              : []),
            ...(transfer.jetton ? [{ label: sendCopy.contract, value: transfer.jetton.master }] : []),
            ...(transfer.reserveKeys
              ? [
                  { label: 'ML-DSA-44 (SHA-512)', value: transfer.reserveKeys.mlHash, stacked: true },
                  { label: 'SLH-DSA-SHA2-192s (SHA-512)', value: transfer.reserveKeys.slhHash, stacked: true },
                ]
              : []),
            {
              label: swapCopy?.fee ?? reserveKeysCopy?.fee ?? sendCopy.fee,
              value: `~${formatGram(transfer.estimatedFee)} GRAM`,
            },
            ...(transfer.bid || (dns && !transfer.comment) || transfer.swap || transfer.reserveKeys
              ? []
              : [
                  {
                    label: sendCopy.memo,
                    value: transfer.comment ?? '',
                    action: transfer.readOnly
                      ? undefined
                      : {
                          id: 'set-memo',
                          label: sendCopy.edit,
                          editable: true,
                          field: 'memo',
                          value: memoDraft ?? transfer.comment ?? '',
                          placeholder: sendCopy.memoPlaceholder,
                          maxBytes: WALLET_MAX_COMMENT_BYTES,
                          error: memoError,
                          autoEdit: memoDraft !== undefined,
                        },
                  },
                ]),
            ...(transfer.comment
              ? [
                  {
                    label: sendCopy.encrypted,
                    ...(transfer.readOnly
                      ? { value: transfer.commentEncrypted ? sendCopy.yes : sendCopy.no }
                      : { toggle: { id: 'set-encryption', checked: Boolean(transfer.commentEncrypted) } }),
                  },
                ]
              : []),
          ],
          actions: [
            { id: 'deny', label: swapCopy?.cancel ?? reserveKeysCopy?.cancel ?? sendCopy.cancel },
            {
              id: 'approve',
              label: transfer.bid
                ? dnsCopy.confirmBid
                : dns
                  ? dnsCopy.approve
                  : (swapCopy?.approve ?? reserveKeysCopy?.confirm ?? sendCopy.send),
              primary: true,
            },
          ],
        },
        (actionType, actionData) => {
          if (actionType === 'set-memo') {
            const rawComment =
              actionData &&
              typeof actionData === 'object' &&
              typeof (actionData as { memo?: unknown }).memo === 'string'
                ? (actionData as { memo: string }).memo
                : ''
            try {
              finish({ action: 'set-memo', comment: normalizeComment(rawComment) }, false)
            } catch {
              showReview(rawComment, sendCopy.memoLimit.replace('{{max}}', String(WALLET_MAX_COMMENT_BYTES)))
            }
            return
          }
          if (actionType === 'set-encryption') {
            const encrypted =
              actionData &&
              typeof actionData === 'object' &&
              typeof (actionData as { enabled?: unknown }).enabled === 'boolean'
                ? (actionData as { enabled: boolean }).enabled
                : null
            if (encrypted === null) {
              showReview()
              return
            }
            finish({ action: 'set-encryption', encrypted }, false)
            return
          }
          finish({ action: actionType === 'approve' ? 'approve' : 'cancel' })
        },
        { autoDismiss: false }
      )
      if (!shown) finish({ action: 'cancel' })
    }

    if (transfer.swap)
      expiry = setTimeout(() => finish({ action: 'cancel' }), Math.max(0, transfer.swap.expiresAt * 1_000 - Date.now()))
    showReview()
  })
}

export function requestWalletReplacementApproval(
  overlayManager: OverlayManager,
  currentAddress: string,
  replacement: { address: string; version: string },
  name?: string | null,
  resettingPassword = false
): Promise<boolean> {
  return new Promise((resolve) => {
    const window = getMainWindow()
    if (!window) return resolve(false)
    const id = `wallet-replace-${crypto.randomUUID()}`
    const bounds = window.getContentBounds()
    const shown = overlayManager.show(
      id,
      { x: 0, y: 0, width: bounds.width, height: bounds.height },
      {
        type: 'approval',
        iconTon: true,
        title: resettingPassword ? 'Recover wallet and set a new Wallet password?' : 'Replace active wallet?',
        warning: resettingPassword
          ? 'Other wallets will still require the previous Wallet password or their own recovery phrases.'
          : 'The current encrypted wallet will be preserved as a local recovery backup.',
        rows: [
          {
            label: 'Current wallet',
            value: name ? `${name} · ${currentAddress}` : currentAddress || 'Unreadable wallet file',
          },
          { label: 'New wallet', value: replacement.address },
          { label: 'New account type', value: `${replacement.version} · TON` },
        ],
        actions: [
          { id: 'deny', label: 'Cancel' },
          { id: 'approve', label: 'Replace', primary: true },
        ],
      },
      (actionType) => {
        overlayManager.hide(id)
        resolve(actionType === 'approve')
      },
      { autoDismiss: false }
    )
    if (!shown) resolve(false)
  })
}

export function requestWalletDeletionApproval(
  overlayManager: OverlayManager,
  address: string,
  name?: string | null,
  nextWallet?: string,
  backup = false
): Promise<boolean> {
  return new Promise((resolve) => {
    const window = getMainWindow()
    if (!window) return resolve(false)
    const id = `wallet-delete-${crypto.randomUUID()}`
    const bounds = window.getContentBounds()
    const shown = overlayManager.show(
      id,
      { x: 0, y: 0, width: bounds.width, height: bounds.height },
      {
        type: 'approval',
        iconTon: true,
        title: backup ? 'Permanently delete this wallet backup?' : 'Permanently delete wallet?',
        warning: backup
          ? 'This permanently removes the selected encrypted copy from this device.'
          : 'This permanently removes the wallet keys stored on this device.',
        rows: [
          { label: 'Wallet', value: name ? `${name} · ${address}` : address || 'Unreadable wallet file' },
          ...(nextWallet ? [{ label: 'Next active wallet', value: nextWallet }] : []),
        ],
        actions: [
          { id: 'deny', label: 'Cancel' },
          { id: 'approve', label: 'Delete', primary: true },
        ],
      },
      (actionType) => {
        overlayManager.hide(id)
        resolve(actionType === 'approve')
      },
      { autoDismiss: false }
    )
    if (!shown) resolve(false)
  })
}
