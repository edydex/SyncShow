// What the app has already loaded. Pages show the saved copy at once and refresh it quietly, so
// switching tabs or months does not wait on the network, and the app opens with the last copy even
// offline. Copies are kept per church and per signed-in member; signing out or leaving clears them.
import { useEffect, useReducer, useRef, useState } from 'react'
import { currentChurch, currentSession } from './church.js'

const STORE_KEY = 'libre-church:cache-v1'
const MAX_ENTRIES = 80
const MAX_CHARACTERS = 2_000_000

const memory = new Map() // key → { value, savedAt }
const pending = new Map() // key → promise of the fresh value
const listeners = new Map() // key → Set of callbacks
const refreshers = new Set() // what pulling down refreshes: one per page showing data
let restored = false
let saveTimer = null

function restore() {
  if (restored) return
  restored = true
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY) || 'null')
    if (saved?.version === 1 && Array.isArray(saved.entries)) {
      for (const [key, entry] of saved.entries) if (typeof key === 'string' && entry && Number.isFinite(entry.savedAt)) memory.set(key, entry)
    }
  } catch { /* nothing saved, or storage is off */ }
}

function save() {
  saveTimer = null
  try {
    const entries = [...memory.entries()].sort((a, b) => b[1].savedAt - a[1].savedAt).slice(0, MAX_ENTRIES)
    let text = JSON.stringify({ version: 1, entries })
    while (text.length > MAX_CHARACTERS && entries.length) { entries.pop(); text = JSON.stringify({ version: 1, entries }) }
    localStorage.setItem(STORE_KEY, text)
  } catch { /* storage full or off: the copy in memory still works */ }
}
const saveSoon = () => { if (!saveTimer) saveTimer = setTimeout(save, 250) }
// Leaving or reloading the page right after a change still keeps it.
if (typeof window !== 'undefined') window.addEventListener('pagehide', () => { if (saveTimer) { clearTimeout(saveTimer); save() } })

/** The church and member the copies belong to: "https://church.example|member-id" or "…|public". */
export function cacheScope() {
  const church = currentChurch()
  if (!church) return ''
  const session = currentSession()
  return `${church.origin}|${session ? String(session.member?.id ?? session.member?.email ?? 'member') : 'public'}`
}
export const cacheKey = path => `${cacheScope()}|${path}`

export function peek(key) { restore(); return memory.get(key) }

export function subscribe(key, callback) {
  if (!listeners.has(key)) listeners.set(key, new Set())
  listeners.get(key).add(callback)
  return () => { listeners.get(key)?.delete(callback); if (!listeners.get(key)?.size) listeners.delete(key) }
}

/** Keeps a new copy; tells the pages showing it only when it actually changed. */
export function store(key, value) {
  restore()
  const before = memory.get(key)
  memory.set(key, { value, savedAt: Date.now() })
  saveSoon()
  if (!before || JSON.stringify(before.value) !== JSON.stringify(value)) for (const callback of listeners.get(key) || []) callback(value)
  return value
}

/** Loads from the church now (one request at a time per key) and keeps the result. */
export function refresh(key, load) {
  if (pending.has(key)) return pending.get(key)
  const request = Promise.resolve().then(load).then(value => store(key, value)).finally(() => pending.delete(key))
  pending.set(key, request)
  return request
}

/** The saved copy if there is one (refreshed in the background once older than maxAge), else the church's answer. */
export function cached(key, load, { maxAge = 60_000 } = {}) {
  const entry = peek(key)
  if (!entry) return refresh(key, load)
  if (Date.now() - entry.savedAt > maxAge) refresh(key, load).catch(() => { /* keep showing the saved copy */ })
  return Promise.resolve(entry.value)
}

/** A page's own "load again", run when the person pulls down to refresh. */
export function onPullRefresh(callback) {
  refreshers.add(callback)
  return () => refreshers.delete(callback)
}

/** Pull to refresh: every saved copy counts as old, and every page showing data asks again. */
export async function pullRefresh() {
  restore()
  for (const entry of memory.values()) entry.savedAt = 0
  await Promise.allSettled([...refreshers].map(callback => Promise.resolve().then(callback)))
}

export function clearCache() {
  memory.clear(); pending.clear()
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null }
  try { localStorage.removeItem(STORE_KEY) } catch { /* storage off */ }
}

/** For a page: the saved copy straight away, a fresh one when it arrives. `path` null waits. */
export function useCached(path, load, { maxAge = 60_000 } = {}) {
  const key = path ? cacheKey(path) : null
  const [, changed] = useReducer(value => value + 1, 0)
  const [error, setError] = useState('')
  const loader = useRef(load)
  loader.current = load
  useEffect(() => {
    if (!key) return undefined
    setError('')
    const stop = subscribe(key, changed)
    const entry = peek(key)
    const load = () => refresh(key, () => loader.current()).then(() => setError(''), reason => { setError(reason.message || 'Could not load this. Please try again.') })
    if (!entry || Date.now() - entry.savedAt > maxAge) void load()
    const unpull = onPullRefresh(load)
    return () => { stop(); unpull() }
  }, [key, maxAge])
  const entry = key ? peek(key) : undefined
  return {
    data: entry?.value,
    savedAt: entry?.savedAt,
    error,
    keep: value => (key ? store(key, value) : value),
    reload: () => (key ? refresh(key, () => loader.current()).then(() => setError(''), reason => { setError(reason.message || 'Could not load this. Please try again.') }) : undefined),
  }
}

/** Calls back when the app comes back to the screen, so long-open pages catch up. */
export function useOnReturn(callback) {
  const latest = useRef(callback)
  latest.current = callback
  useEffect(() => {
    const visible = () => { if (document.visibilityState === 'visible') latest.current() }
    document.addEventListener('visibilitychange', visible)
    return () => document.removeEventListener('visibilitychange', visible)
  }, [])
}
