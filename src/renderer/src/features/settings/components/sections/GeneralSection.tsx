/**
 * Section paramètres généraux
 */

import { memo, useId, useState } from 'react'
import { Bookmark, Home, Search, Link } from 'lucide-react'
import { SectionHeader } from '../shared/SectionHeader'
import { SettingRow } from '../shared/SettingRow'
import { Toggle } from '../shared/Toggle'
import { Segmented } from '@/components/ui/ios/Segmented'
import { SelectInput } from '../shared/SelectInput'
import { TextInput } from '../shared/TextInput'
import { OpenPageButton } from '../shared/OpenPageButton'
import { useAddBrowserTab } from '@/features/browser/navigation'
import { useBookmarksCount } from '@/features/bookmarks/public'
import { normalizeHomepage } from '@/lib/url-utils'
import type { SectionProps } from '../types'
import { useTranslation } from 'react-i18next'

const TONNET_SEARCH_URL = 'http://search.tonnet.ton/'

export const GeneralSection = memo(function GeneralSection({ draft, setDraft }: SectionProps) {
  const { t } = useTranslation('settings')
  const addTab = useAddBrowserTab()
  const bookmarksCount = useBookmarksCount()
  const homepageHelpId = useId()
  const [focusHomepage, setFocusHomepage] = useState(false)
  const customHomepage = draft.homepage !== 'ton://start' && draft.homepage !== TONNET_SEARCH_URL
  const homepageInvalid = customHomepage && normalizeHomepage(draft.homepage) === null

  return (
    <div>
      <SectionHeader title={t('general.title')} description={t('general.description')} />

      {/* Anonymous Mode */}
      <div className="settings-group px-4">
        <SettingRow label={t('general.anonymousMode')} description={t('general.anonymousModeDesc')}>
          <Toggle
            checked={draft.anonymousMode}
            onChange={(v) => setDraft('anonymousMode', v)}
            ariaLabel={t('general.enableAnonymousMode')}
          />
        </SettingRow>
        {draft.anonymousMode && (
          <SettingRow label={t('general.tunnelMode')} description={t('general.tunnelModeDesc')}>
            <Segmented
              value={draft.tunnelMode}
              onChange={(v) => setDraft('tunnelMode', v)}
              ariaLabel={t('general.tunnelMode')}
              options={[
                { value: 'standard', label: t('general.tunnelStandard') },
                { value: 'maximum', label: t('general.tunnelMaximum') },
              ]}
            />
          </SettingRow>
        )}
      </div>

      {/* Settings */}
      <div className="mt-4 settings-group px-4">
        <SettingRow label={t('appearance.language.label')} description={t('appearance.language.description')}>
          <SelectInput
            value={draft.language}
            onChange={(v) => setDraft('language', v)}
            options={[
              { value: 'en', label: t('appearance.language.english') },
              { value: 'ru', label: t('appearance.language.russian') },
              { value: 'zh', label: t('appearance.language.chinese') },
              { value: 'es', label: t('appearance.language.spanish') },
              { value: 'id', label: t('appearance.language.indonesian') },
              { value: 'th', label: t('appearance.language.thai') },
              { value: 'de', label: t('appearance.language.german') },
              { value: 'fr', label: t('appearance.language.french') },
              { value: 'pt', label: t('appearance.language.portuguese') },
              { value: 'ko', label: t('appearance.language.korean') },
            ]}
          />
        </SettingRow>
        <SettingRow label={t('general.homepage')} description={t('general.homepageDesc')}>
          <Segmented
            value={customHomepage ? 'custom' : draft.homepage}
            onChange={(value) => {
              if (value === 'custom' && customHomepage) return
              setFocusHomepage(value === 'custom')
              setDraft('homepage', value === 'custom' ? '' : value)
            }}
            ariaLabel={t('general.homepage')}
            options={[
              { value: 'ton://start', label: t('general.startPage'), icon: <Home className="h-3.5 w-3.5" /> },
              { value: TONNET_SEARCH_URL, label: t('general.tonnetSearch'), icon: <Search className="h-3.5 w-3.5" /> },
              { value: 'custom', label: t('general.customHomepage'), icon: <Link className="h-3.5 w-3.5" /> },
            ]}
          />
        </SettingRow>
        {customHomepage && (
          <SettingRow label={t('general.homepageAddress')}>
            <div className="w-64">
              <TextInput
                value={draft.homepage}
                onChange={(value) => setDraft('homepage', value)}
                placeholder="example.ton"
                ariaLabel={t('general.homepageAddress')}
                aria-describedby={homepageInvalid ? homepageHelpId : undefined}
                aria-invalid={homepageInvalid}
                autoCapitalize="none"
                autoFocus={focusHomepage}
                inputMode="url"
                spellCheck={false}
              />
              {homepageInvalid && (
                <p id={homepageHelpId} className="mt-1 text-xs text-destructive">
                  {t('general.homepageAddressInvalid')}
                </p>
              )}
            </div>
          </SettingRow>
        )}
        <SettingRow
          label={t('bookmarks.savedBookmarks')}
          description={t('bookmarks.savedBookmarksCount', { count: bookmarksCount })}
        >
          <OpenPageButton
            icon={<Bookmark className="h-4 w-4" />}
            label={t('history.open')}
            onClick={() => addTab('ton://bookmarks')}
          />
        </SettingRow>
      </div>
    </div>
  )
})
