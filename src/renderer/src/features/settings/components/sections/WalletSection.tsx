/**
 * Wallet settings section.
 * Uses a local draft that integrates with the global Save/Discard flow
 * via onDirtyChange/onSave/onDiscard callbacks.
 */

import { memo, useState, useEffect, useCallback } from 'react'
import { SectionHeader } from '../shared/SectionHeader'
import { GroupHeader } from '../shared/GroupHeader'
import { SettingRow } from '../shared/SettingRow'
import { Toggle } from '../shared/Toggle'
import { TextInput } from '../shared/TextInput'
import { createLogger } from '@/logger'
import { walletClient } from '@/features/wallet/client'
import { useTranslation } from 'react-i18next'
import { WalletSettingsSchema, type WalletSettings } from '@shared/types'
import { LoaderCircle } from 'lucide-react'
import { WalletManagementPanel } from './WalletManagementPanel'
import { ConnectedAppsPanel } from './ConnectedAppsPanel'
import { useSectionHandle } from '@/hooks/useSectionHandle'
import { settingsClient } from '@/features/settings/client'
import { usePreferencesStore } from '@/features/settings/preferences-store'
import { DEFAULT_TON_INDEXER_ENDPOINT } from '@shared/constants'

const log = createLogger('wallet-settings')

const DEFAULT_WALLET_SETTINGS: WalletSettings = {
  paymentMode: 'off',
  notificationStyle: 'popup',
  limits: { perRequest: '0', perDay: '0', perSitePerMonth: '0' },
  sitePolicies: [],
  autoPayDomains: [],
  autoLockMinutes: 5,
  indexerEnabled: false,
  indexerEndpoint: DEFAULT_TON_INDEXER_ENDPOINT,
  indexerApiKey: '',
}

export interface WalletSectionHandle {
  settings: Pick<WalletSettings, 'autoLockMinutes' | 'indexerEnabled' | 'indexerEndpoint' | 'indexerApiKey'>
  invalidEndpoint: boolean
  discard: () => void
  hasChanges: boolean
}

interface WalletSectionProps {
  visible?: boolean
  onDirtyChange?: (dirty: boolean) => void
  sectionRef?: React.RefObject<WalletSectionHandle | null>
}

