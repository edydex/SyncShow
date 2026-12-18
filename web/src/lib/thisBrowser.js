// libre.show without signing in: services are kept in this browser, answered by a service worker
// (show/public/local-api-sw.js) at /__local/api/… in the same shapes as a church's server. The app
// treats "This browser" as its church; nothing is sent anywhere. Signing in leaves this mode and
// keeps what was made here for next time.

const KEY = 'libre-show:this-browser'
const WORKER = '/local-api-sw.js'

export const usesThisBrowser = () => {
  try { return typeof window !== 'undefined' && localStorage.getItem(KEY) === '1' } catch { return false }
}

export const THIS_BROWSER = 'this-browser'
export const browserChurch = () => ({ id: THIS_BROWSER, name: 'This browser', origin: window.location.origin, apiBaseUrl: `${window.location.origin}/__local/api`, contentServerUrl: '' })
export const browserSession = () => ({ origin: window.location.origin, token: THIS_BROWSER, expiresAt: '9999-12-31T00:00:00.000Z', member: { id: THIS_BROWSER, displayName: '' } })

/** Makes sure the worker answers this page's requests; resolves once it does. */
export async function readyThisBrowser() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) throw new Error('This browser can’t keep services. Try another browser, or sign in.')
  if (navigator.serviceWorker.controller) return
  const controlled = new Promise(resolve => navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true }))
  await navigator.serviceWorker.register(WORKER, { scope: '/' })
  await navigator.serviceWorker.ready
  if (!navigator.serviceWorker.controller) await Promise.race([controlled, new Promise(resolve => setTimeout(resolve, 3000))])
  if (!navigator.serviceWorker.controller) { window.location.reload(); await new Promise(() => {}) }
}

/** "Try it without signing in". */
export async function chooseThisBrowser() {
  // Chosen first, so a reload while the worker starts comes back in this mode.
  try { localStorage.setItem(KEY, '1') } catch { throw new Error('This browser can’t keep services. Try another browser, or sign in.') }
  try { await readyThisBrowser() } catch (error) { leaveThisBrowser(); throw error }
  // Kept for good where the browser allows (it may still clear a site's data when space runs out).
  try { await navigator.storage?.persist?.() } catch { /* asked; the browser decides */ }
}

/** Signing in: services made here stay in this browser for when it is chosen again. */
export function leaveThisBrowser() {
  try { localStorage.removeItem(KEY) } catch { /* storage off */ }
}
