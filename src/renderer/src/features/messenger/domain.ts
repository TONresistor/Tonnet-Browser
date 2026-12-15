export function isMessengerDomain(value: string): boolean {
  const domain = value.trim().toLowerCase()
  const telegram = domain.endsWith('.t.me')
  if (domain.length > 126 || (!domain.endsWith('.ton') && !telegram)) return false
  const labelPattern = telegram ? /^[a-z0-9_](?:[a-z0-9_-]*[a-z0-9_])?$/ : /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/
  return domain.split('.').every((label) => labelPattern.test(label))
}

export function isMessengerReference(value: string): boolean {
  return /^[A-Za-z0-9_-]{43}$/.test(value.trim()) || isMessengerDomain(value)
}

/** A Messenger ID (Ed25519 identity key) in the only form the core accepts (ParseRoomKeyText), or null. */
export function messengerIdentityKey(value: string): string | null {
  const key = value.trim()
  // 32 bytes in unpadded base64url: the last character carries 2 unused bits, which must be zero.
  return /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(key) ? key : null
}

// sha256("msg_id"): the TON DNS text-record category the core resolves a name's Messenger ID from.
const MSG_ID_CATEGORY = 'f996fb7d6518dd53bb455cbb9d997b34ad5ffc8847494deaa691653cc9915431'

/** The Messenger ID published in a domain's msg_id record, or null. The record value has no prefix or padding. */
export function msgIdentityKey(record: { text_records?: Record<string, string> }): string | null {
  const key = record.text_records?.[MSG_ID_CATEGORY]
  return key !== undefined && messengerIdentityKey(key) === key ? key : null
}
