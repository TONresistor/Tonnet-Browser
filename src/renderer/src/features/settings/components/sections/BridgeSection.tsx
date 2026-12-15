/**
 * Bridge settings section.
 * Manages bridge config (namespaces, security, advanced) and permissions.
 */

import { memo, useState, useEffect, useCallback } from 'react'
import { bridgeClient } from '@/features/bridge/client'
import { ChevronDown, AlertTriangle, RotateCw } from 'lucide-react'
import { cn } from '@/lib/utils'
import { SectionHeader } from '../shared/SectionHeader'
import { SettingRow } from '../shared/SettingRow'
import { Toggle } from '../shared/Toggle'
import { Segmented } from '@/components/ui/ios/Segmented'
import { NumberInput } from '../shared/NumberInput'
import { GroupHeader } from '../shared/GroupHeader'
import { createLogger } from '@/logger'
import { useTranslation } from 'react-i18next'
import {
  BridgeConfigPartialSchema,
  REQUIRED_NAMESPACES,
  OPTIONAL_NAMESPACES,
  isRequiredNamespace,
} from '@shared/bridge-config'
import type { BridgeConfig, NamespaceKey } from '@shared/bridge-config'
import type { BridgePermission } from '@shared/types'
import { useSectionHandle } from '@/hooks/useSectionHandle'
import { settingsClient } from '@/features/settings/client'
import { usePreferencesStore } from '@/features/settings/preferences-store'

const log = createLogger('bridge-settings')

// --- Types ---

export interface BridgeSectionHandle {
  policy?: 'ask' | 'deny'
  saveConfig?: () => Promise<void>
  invalidConfig: boolean
  discard: () => void
  hasChanges: boolean
}

interface BridgeSectionProps {
  visible?: boolean
  restartRequired: boolean
  onRestartRequiredChange: (required: boolean) => void
  onDirtyChange?: (dirty: boolean) => void
  sectionRef?: React.RefObject<BridgeSectionHandle | null>
}

// --- Helpers ---

function getNamespaceEnabled(config: BridgeConfig | null, ns: NamespaceKey): boolean {
  if (!config?.namespaces) return true
  const nsConfig = config.namespaces[ns] as { enabled?: boolean } | undefined
  if (!nsConfig) return true
  return nsConfig.enabled !== false
}

function deepClone<T>(obj: T): T {
  return JSON.parse(JSON.stringify(obj))
}

// --- Component ---

