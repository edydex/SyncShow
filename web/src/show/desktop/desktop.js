// The desktop app's own controls (its screens, PowerPoint, the church connection), reached through
// its preload script. Only the desktop app has them; on the web `desktop` is null.
import { host, isDesktop } from '../../lib/host.js'

export { isDesktop }
export const desktop = isDesktop && typeof window !== 'undefined' ? window.api || null : null
export const desktopHost = host

/**
 * Runs one of the desktop's church-connection calls, which answer { success, data } or
 * { success: false, error: { message } }, and gives back the data or throws the message.
 */
export async function connectionCall(name, request) {
  const result = await desktop[name](request)
  if (result?.success) return result.data
  const error = new Error(result?.error?.message || 'That did not work. Please try again.')
  error.code = result?.error?.code
  throw error
}

// .libreshow files opened from the computer (double-clicked, or "Open with libre.show"): the
// Services page imports each, as its Import button does.
const waiting = []
const takers = new Set()
export function queueOpenedFiles(files) {
  waiting.push(...files)
  for (const taker of takers) while (waiting.length) taker(waiting.shift())
}
/** The Services page takes the files waiting (now and later); returns a stop function. */
export function takeOpenedFiles(taker) {
  takers.add(taker)
  while (waiting.length) taker(waiting.shift())
  return () => takers.delete(taker)
}
