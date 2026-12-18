import { afterEach, describe, expect, it, vi } from 'vitest'
import { cacheKey, cached, clearCache, onPullRefresh, peek, pullRefresh, refresh, store, subscribe } from './cache.js'
import { chooseChurch, leaveChurch, signOut } from './church.js'

const church = { id: 'wotbc', name: 'Word of Truth', origin: 'https://wotbc.example', apiBaseUrl: 'https://wotbc.example/api', contentServerUrl: 'https://wotbc.example/heritage-content.json' }
afterEach(() => { clearCache(); localStorage.clear(); vi.useRealTimers(); vi.unstubAllGlobals() })

describe('saved copies', () => {
  it('are kept per church and per member, so public and member answers never mix', () => {
    chooseChurch(church)
    expect(cacheKey('community/calendar')).toBe('https://wotbc.example|public|community/calendar')
    localStorage.setItem('libre-church:session-v1', JSON.stringify({ origin: church.origin, token: 't', expiresAt: new Date(Date.now() + 60_000).toISOString(), member: { id: 7 } }))
    expect(cacheKey('community/calendar')).toBe('https://wotbc.example|7|community/calendar')
  })

  it('show the saved copy at once and refresh it in the background once it is old', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const load = vi.fn().mockResolvedValueOnce({ n: 1 }).mockResolvedValueOnce({ n: 2 })
    expect(await cached('k', load, { maxAge: 1000 })).toEqual({ n: 1 })
    expect(await cached('k', load, { maxAge: 1000 })).toEqual({ n: 1 })
    expect(load).toHaveBeenCalledTimes(1)
    vi.setSystemTime(Date.now() + 5000)
    const heard = vi.fn()
    subscribe('k', heard)
    expect(await cached('k', load, { maxAge: 1000 })).toEqual({ n: 1 })
    await vi.waitFor(() => expect(heard).toHaveBeenCalledWith({ n: 2 }))
    expect(peek('k').value).toEqual({ n: 2 })
  })

  it('ask the church once for many simultaneous requests and only announce real changes', async () => {
    let finish
    const load = vi.fn(() => new Promise(resolve => { finish = resolve }))
    const one = refresh('k', load); const two = refresh('k', load)
    await vi.waitFor(() => expect(load).toHaveBeenCalled())
    finish({ a: 1 })
    expect(await one).toEqual({ a: 1 }); expect(await two).toEqual({ a: 1 })
    expect(load).toHaveBeenCalledTimes(1)
    const heard = vi.fn()
    subscribe('k', heard)
    store('k', { a: 1 })
    expect(heard).not.toHaveBeenCalled()
    store('k', { a: 2 })
    expect(heard).toHaveBeenCalledTimes(1)
  })

  it('never keep a failed answer', async () => {
    await expect(cached('k', () => Promise.reject(new Error('offline')))).rejects.toThrow('offline')
    expect(peek('k')).toBeUndefined()
  })

  it('go when the member signs out or leaves the church (they can hold members-only events)', async () => {
    chooseChurch(church)
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })))
    store('member-thing', { secret: true })
    await signOut()
    expect(peek('member-thing')).toBeUndefined()
    store('member-thing', { secret: true })
    leaveChurch()
    expect(peek('member-thing')).toBeUndefined()
    expect(localStorage.getItem('libre-church:cache-v1')).toBeNull()
  })

  it('pulling down makes every saved copy old and asks each page to load again', async () => {
    store('a', 1); store('b', 2)
    const pages = [vi.fn(async () => {}), vi.fn(async () => {})]
    const stops = pages.map(page => onPullRefresh(page))
    await pullRefresh()
    for (const page of pages) expect(page).toHaveBeenCalledTimes(1)
    expect(peek('a').savedAt).toBe(0)
    stops[0]()
    await pullRefresh()
    expect(pages[0]).toHaveBeenCalledTimes(1)
    expect(pages[1]).toHaveBeenCalledTimes(2)
    stops[1]()
  })
})
