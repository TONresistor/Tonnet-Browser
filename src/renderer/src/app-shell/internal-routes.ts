import i18n from '@/i18n'
import bookmarkIcon from '@/assets/bookmark.svg'
import cocoonIcon from '@/assets/cocoon.png'
import dnsIcon from '@/assets/dns.svg'
import historyIcon from '@/assets/history.svg'
import messengerIcon from '@/assets/messenger.svg'
import settingsIcon from '@/assets/settings.svg'
import storageIcon from '@/assets/storage.svg'
import walletIcon from '@/assets/wallet.svg'
import themeIcon from '@/assets/appearance.svg'

interface RouteMetadata {
  title: () => string
  favicon?: string
}

const routes = {
  start: { title: () => i18n.t('tabs.newTab', { ns: 'browser' }) },
  wallet: {
    title: () => i18n.t('page.title', { ns: 'wallet' }),
    favicon: walletIcon,
  },
  storage: {
    title: () => i18n.t('storage.title', { ns: 'settings' }),
    favicon: storageIcon,
  },
  settings: {
    title: () => i18n.t('title', { ns: 'settings' }),
    favicon: settingsIcon,
  },
  theme: {
    title: () => i18n.t('appearance.theme.label', { ns: 'settings' }),
    favicon: themeIcon,
  },
  cocoon: {
    title: () => i18n.t('tooltips.cocoon', { ns: 'common' }),
    favicon: cocoonIcon,
  },
  chat: { title: () => 'Messenger', favicon: messengerIcon },
  bookmarks: {
    title: () => i18n.t('bookmarks.title', { ns: 'settings' }),
    favicon: bookmarkIcon,
  },
  history: {
    title: () => i18n.t('history.title', { ns: 'pages' }),
    favicon: historyIcon,
  },
  dns: { title: () => i18n.t('title', { ns: 'dns' }), favicon: dnsIcon },
  loading: { title: () => i18n.t('appName', { ns: 'common' }) },
} satisfies Record<string, RouteMetadata>

type StaticRoute = keyof typeof routes
export type InternalRoute =
  | { [K in StaticRoute]: { kind: K; view: K } }[StaticRoute]
  | { kind: 'storage-browse'; view: 'storage-browse'; bagId: string }
  | { kind: 'storage-view'; view: 'storage-view'; bagId: string; filePath: string }
  | { kind: 'storage-file'; view: 'loading' }
  | { kind: 'fallback'; view: 'start' }
export type InternalRouteView = InternalRoute['view']

function isStaticRoute(path: string): path is StaticRoute {
  return Object.hasOwn(routes, path)
}

export function isInternalUrl(url: string): boolean {
  return url.startsWith('ton://')
}

export function resolveInternalRoute(url: string): InternalRoute | null {
  if (!isInternalUrl(url)) return null

  const path = url.slice('ton://'.length)
  if (isStaticRoute(path)) return { kind: path, view: path } as InternalRoute

  if (path.startsWith('storage/browse/')) {
    return { kind: 'storage-browse', view: 'storage-browse', bagId: path.slice('storage/browse/'.length) }
  }

  if (path.startsWith('storage/view/')) {
    const rest = path.slice('storage/view/'.length)
    const separator = rest.indexOf('/')
    if (separator > 0) {
      let filePath = rest.slice(separator + 1)
      try {
        filePath = decodeURIComponent(filePath)
      } catch {
        // Preserve the raw path when a URL contains malformed percent encoding.
      }
      return { kind: 'storage-view', view: 'storage-view', bagId: rest.slice(0, separator), filePath }
    }
  }

  if (path.startsWith('storage/file/')) return { kind: 'storage-file', view: 'loading' }
  return { kind: 'fallback', view: 'start' }
}

export function routeMetadata(route: InternalRoute): RouteMetadata {
  switch (route.kind) {
    case 'storage-browse':
    case 'storage-view':
    case 'storage-file':
      return routes.storage
    case 'fallback':
      return { title: () => i18n.t('appName', { ns: 'common' }) }
    default:
      return routes[route.kind]
  }
}

export function getInternalPageTitle(url: string): string | null {
  const route = resolveInternalRoute(url)
  return route ? routeMetadata(route).title() : null
}

export function getInternalPageFavicon(url: string): string | null {
  const route = resolveInternalRoute(url)
  return route ? (routeMetadata(route).favicon ?? null) : null
}
