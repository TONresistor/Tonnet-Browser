/**
 * Page Settings principale
 * Container qui orchestre toutes les sections
 */

import { errorMessage } from '@shared/errors'
import type { HistoryStats } from '@shared/types'
import { useState, useEffect, useRef, useCallback } from 'react'
import { ChevronRight } from 'lucide-react'
import { createLogger } from '@/logger'
import { UI_NOTIFICATION_TIMEOUT_MS, UI_ERROR_TIMEOUT_MS } from '@shared/constants'
import { usePreferencesStore } from '@/features/settings/preferences-store'
import { useUIStore } from '@/features/settings/ui-store'
import { storageClient } from '@/features/storage/client'
import { historyClient } from '@/features/history/client'
import { settingsClient } from '@/features/settings/client'
import { useTranslation } from 'react-i18next'
import { useConfirmAction } from '@/hooks/useConfirmAction'
import { normalizeHomepage } from '@/lib/url-utils'

import { SettingsLayout } from '@/features/settings/components/SettingsLayout'
import { SettingsSidebar } from '@/features/settings/components/SettingsSidebar'
import { SettingsActions } from '@/features/settings/components/SettingsActions'
import { LoadingState } from '@/features/settings/components/shared/LoadingState'
import { SectionHeader } from '@/features/settings/components/shared/SectionHeader'
import { searchSettings, type SettingsSearchResult } from './constants'
import type { SettingsSection } from './types'

// Import sections
import { GeneralSection } from '@/features/settings/components/sections/GeneralSection'
import { NetworkSection } from '@/features/settings/components/sections/NetworkSection'
import { StorageSection } from '@/features/settings/components/sections/StorageSection'
import { AppearanceSection } from '@/features/settings/components/sections/AppearanceSection'
import { PrivacySection } from '@/features/settings/components/sections/PrivacySection'
import { NameServicesSection } from '@/features/settings/components/sections/NameServicesSection'
import { AdvancedSection } from '@/features/settings/components/sections/AdvancedSection'
import { ExperimentalSection } from '@/features/settings/components/sections/ExperimentalSection'
import { AboutSection } from '@/features/settings/components/sections/AboutSection'
import { WalletSection } from '@/features/settings/components/sections/WalletSection'
import { BridgeSection } from '@/features/settings/components/sections/BridgeSection'
import { CocoonSection } from '@/features/cocoon/components/CocoonSection'
import type { WalletSectionHandle } from '@/features/settings/components/sections/WalletSection'
import type { BridgeSectionHandle } from '@/features/settings/components/sections/BridgeSection'
import type { Http402SectionHandle } from '@/features/settings/components/sections/Http402ExperimentalPanel'

const log = createLogger('settings')

