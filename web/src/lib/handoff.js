// Signing in to libre.show with libre.church. libre.show sends the person to libre.church's
// /handoff page; if they are signed in there, libre.church sends their church and session back to
// libre.show in the address's #fragment (never to any server), which libre.show keeps and clears at
// once. A random state, kept by libre.show for the round trip, makes sure it only accepts a
// sign-in it asked for. libre.church only sends one to the addresses listed here.
import { chooseChurch, currentChurch, findChurch, adoptSession } from './church.js'

const env = typeof import.meta !== 'undefined' ? import.meta.env || {} : {}
export const LIBRE_CHURCH_URL = (env.VITE_LIBRE_CHURCH_URL || 'https://libre.church').replace(/\/+$/, '')
const SHOW_ORIGINS = String(env.VITE_HANDOFF_ORIGINS || 'https://libre.show').split(',').map(value => value.trim()).filter(Boolean)
const PENDING_KEY = 'libre-church:handoff-pending'
const STATE_KEY = 'libre-show:handoff'
const STATE = /^[A-Za-z0-9_-]{22,64}$/

/**
 * The libre.show desktop app on this computer: it listens for the sign-in on a port of its own
 * (http://127.0.0.1:<port>/handoff), as apps on a computer receive a sign-in from the browser.
 * Its request is never answered without the person confirming it.
 */
export function isDesktopTarget(to) {
  try {
    const url = new URL(to)
    const port = Number(url.port)
    return url.protocol === 'http:' && url.hostname === '127.0.0.1' && Number.isInteger(port) && port >= 1024 && port <= 65535
      && url.pathname === '/handoff' && !url.search && !url.hash && !url.username && !url.password
  } catch { return false }
}

/**
 * Only libre.show's own /handoff page (or the libre.show desktop app on this computer) may receive
 * a sign-in. While libre.church itself runs on this computer (development), libre.show may too.
 */
export function handoffTargetAllowed(to) {
  if (isDesktopTarget(to)) return true
  try {
    const url = new URL(to)
    const local = typeof window !== 'undefined' && window.location.hostname === 'localhost' && url.hostname === 'localhost' && url.protocol === 'http:'
    return (SHOW_ORIGINS.includes(url.origin) || local) && url.pathname === '/handoff' && !url.search && !url.hash
  } catch { return false }
}

const toBase64Url = text => btoa(String.fromCharCode(...new TextEncoder().encode(text))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const fromBase64Url = text => new TextDecoder().decode(Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), char => char.charCodeAt(0)))
export const encodeHandoff = value => toBase64Url(JSON.stringify(value))
export const decodeHandoff = text => JSON.parse(fromBase64Url(text))

// ── On libre.church ──────────────────────────────────────────────────────────────────────────────

/** A request from libre.show, from the address or one remembered while signing in first. */
export function handoffRequest(search = window.location.search) {
  const params = new URLSearchParams(search)
  const asked = { to: params.get('to'), state: params.get('state') }
  if (asked.to && asked.state) return handoffTargetAllowed(asked.to) && STATE.test(asked.state) ? asked : null
  try {
    const pending = JSON.parse(localStorage.getItem(PENDING_KEY) || 'null')
    return pending && pending.until > Date.now() && handoffTargetAllowed(pending.to) && STATE.test(pending.state) ? pending : null
  } catch { return null }
}

/** Remember the request while the person chooses their church or signs in by email (15 minutes). */
export function rememberHandoff(request) {
  try { localStorage.setItem(PENDING_KEY, JSON.stringify({ ...request, until: Date.now() + 15 * 60_000 })) } catch { /* storage off */ }
}
export function forgetHandoff() { try { localStorage.removeItem(PENDING_KEY) } catch { /* storage off */ } }

/** Send the signed-in church and session back to libre.show. */
export function completeHandoff(request, church, session) {
  forgetHandoff()
  window.location.replace(`${request.to}#${encodeHandoff({ state: request.state, church: { origin: church.origin }, session })}`)
}

// ── On libre.show ────────────────────────────────────────────────────────────────────────────────

/** Ask libre.church for the sign-in, coming back to this page afterwards. */
export function startHandoff(returnPath = window.location.pathname + window.location.search) {
  const bytes = crypto.getRandomValues(new Uint8Array(24))
  const state = toBase64Url(String.fromCharCode(...bytes))
  try { sessionStorage.setItem(STATE_KEY, JSON.stringify({ state, returnPath })) } catch { /* storage off */ }
  window.location.assign(`${LIBRE_CHURCH_URL}/handoff?${new URLSearchParams({ to: `${window.location.origin}/handoff`, state })}`)
}

/** Keep the sign-in libre.church sent, if this page asked for it; returns where to go next. */
export async function finishHandoff(hash = window.location.hash) {
  let expected = null
  try { expected = JSON.parse(sessionStorage.getItem(STATE_KEY) || 'null'); sessionStorage.removeItem(STATE_KEY) } catch { /* storage off */ }
  // The fragment holds the session: it leaves the address bar and history straight away.
  window.history.replaceState(null, '', window.location.pathname)
  const text = hash.replace(/^#/, '')
  if (!text) throw new Error('libre.church did not send a sign-in. Try again.')
  const value = decodeHandoff(text)
  if (!expected || value.state !== expected.state) throw new Error('This sign-in was not asked for here. Try again.')
  // The church is looked up again from its own server rather than trusted as sent.
  const church = await findChurch(value.church?.origin)
  if (currentChurch()?.origin !== church.origin) chooseChurch(church)
  adoptSession(value.session)
  return expected.returnPath && expected.returnPath.startsWith('/') && !expected.returnPath.startsWith('//') ? expected.returnPath : '/'
}
