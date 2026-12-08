/**
 * Sidebar de navigation pour les paramètres — carte flottante style iOS / Telegram.
 *
 * Chaque section est une ligne avec une tuile d'icône colorée arrondie (29px, rounded-7),
 * un label et un chevron. Les sections sont regroupées en blocs inset (cartes arrondies),
 * séparées par des hairlines inset (qui démarrent après l'icône). La ligne active est
 * surlignée (layout master-detail).
 */

import { useRef } from 'react'
import { ChevronRight, Search } from 'lucide-react'
import { AppIcon } from '@/components/ui/AppIcon'
import { cn } from '@/lib/utils'
import { getSettingsSectionLabel, SECTIONS } from './constants'
import type { SectionInfo, SettingsSection } from './types'
import { useTranslation } from 'react-i18next'

interface SettingsSidebarProps {
  activeSection: SettingsSection
  onSectionChange: (section: SettingsSection) => void
  search: string
  onSearchChange: (search: string) => void
  onSearchSubmit: () => void
}

export function SettingsSidebar({
  activeSection,
  onSectionChange,
  search,
  onSearchChange,
  onSearchSubmit,
}: SettingsSidebarProps) {
  const { t } = useTranslation('settings')
  const navRef = useRef<HTMLDivElement>(null)

  // Bucket the sections into their ordered inset groups.
  const groups: SectionInfo[][] = []
  for (const section of SECTIONS) {
    ;(groups[section.group] ??= []).push(section)
  }
  const groupList = groups.filter((g) => g && g.length > 0)

  const handleKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const items = Array.from(navRef.current?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])
    const focused = document.activeElement as HTMLElement
    const index = items.indexOf(focused)
    if (index === -1) return
    const next = e.key === 'ArrowDown' ? items[index + 1] : items[index - 1]
    next?.focus()
  }

  return (
    <div className="m-3 flex w-[288px] shrink-0 flex-col overflow-hidden rounded-panel border border-border-subtle bg-elevation-1 shadow-panel">
      {/* Header */}
      <div className="shrink-0 px-4 pb-2 pt-3">
        <h2 className="flex items-center gap-2 text-[22px] font-bold tracking-tight text-heading">
          <AppIcon name="settings" className="h-5 w-5 shrink-0" />
          {t('title')}
        </h2>
      </div>

      <div className="relative mx-3 mb-3 shrink-0">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <input
          type="search"
          value={search}
          onChange={(event) => onSearchChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            if (event.key === 'Enter') onSearchSubmit()
            if (event.key === 'Escape' && search) {
              event.preventDefault()
              onSearchChange('')
            }
          }}
          placeholder={t('search.placeholder')}
          aria-label={t('search.placeholder')}
          className="h-8 w-full rounded-field border border-border-subtle bg-elevation-2 pl-8 pr-2 text-sm text-foreground outline-hidden placeholder:text-muted-foreground focus:border-muted-foreground"
        />
      </div>

      {/* Grouped inset list */}
      <div
        ref={navRef}
        role="listbox"
        aria-label={t('title')}
        onKeyDown={handleKeyDown}
        className="settings-sidebar-scroll flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 pb-3"
      >
        {groupList.map((group, gi) => (
          <div
            key={gi}
            className={cn(
              'shrink-0 overflow-hidden rounded-group bg-elevation-2',
              group[0].id === 'about' && 'mt-auto'
            )}
          >
            {group.map((section, i) => {
              const Icon = section.icon
              const isActive = activeSection === section.id
              return (
                <button
                  key={section.id}
                  role="option"
                  aria-selected={isActive}
                  onClick={() => onSectionChange(section.id)}
                  className={cn(
                    'relative flex w-full items-center gap-3 pl-3 text-left transition-colors',
                    isActive
                      ? 'bg-[color-mix(in_srgb,var(--color-surface-hover),var(--color-surface-active))]'
                      : 'hover:bg-surface-hover'
                  )}
                >
                  {isActive && (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-y-0 left-0 w-[3px] bg-settings-selection-accent"
                    />
                  )}

                  {/* Colored rounded icon tile */}
                  <span
                    className={cn(
                      'grid h-[29px] w-[29px] shrink-0 place-items-center rounded-control',
                      section.tileClass
                    )}
                  >
                    <Icon className="h-[17px] w-[17px]" />
                  </span>

                  {/* Label + chevron, with an inset hairline above every row but the first */}
                  <span
                    className={cn(
                      'flex h-11 min-w-0 flex-1 items-center gap-2 pr-3',
                      i > 0 && 'border-t border-border-subtle'
                    )}
                  >
                    <span className="flex-1 truncate text-[15px] font-medium text-foreground">
                      {getSettingsSectionLabel(section, t)}
                    </span>
                    <ChevronRight className={cn('h-4 w-4 shrink-0', isActive ? 'text-icon/40' : 'text-icon/30')} />
                  </span>
                </button>
              )
            })}
          </div>
        ))}
      </div>
    </div>
  )
}