export const WalletSection = memo(function WalletSection({
  visible = true,
  onDirtyChange,
  sectionRef,
}: WalletSectionProps) {
  const { t } = useTranslation('settings')
  const tonConnectEnabled = usePreferencesStore((state) => state.saved.tonConnectEnabled)
  const [saved, setSaved] = useState<WalletSettings>(DEFAULT_WALLET_SETTINGS)
  const [draft, setDraft] = useState<WalletSettings>(DEFAULT_WALLET_SETTINGS)
  const [isLoading, setIsLoading] = useState(true)
  const [autoLockInput, setAutoLockInput] = useState<string | null>(null)

  const minutes = autoLockInput !== null && /^\d+$/.test(autoLockInput) ? Number(autoLockInput) : null
  const nextAutoLock = minutes !== null && minutes <= 1440 ? minutes : draft.autoLockMinutes
  const savingWallet = usePreferencesStore((state) => Boolean(state.pendingSections?.wallet))
  const hasChanges =
    savingWallet || JSON.stringify(saved) !== JSON.stringify({ ...draft, autoLockMinutes: nextAutoLock })

  // Load settings on mount
  useEffect(() => {
    let active = true
    let canonicalRevision = 0
    let initialized = false
    const off = settingsClient.onChanged((change) => {
      if (!change.settings || (!change.reset && change.category !== 'wallet')) return
      canonicalRevision += 1
      const next = change.settings.wallet
      const values = change.values as Partial<WalletSettings> | undefined
      const submitted =
        !change.reset && initialized ? usePreferencesStore.getState().pendingSections?.wallet : undefined
      const replaceIndexerDraft =
        change.reset ||
        !initialized ||
        !values ||
        ['indexerEnabled', 'indexerEndpoint', 'indexerApiKey'].some((key) =>
          Object.prototype.hasOwnProperty.call(values, key)
        )
      if (change.reset || !initialized || values?.autoLockMinutes !== undefined) {
        setAutoLockInput((input) =>
          submitted && input !== null && input !== String(submitted.autoLockMinutes) ? input : null
        )
      }
      setSaved(next)
      setDraft((current) => {
        const merged = { ...next }
        for (const key of ['indexerEnabled', 'indexerEndpoint', 'indexerApiKey', 'autoLockMinutes'] as const) {
          const editedAfterSave = submitted && key in submitted && current[key] !== submitted[key]
          if (editedAfterSave || (!replaceIndexerDraft && key !== 'autoLockMinutes')) {
            Object.assign(merged, { [key]: current[key] })
          }
        }
        return merged
      })
      setIsLoading(false)
      initialized = true
    })
    const loadRevision = canonicalRevision
    const load = async () => {
      try {
        const walletSettings = await walletClient.getSettings()
        if (!active || !walletSettings || canonicalRevision !== loadRevision) return
        const next = walletSettings as WalletSettings
        setSaved(next)
        setDraft(next)
        initialized = true
      } catch (err) {
        if (active) log.error('Failed to load wallet settings:', err)
      } finally {
        if (active) setIsLoading(false)
      }
    }
    void load()
    return () => {
      active = false
      off()
    }
  }, [])

  const invalidEndpoint = !WalletSettingsSchema.shape.indexerEndpoint.safeParse(draft.indexerEndpoint).success
  const settings = {
    autoLockMinutes: nextAutoLock,
    indexerEnabled: draft.indexerEnabled,
    indexerEndpoint: draft.indexerEndpoint,
    indexerApiKey: draft.indexerApiKey,
  }

  const discardChanges = useCallback(() => {
    setDraft(saved)
    setAutoLockInput(null)
  }, [saved])

  // Notify parent of dirty state + expose save/discard handle via ref
  useSectionHandle(sectionRef, { settings, invalidEndpoint, discard: discardChanges, hasChanges }, onDirtyChange)

  if (!visible) return null

  const updateDraft = (updates: Partial<WalletSettings>) => {
    setDraft((prev) => ({ ...prev, ...updates }))
  }

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <LoaderCircle className="h-6 w-6 text-muted-foreground animate-spin" aria-hidden="true" />
      </div>
    )
  }

  return (
    <div>
      <SectionHeader title={t('wallet.title')} description={t('wallet.description')} />

      <WalletManagementPanel
        autoLock={
          <SettingRow
            label="Auto-lock"
            description="Clear the decrypted signing key after this many minutes. Use 0 only if you understand the risk."
          >
            <TextInput
              value={autoLockInput ?? String(draft.autoLockMinutes)}
              onChange={(value) => {
                if (/^\d*$/.test(value)) setAutoLockInput(value)
              }}
              onBlur={() => {
                updateDraft({ autoLockMinutes: nextAutoLock })
                setAutoLockInput(null)
              }}
              inputMode="numeric"
              className="w-24 text-right tabular-nums"
              placeholder="5"
              ariaLabel="Wallet auto-lock minutes"
            />
          </SettingRow>
        }
      />

      {tonConnectEnabled && <ConnectedAppsPanel />}

      <div className="mt-4">
        <GroupHeader title={t('wallet.historyGroup', { defaultValue: 'Blockchain data' })} />
        <div className="settings-group px-4">
          <SettingRow
            label={t('wallet.indexerEnabled', { defaultValue: 'HTTP indexer fallback' })}
            description={t('wallet.indexerEnabledDesc', {
              defaultValue:
                'Use a clearnet indexer when the local Bridge cannot provide older history. Queried addresses are exposed.',
            })}
          >
            <Toggle
              checked={draft.indexerEnabled}
              onChange={(v) =>
                updateDraft({
                  indexerEnabled: v,
                  ...(!v && invalidEndpoint && { indexerEndpoint: saved.indexerEndpoint }),
                })
              }
              ariaLabel={t('wallet.indexerEnabled', { defaultValue: 'HTTP indexer fallback' })}
            />
          </SettingRow>
          {draft.indexerEnabled && (
            <>
              <SettingRow
                label={t('wallet.indexerEndpoint', { defaultValue: 'Indexer endpoint' })}
                description={t('wallet.indexerEndpointDesc', {
                  defaultValue: 'Toncenter-compatible v3 API base URL (Orbs or a self-hosted instance also work).',
                })}
              >
                <div className="w-64">
                  <TextInput
                    value={draft.indexerEndpoint}
                    aria-invalid={invalidEndpoint}
                    onChange={(v) => updateDraft({ indexerEndpoint: v })}
                    placeholder={DEFAULT_TON_INDEXER_ENDPOINT}
                    ariaLabel={t('wallet.indexerEndpoint', { defaultValue: 'Indexer endpoint' })}
                  />
                  {invalidEndpoint && (
                    <p role="alert" className="mt-1 text-xs text-destructive">
                      {t('errors.invalidIndexerEndpoint')}
                    </p>
                  )}
                </div>
              </SettingRow>
              <SettingRow
                label={t('wallet.indexerApiKey', { defaultValue: 'API key (optional)' })}
                description={t('wallet.indexerApiKeyDesc', { defaultValue: 'Relaxes rate limits on shared indexers.' })}
              >
                <TextInput
                  value={draft.indexerApiKey}
                  onChange={(v) => updateDraft({ indexerApiKey: v })}
                  placeholder="Optional"
                  ariaLabel={t('wallet.indexerApiKey', { defaultValue: 'API key' })}
                />
              </SettingRow>
            </>
          )}
        </div>
      </div>
    </div>
  )
})
