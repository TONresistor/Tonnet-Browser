/**
 * Hook for starting the TON proxy connection from the landing screen.
 */

import { errorMessage } from '@shared/errors'
import { useState, useCallback, useEffect } from 'react'
import { useBrowserStore } from '../stores/browser'
import { proxyClient } from '@/features/proxy/client'

export function useProxy() {
  const [isConnecting, setIsConnecting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const setProxyStatus = useBrowserStore((s) => s.setProxyStatus)

  useEffect(() => {
    const offAutoConnect = proxyClient.onAutoConnect(() => {
      setError(null)
      setIsConnecting(true)
    })
    const offStatus = proxyClient.onStatus((status) => {
      // The proxy can stop between automatic retries. Only the final result ends the attempt.
      if (status.status !== 'error' && status.status !== 'connected') return
      setIsConnecting(false)
      setError(status.status === 'error' ? status.error || 'Failed to connect' : null)
    })
    return () => {
      offAutoConnect()
      offStatus()
    }
  }, [])

  const connect = useCallback(async () => {
    setIsConnecting(true)
    setError(null)

    try {
      const result = await proxyClient.connect()
      if (result.success) {
        // Proxy started successfully - consider it "connected" for UI purposes
        // StatusBar will show "Syncing..." until DHT sync completes
        setProxyStatus(true, false, result.port)
      } else {
        setError(result.error ?? 'Failed to connect')
        setProxyStatus(false)
      }
    } catch (err) {
      setError(errorMessage(err))
      setProxyStatus(false)
    } finally {
      setIsConnecting(false)
    }
  }, [setProxyStatus])

  return {
    isConnecting,
    error,
    connect,
  }
}
