// The libre.show desktop app runs this same UI in its own window. It answers every request to the
// church's server itself, from the copy it keeps on the computer, and syncs with the church when it
// can; so in the desktop app nothing here waits on the internet. The church's sign-in stays in the
// desktop app: pages only ever see the church's name and the member's name.
//
// The desktop's window exposes `window.libreShowHost` (its preload script). On the web it is absent
// and everything here does nothing.

export const host = typeof window !== 'undefined' ? window.libreShowHost || null : null
export const isDesktop = Boolean(host)

let state = null
const listeners = new Set()

/** Reads the desktop's church and member before the first page draws; later changes are pushed. */
export async function startHost() {
  if (!host) return null
  state = await host.state()
  host.onState(next => {
    state = next
    for (const listener of listeners) listener(next)
  })
  return state
}

/** { mode: 'church' | 'local' | null, church, member, online, features } or null before the start. */
export const hostState = () => state

export function onHostState(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The church's own web address (for links people open in a browser), not the desktop's. */
export const churchWebOrigin = () => state?.church?.webOrigin || ''
