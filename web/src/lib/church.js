// The church this app is connected to, and the signed-in member. Every church runs its own
// Heritage Community server; the app only talks to the one the person chose.

import { clearCache } from './cache.js'
import { hostState, isDesktop } from './host.js'
import { browserChurch, browserSession, usesThisBrowser } from './thisBrowser.js'

const CHURCH_KEY = 'libre-church:church-v1'
const SESSION_KEY = 'libre-church:session-v1'
const DEVICE_KEY = 'libre-church:device-v1'
const MANIFEST_PATH = '/.well-known/heritage-community.json'

const read = key => { try { return JSON.parse(localStorage.getItem(key) || 'null') } catch { return null } }
const write = (key, value) => { try { value == null ? localStorage.removeItem(key) : localStorage.setItem(key, JSON.stringify(value)) } catch { /* private mode */ } }

/** "wotbc.heritage.faith" or a full link → the church's manifest address. Only http(s), no passwords in links. */
export function manifestUrl(input) {
  let text = String(input || '').trim()
  if (!text) throw new Error('Enter your church’s address.')
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = `https://${text}`
  let url
  try { url = new URL(text) } catch { throw new Error('That does not look like a web address.') }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('Use your church’s https:// address.')
  url.hash = ''
  url.search = ''
  if (!url.pathname.endsWith('.json')) url.pathname = MANIFEST_PATH
  return url.href
}

const sameOrigin = (base, path) => { try { return new URL(path, base).origin === new URL(base).origin } catch { return false } }

