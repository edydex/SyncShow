// The live link between a controller and its screens. On one computer (a controller window and a
// screen window on the TV) it goes straight between the windows; between devices it goes through
// the church server, which passes each change on to every screen following that service.
import { currentChurch, currentSession } from '../lib/church.js'

const SEND_EVERY_MS = 90
// A screen on this computer says it is still there every few seconds; one not heard from for a
// while (a tab closed, a computer asleep) is no longer counted.
const HELLO_EVERY_MS = 4000
const GONE_AFTER_MS = 11000

export function openLive(syncId, { onState, onStatus } = {}) {
  const church = currentChurch()
  const name = `libre-show:${church?.origin || ''}:${syncId}`
  const self = Math.random().toString(36).slice(2)
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(name) : null
  let closed = false, server = 'connecting', pending = null, timer = null, lastSent = 0, abort = null, retry = 1000
  let watching = null, hello = null, sweep = null
  // Screens on this computer: who, which screen, and when each last said hello.
  const localScreens = new Map()

  const status = () => onStatus?.(server)
  let onLocalScreens = null, onServerScreens = null, onScreenLeft = null, onSound = null
  const screens = () => onLocalScreens?.([...localScreens.values()].map(({ screen }) => screen))

  channel?.addEventListener('message', ({ data }) => {
    if (!data || data.from === self) return
    if (data.type === 'state') onState?.(data.state, 'local')
    // Screens on this computer say hello, so the controller can show that one is watching.
    if (data.type === 'hello' && onLocalScreens) { localScreens.set(data.from, { at: Date.now(), screen: data.screen || '' }); screens() }
    if (data.type === 'bye') onSound?.({ from: data.from, held: false })
    if (data.type === 'bye' && localScreens.delete(data.from)) { onScreenLeft?.(); screens() }
    // A controller that just opened asks which screens are already there.
    if (data.type === 'roll' && watching) sayHello()
    if (data.type === 'want') latest && channel.postMessage({ type: 'state', from: self, state: latest })
    // A screen here whose browser holds a video's sound back until someone clicks in its window.
    if (data.type === 'sound') onSound?.({ from: data.from, screen: data.screen || '', held: data.held === true })
  })
  let latest = null
  const sayHello = () => channel?.postMessage({ type: 'hello', from: self, screen: watching })
  // Closing the tab doesn't run the page's own clean-up, so a screen says goodbye as the page goes.
  const leaving = () => { if (watching) channel?.postMessage({ type: 'bye', from: self }) }

  async function follow(role) {
    const session = currentSession()
    if (!church || !session) { server = 'signed-out'; status(); return }
    while (!closed) {
      abort = new AbortController()
      try {
        const response = await fetch(`${church.apiBaseUrl}/community/show/${encodeURIComponent(syncId)}/live?role=${role}`, {
          credentials: 'omit', cache: 'no-store', signal: abort.signal, headers: { Authorization: `Community ${session.token}`, Accept: 'text/event-stream' } })
        if (response.status === 404 || response.status === 405) { server = 'unavailable'; status(); return }
        if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`)
        server = 'connected'; retry = 1000; status()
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
              if (kind === 'state' && parsed.from !== self) onState?.(parsed, 'server')
              if (kind === 'presence') onServerScreens?.(parsed.screens)
            } catch { /* a broken message is skipped */ }
          }
        }
      } catch { if (closed) return }
      if (closed) return
      server = 'reconnecting'; status()
      await new Promise(resolve => setTimeout(resolve, retry))
      retry = Math.min(retry * 2, 15000)
    }
  }
  async function sendNow() {
    timer = null
    if (!pending) return
    const state = pending; pending = null; lastSent = Date.now()
    const session = currentSession()
    if (!church || !session || server === 'unavailable' || server === 'signed-out') return
    try {
      await fetch(`${church.apiBaseUrl}/community/show/${encodeURIComponent(syncId)}/live`, { method: 'POST', credentials: 'omit', cache: 'no-store',
        headers: { Authorization: `Community ${session.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(state) })
    } catch { /* the next change sends the whole state again */ }
  }

  return {
    /** A controller: send the whole state; a burst of changes (a pen stroke) goes out every 90 ms. */
    publish(state) {
      latest = { ...state, from: self }
      channel?.postMessage({ type: 'state', from: self, state: latest })
      pending = latest
      if (!timer) timer = setTimeout(sendNow, Math.max(0, SEND_EVERY_MS - (Date.now() - lastSent)))
    },
    /** A screen: say hello on this computer (and keep saying it), and follow the server. */
    watch(screen = '') {
      watching = screen || 'screen'
      sayHello()
      hello = setInterval(sayHello, HELLO_EVERY_MS)
      window.addEventListener('pagehide', leaving)
      channel?.postMessage({ type: 'want', from: self })
      void follow('screen')
    },
    /** A screen: say (on this computer) whether its browser is holding a video's sound back. */
    soundHeld(held) { channel?.postMessage({ type: 'sound', from: self, screen: watching, held }) },
    /**
     * A controller: how many screens follow this service, and which of them are on this computer.
     * The server counts every screen, these included, but notices a closed one only after a while;
     * a screen here that said goodbye is taken off at once.
     */
    control(onScreens, { sound } = {}) {
      onSound = sound || null
      let serverCount = 0, left = 0
      const report = () => {
        const here = [...localScreens.values()].map(({ screen }) => screen)
        onScreens({ count: Math.max(serverCount - left, here.length, 0), here })
      }
      onServerScreens = count => { serverCount = count; left = 0; report() }
      onLocalScreens = report
      onScreenLeft = () => { left++ }
      sweep = setInterval(() => {
        let changed = false
        for (const [from, { at }] of localScreens) if (Date.now() - at > GONE_AFTER_MS) { localScreens.delete(from); left++; changed = true }
        if (changed) report()
      }, 2000)
      channel?.postMessage({ type: 'roll', from: self })
      void follow('controller')
    },
    close() {
      closed = true; abort?.abort(); if (timer) clearTimeout(timer)
      if (hello) clearInterval(hello)
      if (sweep) clearInterval(sweep)
      window.removeEventListener('pagehide', leaving)
      leaving(); channel?.close()
    },
  }
}
