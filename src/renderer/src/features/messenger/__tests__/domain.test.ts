import { describe, expect, it } from 'vitest'
import { isMessengerDomain, isMessengerReference, messengerIdentityKey, msgIdentityKey } from '../domain'

describe('Messenger domain references', () => {
  it.each(['alice.ton', ' Alice.T.ME ', 'team_member.t.me', 'chat.alice.t.me', 'chat.alice.ton'])(
    'accepts %s',
    (domain) => {
      expect(isMessengerDomain(domain)).toBe(true)
      expect(isMessengerReference(domain)).toBe(true)
    }
  )
  it.each([
    '',
    't.me',
    '.t.me',
    'alice.t.me.evil',
    'https://t.me/alice',
    '@alice',
    '-alice.t.me',
    'alice-.t.me',
    'alice..t.me',
    'team_member.ton',
    `${'a'.repeat(122)}.t.me`,
  ])('rejects %s', (domain) => expect(isMessengerDomain(domain)).toBe(false))
  it('preserves raw room keys', () => {
    const key = 'Ab'.repeat(21) + '_'
    expect(isMessengerDomain(key)).toBe(false)
    expect(isMessengerReference(key)).toBe(true)
  })

  it('accepts only the canonical Messenger ID form', () => {
    const key = 'Jk-3ftcgSM4Wu-7o8lxRUOSrwhePvFpqW6dd9kdUZdk'
    expect(messengerIdentityKey(` ${key}\n`)).toBe(key)
    // 43 base64url chars, but the unused low bits are set: the core's ParseRoomKeyText rejects it.
    expect(messengerIdentityKey(key.slice(0, 42) + 'l')).toBeNull()
    expect(messengerIdentityKey(key.slice(0, 42))).toBeNull()
    expect(messengerIdentityKey(`${key}=`)).toBeNull()
    expect(messengerIdentityKey(key.replace('-', '+'))).toBeNull()
  })

  it('reads the identity key only from the msg_id text record', () => {
    const key = 'Jk-3ftcgSM4Wu-7o8lxRUOSrwhePvFpqW6dd9kdUZdk'
    const msgId = 'f996fb7d6518dd53bb455cbb9d997b34ad5ffc8847494deaa691653cc9915431'
    const msgRoom = '4af39bd778675d5c6178161e77c17e81f512eac4cfb6f687917786d934f80b8b'
    expect(msgIdentityKey({ text_records: { [msgId]: key } })).toBe(key)
    expect(msgIdentityKey({ text_records: { [msgRoom]: key } })).toBeNull()
    expect(msgIdentityKey({})).toBeNull()
    expect(msgIdentityKey({ text_records: { [msgId]: `${key} ` } })).toBeNull()
  })
})