/** Checks a church server's description and keeps only what the app needs. */
export function validateManifest(value, fetchedFrom) {
  if (!value || value.kind !== 'heritage-community' || value.schemaVersion !== 1) throw new Error('That address is not a Heritage Community church.')
  if (!/^[a-z0-9][a-z0-9._-]{0,95}$/.test(String(value.id || '')) || !value.name) throw new Error('That church’s server is not set up yet.')
  const apiBaseUrl = String(value.apiBaseUrl || '').replace(/\/+$/, '')
  if (!/^https?:\/\//.test(apiBaseUrl)) throw new Error('That church’s server is not set up yet.')
  if (value.auth?.method !== 'email-magic-link') throw new Error('This church does not offer member sign-in.')
  for (const path of [value.auth.requestPath, value.auth.sessionPath, value.auth.logoutPath]) {
    if (path && !sameOrigin(apiBaseUrl, path)) throw new Error('That church’s server sent addresses for another site.')
  }
  const origin = new URL(apiBaseUrl).origin
  if (fetchedFrom && new URL(fetchedFrom).origin !== origin) throw new Error('That church’s server sent addresses for another site.')
  return { id: value.id, name: String(value.name), description: value.description || '', origin, apiBaseUrl,
    contentServerUrl: value.contentServerUrl && sameOrigin(apiBaseUrl, value.contentServerUrl) ? new URL(value.contentServerUrl, apiBaseUrl).href : `${origin}/heritage-content.json` }
}

export async function findChurch(input) {
  const address = manifestUrl(input)
  let response
  try { response = await fetch(address, { credentials: 'omit', cache: 'no-store' }) } catch { throw new Error('Could not reach that address. Check it and your connection.') }
  if (!response.ok) throw new Error('That address is not a Heritage Community church.')
  return validateManifest(await response.json().catch(() => null), response.url || address)
}

// In the desktop app the church is the one the desktop is connected to (or this computer alone),
// and its requests go to the desktop, which answers them from its own copy. libre.show without
// signing in: "This browser" is the church, answered by its service worker.
export const currentChurch = () => (isDesktop ? hostState()?.church || null : usesThisBrowser() ? browserChurch() : read(CHURCH_KEY))
export function chooseChurch(church) {
  const previous = currentChurch()
  if (previous && previous.origin !== church.origin) { write(SESSION_KEY, null); clearCache() }
  write(CHURCH_KEY, church)
}
// Saved copies can hold members-only events, so they go when the member does.
export function leaveChurch() { write(SESSION_KEY, null); write(CHURCH_KEY, null); clearCache() }

export function currentSession() {
  if (isDesktop) {
    const state = hostState()
    // The real sign-in never leaves the desktop app; it adds it to each request itself.
    return state?.church ? { origin: state.church.origin, token: 'desktop', expiresAt: '9999-12-31T00:00:00.000Z', member: state.member || null } : null
  }
  if (usesThisBrowser()) return browserSession()
  const session = read(SESSION_KEY)
  const church = currentChurch()
  if (!session || !church || session.origin !== church.origin) return null
  if (Date.parse(session.expiresAt) <= Date.now()) { write(SESSION_KEY, null); clearCache(); return null }
  return session
}

function deviceIdentity() {
  let id = read(DEVICE_KEY)
  if (typeof id !== 'string' || !/^[A-Za-z0-9._:-]{16,160}$/.test(id)) {
    id = `libre-church-${crypto.randomUUID()}`
    write(DEVICE_KEY, id)
  }
  const android = typeof window !== 'undefined' && window.Capacitor?.getPlatform?.() === 'android'
  return { deviceId: id, deviceName: android ? 'libre.church for Android' : 'libre.church', platform: android ? 'android' : 'web' }
}

/** A request to the church's API, signed in when there is a session. */
export async function churchApi(path, { method = 'GET', body, signedIn = true } = {}) {
  const church = currentChurch()
  if (!church) throw new Error('Choose your church first.')
  const session = signedIn ? currentSession() : null
  const response = await fetch(`${church.apiBaseUrl}/${path.replace(/^\/+/, '')}`, {
    method, credentials: 'omit', cache: 'no-store',
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(session ? { Authorization: `Community ${session.token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const result = await response.json().catch(() => ({}))
  if (response.status === 401 && session && !isDesktop) { write(SESSION_KEY, null); clearCache() }
  if (!response.ok) {
    const error = new Error(result.error || result.message || 'Something went wrong. Please try again.')
    error.status = response.status
    // Forms point at the field the server names (for example the sign-up form's "email").
    if (typeof result.field === 'string') error.field = result.field
    throw error
  }
  return result
}

/** Sends a file (multipart form data) to the church's API as the signed-in member. */
export async function churchUpload(path, form) {
  const church = currentChurch()
  const session = currentSession()
  if (!church || !session) throw new Error('Sign in first.')
  const response = await fetch(`${church.apiBaseUrl}/${path.replace(/^\/+/, '')}`, {
    method: 'POST', credentials: 'omit', cache: 'no-store', headers: { Authorization: `Community ${session.token}` }, body: form,
  })
  const result = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(result.error || 'Could not upload this. Please try again.')
  return result
}

/** Public church content (song catalogs and texts), from the church's content server. */
export async function churchContent(path) {
  const church = currentChurch()
  if (!church) throw new Error('Choose your church first.')
  const url = new URL(path, church.origin)
  if (url.origin !== church.origin) throw new Error('That link belongs to another site.')
  const session = currentSession()
  const response = await fetch(url, { credentials: 'omit', cache: 'no-store', headers: session ? { Authorization: `Community ${session.token}` } : {} })
  if (!response.ok) throw new Error('Could not load this. Please try again.')
  return response.json()
}

export async function requestSignIn(email) {
  return churchApi('community/auth/magic-link', { method: 'POST', signedIn: false,
    body: { email: String(email || '').trim(), flow: 'community', app: 'church', ...deviceIdentity() } })
}

/** The link from the email: it names the church's server and carries a one-time token. */
export async function finishSignIn({ server, token }) {
  if (!server || !token) throw new Error('This sign-in link is incomplete. Request a new one.')
  const church = await findChurch(server)
  chooseChurch(church)
  const result = await churchApi('community/auth/session', { method: 'POST', signedIn: false, body: { token } })
  if (!result.token) throw new Error('This sign-in link has expired. Request a new one.')
  write(SESSION_KEY, { origin: church.origin, token: result.token, expiresAt: result.expiresAt, member: result.member || null })
  return church
}

/** A session libre.church handed over (see handoff.js): kept only for the church it belongs to. */
export function adoptSession(session) {
  const church = currentChurch()
  if (!church || !session || session.origin !== church.origin || typeof session.token !== 'string' || session.token.length < 16
    || !(Date.parse(session.expiresAt) > Date.now())) throw new Error('This sign-in does not belong to that church. Try again.')
  write(SESSION_KEY, { origin: church.origin, token: session.token, expiresAt: session.expiresAt, member: session.member || null })
  clearCache()
}

/** Forget the sign-in on this site only; libre.church, which shares it, stays signed in. */
export function forgetSession() { write(SESSION_KEY, null); clearCache() }

export async function signOut() {
  try { if (currentSession()) await churchApi('community/auth/logout', { method: 'POST', body: {} }) } catch { /* sign out here anyway */ }
  write(SESSION_KEY, null)
  clearCache()
}
