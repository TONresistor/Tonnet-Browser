/**
 * Start page - new tab homepage.
 * Quick access to search and popular sites.
 */

import { SearchField } from '@/components/ui/SearchField'
import { useState, FormEvent } from 'react'
import { browserClient } from '@/features/browser/client'
import Lottie from 'lottie-react'
import explorerAnimation from '@/assets/explorer.json'
import tonIcon from '@/assets/ton.png'
import { processNavigationInput } from '@/lib/url-utils'
import { useTranslation } from 'react-i18next'

export function StartPage() {
  const { t } = useTranslation('pages')
  const [searchInput, setSearchInput] = useState('')

  const handleSearch = (e: FormEvent) => {
    e.preventDefault()
    const input = searchInput.trim()
    if (!input) return

    // Process navigation input (handles TON domain auto-completion)
    const url = processNavigationInput(input)
    void browserClient.navigate(url)
  }

  return (
    <div className="relative flex flex-col items-center justify-center h-full w-full bg-background-secondary">
      <Lottie animationData={explorerAnimation} className="w-[280px] h-[280px] mb-8" loop autoplay />

      <p className="text-heading text-2xl font-bold mb-8">{t('start.subtitle')}</p>

      <form onSubmit={handleSearch} className="w-full max-w-[700px] px-5">
        <SearchField
          prominent
          leading={<img src={tonIcon} alt="" className="size-5 shrink-0" />}
          type="text"
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          placeholder={t('start.searchPlaceholder')}
          autoFocus
        >
          <button
            type="submit"
            className="size-11 shrink-0 flex items-center justify-center rounded-full text-2xl font-medium transition-all duration-200 hover:scale-105 bg-primary text-identity-foreground backdrop-blur-[10px] shadow-[var(--glass-shadow)]"
            aria-label={t('start.searchButton')}
          >
            →
          </button>
        </SearchField>
      </form>
    </div>
  )
}
