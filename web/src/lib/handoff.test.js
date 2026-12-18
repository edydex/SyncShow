import { describe, expect, test } from 'vitest'
import { decodeHandoff, encodeHandoff, handoffTargetAllowed, isDesktopTarget } from './handoff.js'

describe('libre.church shares its sign-in only with libre.show', () => {
  test('only libre.show’s own /handoff page may receive it', () => {
    expect(handoffTargetAllowed('https://libre.show/handoff')).toBe(true)
    expect(handoffTargetAllowed('https://evil.example/handoff')).toBe(false)
    expect(handoffTargetAllowed('https://libre.show.evil.example/handoff')).toBe(false)
    expect(handoffTargetAllowed('https://libre.show/somewhere-else')).toBe(false)
    expect(handoffTargetAllowed('https://libre.show/handoff?next=x')).toBe(false)
    expect(handoffTargetAllowed('http://libre.show/handoff')).toBe(false)
    expect(handoffTargetAllowed('not a link')).toBe(false)
  })
  test('the libre.show app on this computer may ask, on a port of its own', () => {
    expect(handoffTargetAllowed('http://127.0.0.1:53127/handoff')).toBe(true)
    expect(isDesktopTarget('http://127.0.0.1:53127/handoff')).toBe(true)
    expect(isDesktopTarget('https://libre.show/handoff')).toBe(false)
    for (const other of ['http://127.0.0.1:80/handoff', 'http://127.0.0.1/handoff', 'http://127.0.0.2:53127/handoff',
      'https://127.0.0.1:53127/handoff', 'http://127.0.0.1:53127/other', 'http://127.0.0.1:53127/handoff?x=1', 'http://user@127.0.0.1:53127/handoff',
      'http://127.0.0.1:99999/handoff']) expect(handoffTargetAllowed(other), other).toBe(false)
    // (libre.church in development, itself on localhost, still lets a local libre.show ask.)
    expect(isDesktopTarget('http://localhost:53127/handoff')).toBe(false)
  })
  test('the sign-in travels intact, names included', () => {
    const value = { state: 'a'.repeat(32), church: { origin: 'https://wotbc.heritage.faith' }, session: { token: 't'.repeat(43), member: { name: 'Олег' } } }
    const text = encodeHandoff(value)
    expect(text).toMatch(/^[A-Za-z0-9_-]+$/)
    expect(decodeHandoff(text)).toEqual(value)
  })
})
