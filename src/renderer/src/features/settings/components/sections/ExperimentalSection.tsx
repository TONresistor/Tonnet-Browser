import { memo, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { SectionHeader } from '../shared/SectionHeader'
import { SettingRow } from '../shared/SettingRow'
import { Toggle } from '../shared/Toggle'
import type { SectionProps } from '../types'
import { Http402ExperimentalPanel, type Http402SectionHandle } from './Http402ExperimentalPanel'

interface ExperimentalSectionProps extends SectionProps {
  onHttp402DirtyChange: (dirty: boolean) => void
  http402SectionRef: RefObject<Http402SectionHandle | null>
}

export const ExperimentalSection = memo(function ExperimentalSection({
  draft,
  setDraft,
  onHttp402DirtyChange,
  http402SectionRef,
}: ExperimentalSectionProps) {
  const { t } = useTranslation('settings')

  return (
    <div>
      <SectionHeader title={t('advanced.experimental.title')} />
      <div className="settings-group px-4">
        <SettingRow label={t('advanced.experimental.messenger')} description={t('advanced.experimental.messengerDesc')}>
          <Toggle
            checked={draft.messengerAutostart}
            onChange={(v) => setDraft('messengerAutostart', v)}
            ariaLabel={t('advanced.experimental.messenger')}
          />
        </SettingRow>
        <SettingRow
          label={t('advanced.experimental.unicodeDomains')}
          description={t('advanced.experimental.unicodeDomainsDesc')}
        >
          <Toggle
            checked={draft.displayUnicodeDomains}
            onChange={(v) => setDraft('displayUnicodeDomains', v)}
            ariaLabel={t('advanced.experimental.unicodeDomains')}
          />
        </SettingRow>
        <SettingRow
          label={t('advanced.experimental.tonConnect')}
          description={t('advanced.experimental.tonConnectDesc')}
        >
          <Toggle
            checked={draft.tonConnectEnabled}
            onChange={(v) => setDraft('tonConnectEnabled', v)}
            ariaLabel={t('advanced.experimental.tonConnect')}
          />
        </SettingRow>
        <Http402ExperimentalPanel onDirtyChange={onHttp402DirtyChange} sectionRef={http402SectionRef} />
      </div>
    </div>
  )
})
