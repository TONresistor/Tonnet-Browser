/**
 * Constantes pour les composants Settings
 */

import { AtSign, Globe, HardDrive, Wrench, Info, Cable, FlaskConical } from 'lucide-react'
import type { SectionInfo, SettingsSection } from './types'
import { AppIcon, type AppIconName } from '@/components/ui/AppIcon'

// SVG icon component using asset (no JSX in .ts, use createElement)
import { createElement } from 'react'
function ThemedIcon(name: AppIconName) {
  return function Icon({ className }: { className?: string }) {
    return createElement(AppIcon, { name, className })
  }
}
const WalletIcon = ThemedIcon('wallet')
const CocoonIcon = ThemedIcon('cocoon')
const PrivacyIcon = ThemedIcon('privacy')
const NetworkIcon = ThemedIcon('network')
const AppearanceIcon = ThemedIcon('appearance')

/**
 * Liste des sections disponibles avec leurs métadonnées
 */
export const SECTIONS: SectionInfo[] = [
  // Group 0 — Preferences
  {
    id: 'general',
    label: 'General',
    icon: Globe,
    tileClass: 'bg-settings-blue text-identity-foreground',
    group: 0,
  },
  {
    id: 'appearance',
    label: 'Appearance',
    icon: AppearanceIcon,
    tileClass: 'bg-settings-purple text-identity-foreground',
    group: 0,
  },
  {
    id: 'privacy',
    label: 'Privacy',
    icon: PrivacyIcon,
    tileClass: 'bg-settings-green text-identity-foreground',
    group: 0,
  },
  {
    id: 'network',
    label: 'Network',
    icon: NetworkIcon,
    tileClass: 'bg-settings-cyan text-identity-foreground',
    group: 0,
  },
  {
    id: 'nameServices',
    label: 'Name Services',
    icon: AtSign,
    tileClass: 'bg-settings-indigo text-identity-foreground',
    group: 0,
  },
  {
    id: 'storage',
    label: 'Storage',
    icon: HardDrive,
    tileClass: 'bg-settings-teal text-identity-foreground',
    group: 0,
  },
  {
    id: 'wallet',
    label: 'Wallet',
    icon: WalletIcon,
    tileClass: 'bg-tonsite text-identity-foreground',
    group: 1,
  },
  {
    id: 'bridge',
    label: 'Bridge',
    icon: Cable,
    tileClass: 'bg-settings-orange text-identity-foreground',
    group: 1,
  },
  {
    id: 'cocoon',
    label: 'Cocoon AI',
    icon: CocoonIcon,
    tileClass: 'bg-settings-purple text-identity-foreground',
    group: 1,
  },
  {
    id: 'advanced',
    label: 'Advanced',
    icon: Wrench,
    tileClass: 'bg-settings-slate text-identity-foreground',
    group: 2,
  },
  {
    id: 'experimental',
    label: 'Experimental',
    icon: FlaskConical,
    tileClass: 'bg-settings-purple text-identity-foreground',
    group: 2,
  },
  // Group 3 — Info
  {
    id: 'about',
    label: 'About',
    icon: Info,
    tileClass: 'bg-settings-blue text-identity-foreground',
    group: 3,
  },
]

const SEARCHABLE_ROWS: Partial<Record<SettingsSection, string[]>> = {
  general: ['general.anonymousMode', 'appearance.language.label', 'general.homepage', 'bookmarks.savedBookmarks'],
  appearance: [
    'appearance.theme.label',
    'appearance.zoom.default',
    'appearance.ui.tabOrientation',
    'appearance.ui.showBookmarksBar',
    'appearance.ui.showStatusBar',
  ],
  privacy: [
    'privacy.clearData',
    'privacy.clearOnExit',
    'privacy.disableCache',
    'privacy.firstPartyIsolation',
    'privacy.cookieAutoDelete',
    'history.historyMode',
    'history.maxEntries',
    'history.viewHistory',
  ],
  network: ['network.autoConnect', 'network.proxyPort', 'network.storageApiPort', 'network.connectionTimeout'],
  nameServices: ['nameServices.resolveEth', 'nameServices.resolveSol'],
  storage: [
    'storage.seedingEnabled',
    'storage.downloadSpeedLimit',
    'storage.uploadSpeedLimit',
    'storage.downloadFolder',
    'storage.updateInterval',
  ],
  bridge: ['bridge.defaultPolicy', 'bridge.security.ssrfProtection', 'bridge.security.dhtWriteAccess'],
  cocoon: ['cocoon.enabled', 'cocoon.autostart'],
  advanced: ['advanced.proxyVerbosity', 'advanced.storageVerbosity', 'advanced.diagnosticLogging'],
  experimental: [
    'advanced.experimental.messenger',
    'advanced.experimental.unicodeDomains',
    'advanced.experimental.tonConnect',
    'advanced.experimental.http402',
  ],
}

type SettingsTranslator = (key: string, options?: { defaultValue: string }) => string

export interface SettingsSearchResult {
  key: string
  section: SettingsSection
  sectionLabel: string
  rowLabel?: string
}

export function getSettingsSectionLabel(section: SectionInfo, translate: SettingsTranslator): string {
  return translate(`sections.${section.id}`, { defaultValue: section.label })
}

function normalizeSearch(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .trim()
}

export function searchSettings(query: string, translate: SettingsTranslator): SettingsSearchResult[] {
  const search = normalizeSearch(query)
  if (!search) return []

  const terms = search.split(/\s+/)
  const matches = (label: string) => {
    const text = normalizeSearch(label)
    return terms.every((term) => text.includes(term))
  }

  return SECTIONS.flatMap((section) => {
    const sectionLabel = getSettingsSectionLabel(section, translate)
    const result = { section: section.id, sectionLabel }
    const sectionTitle = section.id === 'experimental' ? translate('advanced.experimental.title') : sectionLabel
    const rows: SettingsSearchResult[] =
      matches(sectionLabel) || matches(sectionTitle) ? [{ ...result, key: section.id }] : []

    for (const key of SEARCHABLE_ROWS[section.id] ?? []) {
      const rowLabel = translate(key)
      const alias = key === 'general.homepage' ? translate('general.customHomepage') : ''
      if (rowLabel !== key && matches(`${rowLabel} ${alias}`)) {
        rows.push({ ...result, key, rowLabel })
      }
    }
    return rows
  })
}
