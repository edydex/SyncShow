// Editing a service together, through the church server: who else has it open, which slide each is
// on and what they are typing, and each save of it as it lands. A church server without this says
// "not found"; the editor then checks for others' saves now and then instead.
import { currentChurch, currentSession } from '../lib/church.js'

const SAY_EVERY_MS = 250

const newTab = () => {
  const bytes = new Uint8Array(12)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}

export function openEditing(syncId, { onPeople, onSaved, onStatus } = {}) {
  const church = currentChurch()
  const tab = newTab()
  const address = `${church?.apiBaseUrl}/community/service-documents/${encodeURIComponent(syncId)}/editing`
  let closed = false, status = 'connecting', abort = null, retry = 1000
  let place = null, timer = null, lastSent = 0, self = null
  const setStatus = value => { status = value; onStatus?.(value) }

  async function follow() {
    const session = currentSession()
    if (!church || !session) { setStatus('signed-out'); return }
    while (!closed) {
      abort = new AbortController()
      try {
        const response = await fetch(`${address}?tab=${tab}`, { credentials: 'omit', cache: 'no-store', signal: abort.signal,
          headers: { Authorization: `Community ${session.token}`, Accept: 'text/event-stream' } })
        // A church server before editing together; or one that won't let this person take part.
        if ([400, 403, 404, 405].includes(response.status)) { setStatus('unavailable'); return }
        if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`)
        setStatus('connected'); retry = 1000
        if (place) sendSoon()
        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
        let buffer = ''
        for (;;) {
          const { value, done } = await reader.read()
          if (done) break
          buffer += value
          let end
          while ((end = buffer.indexOf('\n\n')) >= 0) {
            const block = buffer.slice(0, end); buffer = buffer.slice(end + 2)
            const kind = /^event: (.+)$/m.exec(block)?.[1]
            const data = block.split('\n').filter(line => line.startsWith('data: ')).map(line => line.slice(6)).join('\n')
            if (!data) continue
            try {
              const parsed = JSON.parse(data)
              if (kind === 'hello') self = parsed.person
              if (kind === 'people') onPeople?.((parsed.people || []).filter(person => person.tab !== tab).map(person => ({ ...person, me: person.person === self })))
              if (kind === 'saved') onSaved?.(parsed)
            } catch { /* a broken message is skipped */ }
          }
        }
      } catch { if (closed) return }
      if (closed) return
      setStatus('reconnecting')
      onPeople?.([])
      await new Promise(resolve => setTimeout(resolve, retry))
      retry = Math.min(retry * 2, 15000)
    }
  }

  async function sendNow() {
    timer = null
    const session = currentSession()
    if (!church || !session || status !== 'connected') return
    lastSent = Date.now()
    try {
      await fetch(address, { method: 'POST', credentials: 'omit', cache: 'no-store',
        headers: { Authorization: `Community ${session.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ tab, place }) })
    } catch { /* the next change says it again */ }
  }
  function sendSoon() { if (!timer) timer = setTimeout(sendNow, Math.max(0, SAY_EVERY_MS - (Date.now() - lastSent))) }

  void follow()
  return {
    /** Where this editor is: the slide, the words being typed in, and what is typed so far. */
    say(next) {
      if (JSON.stringify(next) === JSON.stringify(place)) return
      place = next
      sendSoon()
    },
    status: () => status,
    close() { closed = true; abort?.abort(); if (timer) clearTimeout(timer) },
  }
}

// Each person's color, the same everywhere they appear: plain, distinct, readable with white letters.
const COLORS = ['#1d4ed8', '#047857', '#b45309', '#0e7490', '#b91c1c', '#4d7c0f', '#92400e', '#334155']
export function personColor(person = '') {
  let hash = 0
  for (const letter of String(person)) hash = (hash * 31 + letter.charCodeAt(0)) >>> 0
  return COLORS[hash % COLORS.length]
}
export const initials = name => String(name || '?').trim().split(/\s+/).slice(0, 2).map(part => part[0]?.toUpperCase() || '').join('') || '?'
