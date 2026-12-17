import { isMessengerDomain } from '@shared/utils/ton'

export { isMessengerDomain }

export function isMessengerReference(value: string): boolean {
  return /^[A-Za-z0-9_-]{43}$/.test(value.trim()) || isMessengerDomain(value)
}
