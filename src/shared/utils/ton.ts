/**
 * Canonical .ton domain validation, shared between the main and renderer
 * processes so the rule lives in exactly one place.
 */

/** Label regex for a .ton domain (ASCII labels, each <=63 chars). */
export const TON_DOMAIN_REGEX = /^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+ton$/
export const TON_DNS_ROOT_REGEX = /^[a-z0-9][a-z0-9-]{2,124}[a-z0-9]\.ton$/

const SUBDOMAIN_NAME = /^[a-z0-9](?:[a-z0-9-]{0,124}[a-z0-9])?\.(?:[a-z0-9-]{1,126}\.ton|[a-z0-9_]{1,126}\.t\.me)$/

export function hasLocalDnsArtwork(kind: string | undefined, name: string | undefined): name is string {
  return (
    !!name && ((kind === 'ton' && TON_DNS_ROOT_REGEX.test(name)) || (kind === 'subdomain' && SUBDOMAIN_NAME.test(name)))
  )
}

/** True if the string is a valid .ton domain (ASCII-only, label regex, <=126 chars). */
export function isTonDomain(s: string): boolean {
  if (!s) return false
  const v = s.trim().toLowerCase()
  if (!v.endsWith('.ton')) return false
  if (v.length > 126) return false
  for (let i = 0; i < v.length; i++) if (v.charCodeAt(i) > 127) return false
  return TON_DOMAIN_REGEX.test(v)
}

export function isMessengerDomain(value: string): boolean {
  const domain = value.trim().toLowerCase()
  const telegram = domain.endsWith('.t.me')
  if (domain.length > 126 || (!domain.endsWith('.ton') && !telegram)) return false
  const labelPattern = telegram ? /^[a-z0-9_](?:[a-z0-9_-]*[a-z0-9_])?$/ : /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/
  return domain.split('.').every((label) => labelPattern.test(label))
}
