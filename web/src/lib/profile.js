import { churchApi } from './church.js'
import { useCached } from './cache.js'
import { useChurchState } from '../ChurchContext.jsx'

/** The signed-in member's name, initials and photo (null when signed out). */
export function useProfile() {
  const { session } = useChurchState()
  const saved = useCached(session ? 'community/me' : null, () => churchApi('community/me', { method: 'POST', body: {} }), { maxAge: 10 * 60_000 })
  const fallback = session ? { name: session.member?.displayName || '', initials: initialsOf(session.member?.displayName || session.member?.email), photoUrl: null } : null
  // Older church servers have no profile to send; the name from sign-in still gives initials.
  return { profile: session ? (saved.data?.initials || saved.data?.permissions ? saved.data : fallback) : null, keep: saved.keep, reload: saved.reload }
}

export function initialsOf(name) {
  const words = String(name || '').replace(/@.*/, '').trim().split(/[\s._-]+/).filter(Boolean)
  if (!words.length) return '?'
  return (words.length === 1 ? [...words[0]].slice(0, 2) : [[...words[0]][0], [...words.at(-1)][0]]).join('').toLocaleUpperCase()
}
