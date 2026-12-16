import { useEffect, useState } from 'react'
import type { WalletNftDnsInfo, WalletNftDnsRequest } from '@shared/ipc-contract/wallet'
import { walletClient } from './client'

export type DnsAction = WalletNftDnsRequest['action']
type DnsStatus = '' | 'pending' | 'confirmed' | 'invalidRecipient' | 'invalid' | 'changed' | 'balance' | 'error'

function operationError(error: unknown, action: DnsAction): DnsStatus {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : null
  switch (code) {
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

export function useWalletNftDns(address: string, onTransferred: () => void) {
  const [recipient, setRecipient] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [status, setStatus] = useState<DnsStatus>('')
  const [info, setInfo] = useState<WalletNftDnsInfo | null>(null)
  const [refresh, setRefresh] = useState(0)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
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

  const editable = Boolean(info?.editable && !loading && !failed && !saving && status !== 'pending')
  const submit = async (action: DnsAction) => {
    if (!info || !editable) return false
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
      setStatus(result)
      setRecipient(null)
      if (result === 'confirmed') {
        if (action.op === 'transfer') onTransferred()
        else setRefresh((v) => v + 1)
      }
      return result === 'confirmed'
    } catch (error) {
      setStatus(operationError(error, action))
      return false
    } finally {
      setSaving(false)
    }
  }

  const toggleTransfer = (open: boolean) => {
    setStatus('')
    setRecipient(open ? '' : null)
  }

  return { info, loading, failed, editable, saving, status, submit, recipient, setRecipient, toggleTransfer }
}
