import { useEffect, useState } from 'react'
import type { WalletNftDnsInfo, WalletNftDnsRequest } from '@shared/ipc-contract/wallet'
import { walletClient } from './client'

export type DnsAction = WalletNftDnsRequest['action']
type DnsStatus =
  | 'encryptionUnavailable'
  | ''
  | 'pending'
  | 'invalidRecipient'
  | 'invalid'
  | 'changed'
  | 'balance'
  | 'error'

function operationError(error: unknown, action: DnsAction): DnsStatus {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : null
  switch (code) {
    case 'ENCRYPTED_COMMENT_UNAVAILABLE':
      return 'encryptionUnavailable'
    case 'INVALID_DNS_RECORD':
      return action.op === 'transfer' ? 'invalidRecipient' : 'invalid'
    case 'DNS_CHANGED':
      return 'changed'
    case 'INSUFFICIENT_BALANCE':
      return 'balance'
    case 'TRANSACTION_PENDING':
      return 'pending'
    default:
      return 'error'
  }
}

export function useWalletNftDns(address: string | undefined, onTransferred: () => void) {
  const [transferring, setTransferring] = useState(false)
  const [saving, setSaving] = useState(false)
  const [status, setStatus] = useState<DnsStatus>('')
  const [info, setInfo] = useState<WalletNftDnsInfo | null>(null)
  const [refresh, setRefresh] = useState(0)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!address) return
    let current = true
    setLoading(true)
    setFailed(false)
    walletClient
      .nftDns(address)
      .then((result) => {
        if (current) setInfo(result)
      })
      .catch(() => {
        if (current) setFailed(true)
      })
      .finally(() => {
        if (current) setLoading(false)
      })
    return () => {
      current = false
    }
  }, [address, refresh])

  const ready = !loading && !failed && !saving && status !== 'pending'
  const editable = Boolean(info?.editable && ready)
  const claimable = Boolean(info?.claimable && ready)
  const submit = async (action: DnsAction) => {
    if (!address || !info || !(action.op === 'claim' ? claimable : editable)) return false
    setSaving(true)
    setStatus('')
    try {
      const result = await walletClient.changeNftDns({
        address,
        session: info.session,
        revision: info.revision,
        action,
      })
      if (result === 'cancelled') return false
      if (result === 'pending') {
        setStatus('pending')
        return false
      }
      if (action.op === 'transfer' || action.op === 'claim') onTransferred()
      else setRefresh((v) => v + 1)
      return true
    } catch (error) {
      setStatus(operationError(error, action))
      return false
    } finally {
      setSaving(false)
    }
  }

  const toggleTransfer = (open: boolean) => {
    if (status !== 'pending') setStatus('')
    setTransferring(open)
  }

  return { info, loading, failed, editable, claimable, saving, status, submit, transferring, toggleTransfer }
}
