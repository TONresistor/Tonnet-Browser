/**
 * Browser navigation buttons.
 * Back, forward, reload, home, and stop.
 */

import { useEffect } from 'react'
import { browserClient } from '@/features/browser/client'
import { createLogger } from '@/logger'
import { Button } from '@/components/ui/button'
import { toolbarCapsuleClassName } from '@/components/ui/toolbar-styles'
import { AppIcon } from '@/components/ui/AppIcon'
import { useBrowserStore } from '@/stores/browser'
import { useTabsStore } from '@/stores/tabs'
import { useTranslation } from 'react-i18next'

const log = createLogger('navigation')

export function NavigationButtons() {
  const { t } = useTranslation('browser')
  const canGoBack = useBrowserStore((s) => s.canGoBack)
  const canGoForward = useBrowserStore((s) => s.canGoForward)
  const isLoading = useBrowserStore((s) => s.isLoading)
  const activeTabId = useTabsStore((s) => s.activeTabId)
  const goHome = useTabsStore((s) => s.goHome)
  const goBack = useTabsStore((s) => s.goBack)
  const goForward = useTabsStore((s) => s.goForward)

  useEffect(() => {
    if (!activeTabId) return
    void browserClient
      .setMenuNavigation(activeTabId, canGoBack, canGoForward)
      .catch((error) => log.error('Failed to update page menu navigation', error))
  }, [activeTabId, canGoBack, canGoForward])

  const handleBack = () => {
    goBack()
  }

  const handleForward = () => {
    goForward()
  }

  const handleReload = () => {
    if (isLoading) {
      browserClient.stop()
    } else {
      browserClient.reload()
    }
  }

  return (
    <nav className={toolbarCapsuleClassName} aria-label={t('navigation.pageNavigation')}>
      <Button
        variant="toolbar"
        size="iconCompact"
        onClick={handleBack}
        disabled={!canGoBack}
        title={t('navigation.back')}
        aria-label={t('navigation.goBackAria')}
      >
        <AppIcon name="back" className="h-4 w-4" />
      </Button>

      <Button
        variant="toolbar"
        size="iconCompact"
        onClick={handleForward}
        disabled={!canGoForward}
        title={t('navigation.forward')}
        aria-label={t('navigation.goForwardAria')}
      >
        <AppIcon name="forward" className="h-4 w-4" />
      </Button>

      <Button
        variant="toolbar"
        size="iconCompact"
        onClick={handleReload}
        title={isLoading ? t('navigation.stop') : t('navigation.reload')}
        aria-label={isLoading ? t('navigation.stopLoadingAria') : t('navigation.reloadAria')}
      >
        <AppIcon name={isLoading ? 'stop' : 'reload'} className="h-4 w-4" />
      </Button>

      <Button
        variant="toolbar"
        size="iconCompact"
        onClick={goHome}
        title={t('navigation.home')}
        aria-label={t('navigation.goHomeAria')}
      >
        <AppIcon name="home" className="h-4 w-4" />
      </Button>
    </nav>
  )
}
