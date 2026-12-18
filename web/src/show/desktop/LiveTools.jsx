import { useEffect, useState } from 'react'
import { hostState } from '../../lib/host.js'
import { desktop } from './desktop.js'
import { desktopMessage } from './useDesktopScreens.js'

/** While the TVs run: a Bible passage over the slides, the phone remote, live translation. */
export default function LiveTools({ screens }) {
  return <>
    <BiblePassage screens={screens} />
    <PhoneRemote />
    {hostState()?.mode === 'church' && <LiveTranslation />}
  </>
}

/** A passage someone asks for: looked up in the Bibles on this computer and put over the slides. */
function BiblePassage({ screens }) {
  const [translations, setTranslations] = useState([])
  const [translationId, setTranslationId] = useState('')
  const [query, setQuery] = useState('')
  const [passage, setPassage] = useState(null)
  const [choices, setChoices] = useState([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const live = screens.bible?.phase === 'live' || screens.bible?.phase === 'preparing'
  useEffect(() => {
    desktop.listBibleTranslations().then(result => {
      const list = Array.isArray(result?.translations) ? result.translations : []
      setTranslations(list)
      setTranslationId(current => current || list[0]?.id || '')
    }).catch(() => {})
  }, [])
  const look = async (event, selectedBook = null) => {
    event?.preventDefault()
    if (!query.trim()) return
    setBusy(true); setError(''); setPassage(null); setChoices([])
    try {
      const result = await desktop.lookupBiblePassage({ query: query.trim(), translationId, ...(selectedBook ? { selectedBook } : {}) })
      if (result?.status === 'ambiguous') setChoices(Array.isArray(result.choices) ? result.choices : [])
      else if (result?.status === 'ok' && result.passage) setPassage({ ...result.passage, selectedBook })
      else throw new Error(result?.message || 'That reference could not be found.')
    } catch (reason) { setError(desktopMessage(reason)) }
    setBusy(false)
  }
  const show = async () => {
    setBusy(true); setError('')
    try {
      const result = await desktop.showBiblePassage({ query: query.trim(), translationId, ...(passage?.selectedBook ? { selectedBook: passage.selectedBook } : {}), targetOutputIds: screens.outputs.map(output => output.id) })
      if (!result?.success) throw new Error(result?.message || 'The passage could not be shown.')
    } catch (reason) { setError(desktopMessage(reason)) }
    setBusy(false)
  }
  const back = async () => { setBusy(true); try { await desktop.hideBiblePassage() } catch (reason) { setError(desktopMessage(reason)) } setBusy(false) }
  return <details className="show-present__elsewhere" open={live || undefined}>
    <summary>Bible passage</summary>
    {live ? <div className="stack">
      <p><strong>{screens.bible?.reference || 'A passage'}</strong> is on the TVs over the slides.</p>
      <div className="editor__actions"><button type="button" className="button button--primary" disabled={busy} onClick={back}>Back to the slides</button></div>
    </div> : <form className="stack" onSubmit={look}>
      <div className="editor__row">
        <label className="field"><span>Reference</span><input value={query} onChange={event => setQuery(event.target.value)} placeholder="John 3:16-18" /></label>
        {translations.length > 1 && <label className="field"><span>Translation</span>
          <select value={translationId} onChange={event => setTranslationId(event.target.value)}>
            {translations.map(edition => <option key={edition.id} value={edition.id}>{edition.name || edition.id}</option>)}
          </select></label>}
      </div>
      <div className="editor__actions"><button type="submit" className="button" disabled={busy || !query.trim()}>Look up</button></div>
      {choices.length > 0 && <div className="editor__actions" role="group" aria-label="Which book">
        {choices.map(choice => <button key={choice.id || choice.name} type="button" className="button" onClick={() => look(null, choice.id || choice.name)}>{choice.name || choice.id}</button>)}
      </div>}
      {passage && <div className="show-screens__passage">
        <strong>{passage.reference}</strong>
        <p>{Array.isArray(passage.verses) ? passage.verses.map(verse => `${verse.number ?? ''} ${verse.text}`.trim()).join(' ') : passage.text}</p>
        <div className="editor__actions"><button type="button" className="button button--primary" disabled={busy} onClick={show}>Show on the TVs</button></div>
      </div>}
    </form>}
    {error && <p className="error" role="alert">{error}</p>}
  </details>
}

/** Move the slides from a phone on the church's Wi-Fi: turn it on, pair the phone with the code. */
function PhoneRemote() {
  const [status, setStatus] = useState(null)
  const [bindings, setBindings] = useState([])
  const [bindingId, setBindingId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let alive = true
    Promise.all([desktop.getRemoteState(), desktop.listRemoteBindings()]).then(([state, list]) => {
      if (!alive) return
      setStatus(state)
      const options = Array.isArray(list) ? list.filter(item => item && typeof item.id === 'string') : []
      setBindings(options); setBindingId(current => current || options[0]?.id || '')
    }).catch(() => {})
    const stop = desktop.onRemoteStateChanged?.(next => alive && setStatus(next))
    return () => { alive = false; stop?.() }
  }, [])
  const run = async work => { setBusy(true); setError(''); try { setStatus(await work()) } catch (reason) { setError(desktopMessage(reason)) } setBusy(false) }
  const enabled = status?.enabled === true
  const pairing = status?.pairing && !status.pairing.expired && status.pairing.expiresAt > Date.now() ? status.pairing : null
  return <details className="show-present__elsewhere">
    <summary>Phone remote{enabled ? ' · on' : ''}</summary>
    {enabled ? <div className="stack">
      <p className="muted">{status.pairedDeviceCount ? `${status.pairedDeviceCount} phone${status.pairedDeviceCount === 1 ? '' : 's'} paired.` : 'No phone paired yet.'} {status.origin}</p>
      {pairing ? <div className="show-screens__pair">
        {pairing.qrDataUrl && <img src={pairing.qrDataUrl} alt="QR code to pair a phone" width="160" height="160" />}
        <p>On the phone, open <strong>{status.origin}</strong> and enter <strong className="show-screens__code">{String(pairing.code || '').replace(/\D/g, '').slice(0, 6)}</strong></p>
      </div> : <div className="editor__actions"><button type="button" className="button" disabled={busy} onClick={() => run(() => desktop.rotateRemotePairing())}>Pair a phone</button></div>}
      <div className="editor__actions"><button type="button" className="button" disabled={busy} onClick={() => run(() => desktop.disableRemote())}>Turn off the phone remote</button></div>
    </div> : <div className="stack">
      <p className="muted">A phone on the same network can move the slides. It works only while the screens run.</p>
      {bindings.length > 1 && <label className="field"><span>Network</span>
        <select value={bindingId} onChange={event => setBindingId(event.target.value)}>{bindings.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>}
      {!bindings.length && <p className="muted">This computer isn’t on a network a phone can reach.</p>}
      <div className="editor__actions"><button type="button" className="button" disabled={busy || !bindingId} onClick={() => run(() => desktop.enableRemote(bindingId))}>Turn on the phone remote</button></div>
    </div>}
    {error && <p className="error" role="alert">{error}</p>}
  </details>
}

/** Live translation runs in its own window (the church's translation service). */
function LiveTranslation() {
  const [error, setError] = useState('')
  const open = async () => {
    setError('')
    try {
      const result = await desktop.openTranslationOperator()
      if (result && result.success === false) throw new Error(result.error?.message || 'Live translation could not start.')
    } catch (reason) { setError(desktopMessage(reason)) }
  }
  return <details className="show-present__elsewhere">
    <summary>Live translation</summary>
    <p className="muted">Spoken words, translated and shown on the TVs as captions. Opens its own window. For now it uses the church connection made in the classic layout (Admin Settings → Community).</p>
    <div className="editor__actions"><button type="button" className="button" onClick={open}>Open live translation</button></div>
    {error && <p className="error" role="alert">{error}</p>}
  </details>
}