function useSettingsSearch(isLoaded: boolean) {
  const { t } = useTranslation('settings')
  const activeSection = useUIStore((s) => s.settingsActiveSection)
  const setActiveSection = useUIStore((s) => s.setSettingsActiveSection)
  const [search, setSearch] = useState('')
  const [searchTarget, setSearchTarget] = useState<SettingsSearchResult | null>(null)
  const contentRef = useRef<HTMLDivElement | null>(null)
  const searchResultsRef = useRef<HTMLDivElement | null>(null)
  const isSearching = search.trim().length > 0
  const results = isSearching ? searchSettings(search, t) : []

  useEffect(() => {
    if (isSearching && isLoaded) searchResultsRef.current?.scrollIntoView({ block: 'start' })
  }, [isSearching, isLoaded])

  useEffect(() => {
    const content = contentRef.current
    if (!isLoaded || !searchTarget || searchTarget.section !== activeSection || !content) return

    const revealRow = () => {
      const row = Array.from(content.querySelectorAll<HTMLElement>('[data-setting-label]')).find(
        (candidate) => candidate.dataset.settingLabel === searchTarget.rowLabel
      )
      if (!row) return false
      row.focus({ preventScroll: true })
      row.scrollIntoView({ block: 'center' })
      const card = row.closest<HTMLElement>('.settings-group')
      if (card && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        const rowBounds = row.getBoundingClientRect()
        const cardTop = card.getBoundingClientRect().top + card.clientTop
        const top = Math.max(0, rowBounds.top - cardTop)
        const bottom = Math.max(0, cardTop + card.clientHeight - rowBounds.bottom)
        const clipPath = `inset(${top}px 0 ${bottom}px 0)`
        card.animate(
          { clipPath: [clipPath, clipPath, clipPath], opacity: [0, 1, 0], offset: [0, 0.18, 1] },
          { duration: 900, easing: 'ease-out', pseudoElement: '::before' }
        )
      }
      return true
    }

    if (searchTarget.rowLabel && revealRow()) return
    content.focus({ preventScroll: true })
    content.scrollIntoView({ block: 'start' })
    if (!searchTarget.rowLabel) return

    // Some settings rows render only after their section has loaded.
    const observer = new MutationObserver(() => {
      if (revealRow()) observer.disconnect()
    })
    observer.observe(content, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [activeSection, isLoaded, searchTarget])

  const handleSearchChange = (value: string) => {
    setSearchTarget(null)
    setSearch(value)
  }

  const handleSectionChange = (section: SettingsSection) => {
    handleSearchChange('')
    setActiveSection(section)
  }

  const openSearchResult = (result: SettingsSearchResult) => {
    setSearch('')
    setSearchTarget(result)
    setActiveSection(result.section)
  }

  return {
    activeSection,
    search,
    results,
    contentRef,
    searchResultsRef,
    isSearching,
    handleSearchChange,
    handleSectionChange,
    openSearchResult,
  }
}

export function SettingsPage() {
  const { t } = useTranslation('settings')

  // State
  const [clearing, setClearing] = useState(false)
  const [cleared, setCleared] = useState(false)
  const [changingHistoryMode, setChangingHistoryMode] = useState(false)
  const resetConfirm = useConfirmAction()
  const [historyError, setHistoryError] = useState<string | null>(null)
  const [persistenceError, setPersistenceError] = useState<HistoryStats['persistenceError']>()
  const [walletDirty, setWalletDirty] = useState(false)
  const [bridgeDirty, setBridgeDirty] = useState(false)
  const [bridgeRestartRequired, setBridgeRestartRequired] = useState(false)
  const [http402Dirty, setHttp402Dirty] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  // Refs
  const clearTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const historyErrorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const walletSectionRef = useRef<WalletSectionHandle | null>(null)
  const bridgeSectionRef = useRef<BridgeSectionHandle | null>(null)
  const http402SectionRef = useRef<Http402SectionHandle | null>(null)

  // Stores
  const {
    draft,
    saved,
    isLoaded,
    hasChanges: prefsHasChanges,
    isSaving,
    loadFromMain,
    setDraft,
    save,
    discard,
    resetToDefaults,
  } = usePreferencesStore()
  const {
    activeSection,
    search,
    results,
    contentRef,
    searchResultsRef,
    isSearching,
    handleSearchChange,
    handleSectionChange,
    openSearchResult,
  } = useSettingsSearch(isLoaded)
  const hasChanges = prefsHasChanges || walletDirty || bridgeDirty || http402Dirty
  useEffect(() => {
    if (activeSection !== 'privacy') return
    let current = true
    void historyClient
      .getStats()
      .then((stats) => {
        if (current) setPersistenceError(stats.persistenceError)
      })
      .catch((error) => log.error('Failed to read history persistence status:', error))
    return () => {
      current = false
    }
  }, [activeSection, draft.historyMode, changingHistoryMode])

  useEffect(() => {
    if (usePreferencesStore.getState().isLoaded) return
    void loadFromMain()
  }, [loadFromMain])

  // Cleanup timeouts on unmount
  useEffect(() => {
    return () => {
      if (clearTimeoutRef.current) clearTimeout(clearTimeoutRef.current)
      if (historyErrorTimerRef.current) clearTimeout(historyErrorTimerRef.current)
    }
  }, [])

  // Handlers
  const handleSelectFolder = async () => {
    try {
      const result = await storageClient.selectDownloadFolder()
      if (result.success && result.path) {
        setDraft('downloadPath', result.path)
      }
    } catch (error) {
      log.error('Failed to select folder:', error)
    }
  }

  const handleClearData = async () => {
    setClearing(true)
    setCleared(false)
    setHistoryError(null)
    if (historyErrorTimerRef.current) clearTimeout(historyErrorTimerRef.current)
    try {
      await settingsClient.clearBrowsingData()
      setCleared(true)
      clearTimeoutRef.current = setTimeout(() => setCleared(false), UI_NOTIFICATION_TIMEOUT_MS)
    } catch {
      setHistoryError(t('privacy.clearFailed'))
    } finally {
      setClearing(false)
    }
  }

  const handleResetAll = () => {
    if (resetConfirm.trigger()) {
      setSaveError(null)
      void resetToDefaults().catch((error) => log.error('Failed to reset settings:', error))
    }
  }

  const handleSave = async () => {
    if (isSaving || submitting) return
    setSaveError(null)
    if (draft.homepage !== saved.homepage && normalizeHomepage(draft.homepage) === null) {
      handleSectionChange('general')
      return
    }
    const wallet = walletSectionRef.current
    const bridge = bridgeSectionRef.current
    if (wallet?.hasChanges && wallet.invalidEndpoint) {
      handleSectionChange('wallet')
      return
    }
    if (bridge?.invalidConfig) {
      handleSectionChange('bridge')
      setSaveError(t('errors.invalidBridgeConfig'))
      return
    }
    setSubmitting(true)
    let stage: 'settings' | 'bridge' | 'experimental' = 'settings'
    try {
      await save({
        ...(wallet?.hasChanges && { wallet: wallet.settings }),
        ...(bridge?.policy && { bridge: { defaultPolicy: bridge.policy } }),
      })
      if (bridge?.saveConfig) {
        stage = 'bridge'
        await bridge.saveConfig()
      }
      if (http402SectionRef.current?.hasChanges) {
        stage = 'experimental'
        await http402SectionRef.current.save()
      }
    } catch (error) {
      if (stage !== 'settings') handleSectionChange(stage)
      setSaveError(t(stage === 'bridge' ? 'errors.bridgeSaveFailed' : 'errors.saveFailed'))
      log.error('Failed to save settings:', error)
    } finally {
      setSubmitting(false)
    }
  }

  const handleDiscard = () => {
    setSaveError(null)
    discard()
    walletSectionRef.current?.discard()
    bridgeSectionRef.current?.discard()
    http402SectionRef.current?.discard()
  }

  const handleHistoryModeChange = useCallback(
    async (newMode: 'memory' | 'persistent') => {
      setChangingHistoryMode(true)
      try {
        const result = await historyClient.changeMode(newMode)
        if (result.success) {
          setDraft('historyMode', newMode as 'memory' | 'persistent')
        } else {
          setHistoryError(t('errors.historyModeChangeFailed', { error: 'Operation declined' }))
          if (historyErrorTimerRef.current) clearTimeout(historyErrorTimerRef.current)
          historyErrorTimerRef.current = setTimeout(() => setHistoryError(null), UI_ERROR_TIMEOUT_MS)
        }
      } catch (error) {
        setHistoryError(t('errors.historyModeChangeError', { error: errorMessage(error) }))
        if (historyErrorTimerRef.current) clearTimeout(historyErrorTimerRef.current)
        historyErrorTimerRef.current = setTimeout(() => setHistoryError(null), UI_ERROR_TIMEOUT_MS)
      } finally {
        setChangingHistoryMode(false)
      }
    },
    [setDraft, t]
  )

  // Render content based on active section
  const renderContent = () => {
    switch (activeSection) {
      case 'general':
        return <GeneralSection draft={draft} setDraft={setDraft} />

      case 'network':
        return <NetworkSection draft={draft} setDraft={setDraft} />

      case 'nameServices':
        return <NameServicesSection draft={draft} setDraft={setDraft} />

      case 'storage':
        return (
          <StorageSection draft={draft} setDraft={setDraft} isLoaded={isLoaded} onSelectFolder={handleSelectFolder} />
        )

      case 'appearance':
        return <AppearanceSection draft={draft} setDraft={setDraft} />

      case 'privacy':
        return (
          <div>
            <PrivacySection
              draft={draft}
              setDraft={setDraft}
              clearing={clearing}
              cleared={cleared}
              onClearData={handleClearData}
              changingHistoryMode={changingHistoryMode}
              onHistoryModeChange={handleHistoryModeChange}
            />
            {(historyError || persistenceError) && (
              <p className="mt-2 text-sm text-destructive px-1">
                {historyError || t('history.persistenceUnavailable')}
              </p>
            )}
          </div>
        )

      case 'advanced':
        return (
          <AdvancedSection
            draft={draft}
            setDraft={setDraft}
            onResetAll={handleResetAll}
            pendingReset={resetConfirm.isArmed()}
          />
        )

      case 'experimental':
        return (
          <ExperimentalSection
            draft={draft}
            setDraft={setDraft}
            onHttp402DirtyChange={setHttp402Dirty}
            http402SectionRef={http402SectionRef}
          />
        )

      case 'cocoon':
        return <CocoonSection draft={draft} setDraft={setDraft} />

      case 'about':
        return <AboutSection />

      default:
        return null
    }
  }

  const renderSearchResults = () => (
    <div ref={searchResultsRef}>
      <SectionHeader title={t('search.results')} />
      {results.length === 0 ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t('search.noResults')}
        </p>
      ) : (
        <ul className="settings-group divide-y divide-border-subtle overflow-hidden">
          {results.map((result) => (
            <li key={result.key}>
              <button
                type="button"
                onClick={() => openSearchResult(result)}
                className="flex min-h-11 w-full items-center gap-3 px-4 py-2 text-left hover:bg-surface-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-medium text-card-foreground">
                    {result.rowLabel ?? result.sectionLabel}
                  </span>
                  {result.rowLabel && (
                    <span className="block text-xs text-muted-foreground">{result.sectionLabel}</span>
                  )}
                </span>
                <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )

  return (
    <SettingsLayout
      sidebar={
        <SettingsSidebar
          activeSection={activeSection}
          onSectionChange={handleSectionChange}
          search={search}
          onSearchChange={handleSearchChange}
          onSearchSubmit={() => {
            if (isLoaded && results[0]) openSearchResult(results[0])
          }}
        />
      }
      content={
        <>
          <div ref={contentRef} hidden={isSearching && isLoaded} tabIndex={-1} className="outline-none">
            {isLoaded ? renderContent() : <LoadingState />}
            {/* Keep pending drafts available to Save/Discard without rendering inactive controls. */}
            {isLoaded && (activeSection === 'wallet' || walletDirty) && (
              <WalletSection
                visible={activeSection === 'wallet'}
                onDirtyChange={setWalletDirty}
                sectionRef={walletSectionRef}
              />
            )}
            {isLoaded && (activeSection === 'bridge' || bridgeDirty) && (
              <BridgeSection
                visible={activeSection === 'bridge'}
                onDirtyChange={setBridgeDirty}
                sectionRef={bridgeSectionRef}
                restartRequired={bridgeRestartRequired}
                onRestartRequiredChange={setBridgeRestartRequired}
              />
            )}
          </div>
          {isLoaded && isSearching && renderSearchResults()}
        </>
      }
      actions={
        <>
          {saveError && hasChanges && (
            <p role="alert" className="px-6 py-2 text-sm text-destructive">
              {saveError}
            </p>
          )}
          <SettingsActions
            hasChanges={hasChanges}
            isSaving={isSaving || submitting}
            onSave={handleSave}
            onDiscard={handleDiscard}
          />
        </>
      }
    />
  )
}