export const BridgeSection = memo(function BridgeSection({
  visible = true,
  restartRequired,
  onRestartRequiredChange,
  onDirtyChange,
  sectionRef,
}: BridgeSectionProps) {
  const { t } = useTranslation('settings')

  // Bridge config state
  const [savedConfig, setSavedConfig] = useState<BridgeConfig | null>(null)
  const [editedConfig, setEditedConfig] = useState<BridgeConfig | null>(null)
  const draftConfig = editedConfig ?? savedConfig

  // Default policy state
  const [savedPolicy, setSavedPolicy] = useState<'ask' | 'deny'>('ask')
  const [draftPolicy, setDraftPolicy] = useState<'ask' | 'deny'>('ask')

  // UI state
  const [permissions, setPermissions] = useState<BridgePermission[]>([])
  const [restarting, setRestarting] = useState(false)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [isLoading, setIsLoading] = useState(true)

  const configChanged = JSON.stringify(savedConfig) !== JSON.stringify(draftConfig)
  const policyChanged = savedPolicy !== draftPolicy
  const savingPolicy = usePreferencesStore((state) => state.pendingSections?.bridge?.defaultPolicy !== undefined)
  const hasChanges = configChanged || policyChanged || savingPolicy

  // Load on mount
  useEffect(() => {
    let active = true
    let canonicalRevision = 0
    let resetSinceLoad = false
    let policyInitialized = false
    const off = settingsClient.onChanged((change) => {
      if (!change.settings || (!change.reset && change.category !== 'bridge')) return
      canonicalRevision += 1
      resetSinceLoad ||= change.reset === true
      if (change.reset) setEditedConfig(null)
      const next = change.settings.bridge
      const values = change.values as Partial<typeof next> | undefined
      const replacePolicyDraft =
        change.reset || !policyInitialized || !values || Object.prototype.hasOwnProperty.call(values, 'defaultPolicy')
      setSavedPolicy(next.defaultPolicy)
      if (replacePolicyDraft) {
        const submitted =
          !change.reset && policyInitialized
            ? usePreferencesStore.getState().pendingSections?.bridge?.defaultPolicy
            : undefined
        setDraftPolicy((current) => (submitted !== undefined && current !== submitted ? current : next.defaultPolicy))
      }
      policyInitialized = true
      setPermissions((current) => {
        if (change.reset) return next.permissions
        const persistent = new Set(next.permissions.map((permission) => `${permission.domain}:${permission.scope}`))
        return [
          ...next.permissions,
          ...current.filter(
            (permission) =>
              permission.decision === 'session' && !persistent.has(`${permission.domain}:${permission.scope}`)
          ),
        ]
      })
    })
    const loadRevision = canonicalRevision
    const load = async () => {
      try {
        const [config, bridgeSettings, perms] = await Promise.all([
          bridgeClient.getConfig(),
          bridgeClient.getSettings(),
          bridgeClient.getPermissions(),
        ])

        if (!active) return
        if (config) setSavedConfig(config)

        if (canonicalRevision === loadRevision) {
          const policy = (bridgeSettings as { defaultPolicy?: string })?.defaultPolicy
          if (policy === 'ask' || policy === 'deny') {
            setSavedPolicy(policy)
            setDraftPolicy(policy)
            policyInitialized = true
          }

          if (Array.isArray(perms)) setPermissions(perms)
        } else if (Array.isArray(perms) && !resetSinceLoad) {
          setPermissions((current) => {
            const occupied = new Set(current.map((permission) => `${permission.domain}:${permission.scope}`))
            return [
              ...current,
              ...perms.filter(
                (permission) =>
                  permission.decision === 'session' && !occupied.has(`${permission.domain}:${permission.scope}`)
              ),
            ]
          })
        }
      } catch (err) {
        if (active) log.error('Failed to load bridge settings:', err)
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

  const saveConfig = useCallback(async () => {
    if (!draftConfig) return
    await bridgeClient.setConfig(draftConfig)
    setSavedConfig(draftConfig)
    setEditedConfig((current) => (current === draftConfig ? null : current))
    onRestartRequiredChange(true)
  }, [draftConfig, onRestartRequiredChange])

  const discardChanges = useCallback(() => {
    setEditedConfig(null)
    setDraftPolicy(savedPolicy)
  }, [savedPolicy])

  useSectionHandle(
    sectionRef,
    {
      policy: policyChanged ? draftPolicy : undefined,
      saveConfig: configChanged ? saveConfig : undefined,
      invalidConfig: configChanged && !BridgeConfigPartialSchema.safeParse(draftConfig).success,
      discard: discardChanges,
      hasChanges,
    },
    onDirtyChange
  )

  if (!visible) return null

  function setDraftConfig(update: (current: BridgeConfig | null) => BridgeConfig | null) {
    setEditedConfig((current) => update(current ?? savedConfig))
  }

  // Config updaters
  const setNamespaceEnabled = (ns: NamespaceKey, enabled: boolean) => {
    if (isRequiredNamespace(ns)) return
    setDraftConfig((prev) => {
      if (!prev) return prev
      const next = deepClone(prev)
      if (!next.namespaces[ns]) {
        ;(next.namespaces as unknown as Record<string, Record<string, unknown>>)[ns] = {}
      }
      ;(next.namespaces[ns] as { enabled?: boolean }).enabled = enabled
      return next
    })
  }

  const setSecurityField = (ns: 'adnl' | 'dht', field: string, value: boolean) => {
    setDraftConfig((prev) => {
      if (!prev) return prev
      const next = deepClone(prev)
      if (!next.namespaces[ns]) {
        ;(next.namespaces as unknown as Record<string, Record<string, unknown>>)[ns] = {}
      }
      ;(next.namespaces[ns] as Record<string, unknown>)[field] = value
      return next
    })
  }

  const setTopLevel = (field: keyof BridgeConfig, value: number) => {
    setDraftConfig((prev) => {
      if (!prev) return prev
      const next = deepClone(prev)
      ;(next as Record<string, unknown>)[field] = value
      return next
    })
  }

  const setWebSocket = (field: string, value: number) => {
    setDraftConfig((prev) => {
      if (!prev) return prev
      const next = deepClone(prev)
      if (!next.websocket) next.websocket = {}
      ;(next.websocket as Record<string, unknown>)[field] = value
      return next
    })
  }

  // Restart handler
  const handleRestart = async () => {
    setRestarting(true)
    try {
      const result = await bridgeClient.restart()
      if (result.success) {
        onRestartRequiredChange(false)
      }
    } catch (err) {
      log.error('Bridge restart failed:', err)
    } finally {
      setRestarting(false)
    }
  }

  // Permission handlers
  const loadPermissions = async () => {
    const result = await bridgeClient.getPermissions()
    if (Array.isArray(result)) setPermissions(result)
  }

  const handleRevoke = async (domain: string, scope: 'blockchain' | 'p2p' | 'write') => {
    await bridgeClient.revokePermission(domain, scope)
    await loadPermissions()
  }

  const grouped = permissions.reduce(
    (acc, p) => {
      if (!acc[p.domain]) acc[p.domain] = []
      acc[p.domain].push(p)
      return acc
    },
    {} as Record<string, BridgePermission[]>
  )

  const getNamespaceLabel = (ns: NamespaceKey): string => t(`bridge.namespaces.labels.${ns}`)
  const getNamespaceDescription = (ns: NamespaceKey): string => t(`bridge.namespaces.descriptions.${ns}`)
  const getScopeLabel = (scope: string): string => t(`bridge.scopes.${scope}`, { defaultValue: scope })
  const getDecisionLabel = (decision: string): string => t(`bridge.decisions.${decision}`, { defaultValue: decision })

  if (isLoading) {
    return (
      <div>
        <SectionHeader title={t('bridge.title')} description={t('bridge.description')} />
        <div className="settings-group p-8 flex items-center justify-center">
          <span className="text-muted-foreground text-sm">{t('bridge.loading')}</span>
        </div>
      </div>
    )
  }

  return (
    <div>
      <SectionHeader title={t('bridge.title')} description={t('bridge.description')} />

      {/* Restart required banner */}
      {restartRequired && (
        <div className="mb-4 settings-group px-4 py-3 border border-warning/30 bg-warning/5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-warning shrink-0" />
              <span className="text-sm text-foreground">{t('bridge.restartRequired')}</span>
            </div>
            <button
              onClick={handleRestart}
              disabled={restarting}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm bg-warning/20 text-warning hover:bg-warning/30 transition-colors disabled:opacity-50"
            >
              <RotateCw className={cn('h-3.5 w-3.5', restarting && 'animate-spin')} />
              {restarting ? t('bridge.restarting') : t('bridge.restartNow')}
            </button>
          </div>
        </div>
      )}

      {/* Default Policy */}
      <div className="settings-group px-4">
        <SettingRow label={t('bridge.defaultPolicy')} description={t('bridge.defaultPolicyDesc')}>
          <Segmented
            value={draftPolicy}
            onChange={(v) => setDraftPolicy(v as 'ask' | 'deny')}
            ariaLabel={t('bridge.defaultPolicy')}
            options={[
              { value: 'ask', label: t('bridge.policyAsk') },
              { value: 'deny', label: t('bridge.policyDeny') },
            ]}
          />
        </SettingRow>
      </div>

      {/* Namespaces */}
      {draftConfig && (
        <div className="mt-4">
          <GroupHeader title={t('bridge.namespaces.title')} description={t('bridge.namespaces.description')} />
          <div className="settings-group px-4">
            {/* Required namespaces */}
            <div className="py-2">
              <p className="text-xs text-muted-foreground uppercase tracking-wider py-2">
                {t('bridge.namespaces.required')}
              </p>
              {REQUIRED_NAMESPACES.map((ns) => (
                <SettingRow key={ns} label={getNamespaceLabel(ns)} description={getNamespaceDescription(ns)}>
                  <Toggle checked={true} onChange={() => {}} ariaLabel={getNamespaceLabel(ns)} disabled />
                </SettingRow>
              ))}
            </div>

            <div className="border-t border-border" />

            {/* Optional namespaces */}
            <div className="py-2">
              <p className="text-xs text-muted-foreground uppercase tracking-wider py-2">
                {t('bridge.namespaces.optional')}
              </p>
              {OPTIONAL_NAMESPACES.map((ns) => (
                <SettingRow key={ns} label={getNamespaceLabel(ns)} description={getNamespaceDescription(ns)}>
                  <Toggle
                    checked={getNamespaceEnabled(draftConfig, ns)}
                    onChange={(v) => setNamespaceEnabled(ns, v)}
                    ariaLabel={getNamespaceLabel(ns)}
                  />
                </SettingRow>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Security */}
      {draftConfig && (
        <div className="mt-4">
          <GroupHeader title={t('bridge.security.title')} />
          <div className="settings-group px-4">
            <SettingRow
              label={t('bridge.security.ssrfProtection')}
              description={t('bridge.security.ssrfProtectionDesc')}
            >
              <Toggle
                checked={draftConfig.namespaces?.adnl?.ssrf_protection !== false}
                onChange={(v) => setSecurityField('adnl', 'ssrf_protection', v)}
                ariaLabel={t('bridge.security.ssrfProtection')}
              />
            </SettingRow>
            <SettingRow
              label={t('bridge.security.dhtWriteAccess')}
              description={t('bridge.security.dhtWriteAccessDesc')}
            >
              <Toggle
                checked={draftConfig.namespaces?.dht?.allow_write === true}
                onChange={(v) => setSecurityField('dht', 'allow_write', v)}
                ariaLabel={t('bridge.security.dhtWriteAccess')}
              />
            </SettingRow>
          </div>
        </div>
      )}

      {/* Advanced (collapsible) */}
      {draftConfig && (
        <div className="mt-4 settings-group">
          <button
            type="button"
            onClick={() => setAdvancedOpen(!advancedOpen)}
            className="flex items-center justify-between w-full px-4 py-3 text-left"
          >
            <p className="text-foreground font-medium">{t('bridge.advanced.title')}</p>
            <ChevronDown
              className={cn(
                'h-4 w-4 text-muted-foreground transition-transform duration-200',
                advancedOpen && 'rotate-180'
              )}
            />
          </button>
          {advancedOpen && (
            <div className="px-4 pb-2">
              <SettingRow label={t('bridge.advanced.maxClients')} description={t('bridge.advanced.maxClientsDesc')}>
                <NumberInput
                  value={draftConfig.max_clients ?? 100}
                  onChange={(v) => setTopLevel('max_clients', v)}
                  min={1}
                  max={1000}
                />
              </SettingRow>
              <SettingRow label={t('bridge.advanced.maxInflight')} description={t('bridge.advanced.maxInflightDesc')}>
                <NumberInput
                  value={draftConfig.websocket?.max_inflight ?? 100}
                  onChange={(v) => setWebSocket('max_inflight', v)}
                  min={1}
                  max={1000}
                />
              </SettingRow>
              <SettingRow
                label={t('bridge.advanced.maxMessageSize')}
                description={t('bridge.advanced.maxMessageSizeDesc')}
              >
                <NumberInput
                  value={Math.round((draftConfig.websocket?.max_message_size ?? 1048576) / 1024)}
                  onChange={(v) => setWebSocket('max_message_size', v * 1024)}
                  min={64}
                  max={10240}
                  suffix="KB"
                />
              </SettingRow>
            </div>
          )}
        </div>
      )}

      {/* Permissions */}
      <div className="mt-4">
        <GroupHeader title={t('bridge.sitePermissions.title')} description={t('bridge.sitePermissions.description')} />
        {Object.keys(grouped).length === 0 ? (
          <p className="text-muted-foreground text-sm">{t('bridge.sitePermissions.empty')}</p>
        ) : (
          <div className="space-y-4">
            {Object.entries(grouped).map(([domain, perms]) => (
              <div key={domain} className="settings-group p-4">
                <h4 className="text-heading font-medium mb-3">{domain}</h4>
                <div className="space-y-2">
                  {perms.map((p) => (
                    <div key={`${p.domain}:${p.scope}`} className="flex items-center justify-between py-1.5">
                      <span className="text-sm text-foreground">{getScopeLabel(p.scope)}</span>
                      <div className="flex items-center gap-3">
                        <span
                          className={cn(
                            'text-xs px-2 py-0.5 rounded-full',
                            p.decision === 'granted'
                              ? 'bg-success/20 text-success'
                              : p.decision === 'denied'
                                ? 'bg-destructive/20 text-destructive'
                                : 'bg-warning/20 text-warning'
                          )}
                        >
                          {getDecisionLabel(p.decision)}
                        </span>
                        <button
                          className="text-xs text-muted-foreground hover:text-destructive transition-colors"
                          onClick={() => handleRevoke(p.domain, p.scope)}
                        >
                          {t('bridge.revoke')}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
})
