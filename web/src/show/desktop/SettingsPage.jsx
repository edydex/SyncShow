import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { hostState, onHostState } from '../../lib/host.js'
import { SHOW_HOME } from '../paths.js'
import SignInButton from './SignInButton.jsx'
import { desktop, desktopHost } from './desktop.js'
import { desktopMessage } from './useDesktopScreens.js'

const FADES = [[0, 'None'], [150, 'Fast'], [300, 'Medium'], [500, 'Slow'], [750, 'Very slow'], [1000, 'Extra slow']]

/** The desktop app's settings: the church, the TVs, how slides change, PowerPoint, the layout. */
export default function SettingsPage() {
  const [host, setHost] = useState(hostState)
  useEffect(() => onHostState(setHost), [])
  const [screens, setScreens] = useState(null)
  const [profile, setProfile] = useState(null)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  const reload = useCallback(async () => {
    const [nextScreens, settings] = await Promise.all([desktopHost.screens(), desktop.loadSettings()])
    setScreens(nextScreens); setProfile(settings.venueProfile)
  }, [])
  useEffect(() => { reload().catch(reason => setError(desktopMessage(reason))) }, [reload])

  /** Changes the venue profile as one save, then reads everything back. */
  const saveProfile = async (change, done = 'Saved.') => {
    setError(''); setNotice('')
    try {
      const venueProfile = JSON.parse(JSON.stringify((await desktop.loadSettings()).venueProfile))
      change(venueProfile)
      const result = await desktop.saveSettings({ venueProfile })
      if (!result?.success) throw new Error('The settings were not saved.')
      await reload()
      setNotice(done)
    } catch (reason) { setError(desktopMessage(reason)) }
  }

  return <div className="app show-home show-settings">
    <header className="app__header">
      <Link to={SHOW_HOME} className="button">‹ Services</Link>
      <span className="app__church">Settings<small>libre.show</small></span>
    </header>
    <main className="app__main stack">
      {(notice || error) && <p className={error ? 'error' : 'muted'} role={error ? 'alert' : 'status'}>{error || notice}</p>}
      <ChurchSection host={host} />
      {screens && profile && <ScreensSection screens={screens} profile={profile} onSave={saveProfile} onChanged={reload} setError={setError} setNotice={setNotice} />}
      {profile && <SlidesSection profile={profile} onSave={saveProfile} />}
      <PowerPointSection host={host} />
      <LayoutSection showActive={screens?.showActive} />
      <section className="stack show-settings__section">
        <h2>About</h2>
        <p className="muted">libre.show {screens?.version || ''}</p>
        <div className="editor__actions"><button type="button" className="button" onClick={() => desktop.exportSupportDiagnostics().catch(reason => setError(desktopMessage(reason)))}>Save diagnostics…</button></div>
      </section>
    </main>
  </div>
}

function ChurchSection({ host }) {
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const sendNow = async () => { setBusy('send'); setError(''); try { await desktopHost.sendNow() } catch (reason) { setError(desktopMessage(reason)) } setBusy('') }
  const signOut = async () => {
    if (!window.confirm(`Sign out of libre.show on this computer? The services kept here stay; changes not yet sent are sent when you sign in again. libre.church in your browser stays signed in.`)) return
    setBusy('out'); setError('')
    try { await desktopHost.signOut() } catch (reason) { setError(desktopMessage(reason)) }
    setBusy('')
  }
  const disconnect = async () => {
    if (!window.confirm(`Disconnect this computer’s earlier approval for ${host.church.name}? The services kept here stay on this computer.`)) return
    setBusy('disconnect'); setError('')
    try {
      const result = await desktop.disconnectCommunity()
      if (result && result.success === false) throw new Error(result.error?.message || 'Could not disconnect.')
      await desktopHost.refresh()
    } catch (reason) { setError(desktopMessage(reason)) }
    setBusy('')
  }
  const church = host?.mode === 'church'
  return <section className="stack show-settings__section">
    <h2>Church</h2>
    {church ? <>
      <p>{host.signIn === 'libre-church' ? 'Signed in to' : 'Connected to'} <strong>{host.church.name}</strong>{host.member?.displayName ? <> as {host.member.displayName}</> : null}.</p>
      {host.expired ? <>
        <p className="error" role="alert">This computer’s sign-in has ended (it lasts a month, and ends when you sign out of libre.church). Everything kept here still works; sign in again to sync.</p>
        <SignInButton label="Sign in again with libre.church" />
      </> : <p className="muted">{host.online === false
        ? 'The church server can’t be reached right now. Your work is kept on this computer and sent as soon as it can be.'
        : 'Services, songs and pictures are kept on this computer and stay in sync with the church.'}</p>}
      {host.signIn === 'approval' && !host.expired && <>
        <p className="muted">This computer was connected with an approval email, the earlier way. Sign in with libre.church instead to use everything as on the web (the song library included).</p>
        <SignInButton label="Sign in with libre.church instead" primary={false} />
      </>}
      <div className="editor__actions">
        <button type="button" className="button" onClick={sendNow} disabled={Boolean(busy) || host.expired}>{busy === 'send' ? 'Sending…' : 'Send changes now'}</button>
        {host.signIn === 'libre-church'
          ? <button type="button" className="button" onClick={signOut} disabled={Boolean(busy)}>Sign out</button>
          : <button type="button" className="button" onClick={disconnect} disabled={Boolean(busy)}>Disconnect…</button>}
      </div>
    </> : <>
      <p>Using libre.show on this computer only.</p>
      <p className="muted">Sign in to share services with the people who plan them. Services made here stay on this computer.</p>
      <SignInButton />
    </>}
    {error && <p className="error" role="alert">{error}</p>}
  </section>
}

/** Which TV each screen goes to; the TVs' numbers; showing every screen on one TV to test. */
function ScreensSection({ screens, onSave, onChanged, setError, setNotice }) {
  const tvs = screens.displays
  const nameOf = display => `${display.label}${display.isControl ? ' (this computer’s screen)' : ''}`
  const choose = (output, value) => {
    const display = tvs.find(item => String(item.id) === value) || null
    if (display?.isControl) { setError(`${output.name} can’t use this computer’s own screen. Choose a TV.`); return }
    const other = display && screens.outputs.find(item => item.id !== output.id && item.enabled && String(item.displayId) === String(display.id))
    if (other) { setError(`${other.name} already uses that TV. Choose another TV for one of them.`); return }
    onSave(profile => {
      const record = profile.outputs.find(item => item.id === output.id)
      record.legacyDisplayId = display ? display.id : null
      record.displayFingerprint = display?.fingerprint || null
    }, display ? `${output.name} goes to ${display.label}.` : `${output.name} has no TV chosen.`)
  }
  const turn = (output, enabled) => onSave(profile => { profile.outputs.find(item => item.id === output.id).enabled = enabled },
    `${output.name} is ${enabled ? 'on' : 'off'}.`)
  const test = screens.testOutput || {}
  const saveTest = async change => {
    setError(''); setNotice('')
    try {
      await desktop.saveTestOutputSettings({ enabled: test.enabled === true, displayId: test.displayId ?? null, layout: test.layout || 'horizontal', rotation: test.rotation || 0, ...change })
      await onChanged(); setNotice('Saved.')
    } catch (reason) { setError(desktopMessage(reason)) }
  }
  return <section className="stack show-settings__section">
    <h2>Screens</h2>
    <p className="muted">Each screen of a service opens full screen on its TV. libre.show recognizes each TV again next time, even when the computer numbers them differently.</p>
    {screens.showActive && <p className="muted">End the show to change the screens.</p>}
    <ul className="show-settings__screens">
      {screens.outputs.map(output => <li key={output.id}>
        <label className="editor__check"><input type="checkbox" checked={output.enabled} disabled={screens.showActive} onChange={event => turn(output, event.target.checked)} /> <strong>{output.name}</strong></label>
        <label className="field"><span className="sr-only">TV for {output.name}</span>
          <select value={output.displayId === null ? '' : String(output.displayId)} disabled={!output.enabled || screens.showActive} onChange={event => choose(output, event.target.value)}>
            <option value="">{output.remembered ? 'Its TV isn’t connected' : 'Choose a TV'}</option>
            {tvs.map(display => <option key={display.id} value={String(display.id)} disabled={display.isControl}>{nameOf(display)}</option>)}
          </select></label>
      </li>)}
    </ul>
    <div className="editor__actions">
      <button type="button" className="button" onClick={() => desktop.identifyDisplays().catch(() => {})}>Show TV numbers</button>
      <button type="button" className="button" onClick={() => desktop.refreshDisplays({ reason: 'settings' }).then(onChanged).catch(() => {})}>Look for TVs again</button>
    </div>
    <details className="show-settings__more">
      <summary>Test output</summary>
      <p className="muted">Shows every screen side by side on one TV, to check a service before Sunday. Start it from Show → Screens.</p>
      <label className="editor__check"><input type="checkbox" checked={test.enabled === true} disabled={screens.showActive} onChange={event => saveTest({ enabled: event.target.checked })} /> Use test output</label>
      {test.enabled && <div className="editor__row">
        <label className="field"><span>On</span>
          <select value={test.displayId == null ? '' : String(test.displayId)} disabled={screens.showActive} onChange={event => saveTest({ displayId: event.target.value || null })}>
            <option value="">Choose a TV</option>
            {tvs.filter(display => !display.isControl).map(display => <option key={display.id} value={String(display.id)}>{display.label}</option>)}
          </select></label>
        <label className="field"><span>Screens</span>
          <select value={test.layout || 'horizontal'} disabled={screens.showActive} onChange={event => saveTest({ layout: event.target.value })}>
            <option value="horizontal">Side by side</option><option value="vertical">One above another</option>
          </select></label>
      </div>}
    </details>
  </section>
}

/** How slides change, and the words on the stage-facing screen. */
function SlidesSection({ profile, onSave }) {
  const transition = profile.transition || {}
  const singer = profile.singer || {}
  const number = (value, fallback) => (Number.isFinite(Number(value)) ? Number(value) : fallback)
  return <section className="stack show-settings__section">
    <h2>Slides</h2>
    <div className="editor__row">
      <label className="field"><span>Fade between slides</span>
        <select value={String(transition.fadeDurationMs ?? 300)} onChange={event => onSave(next => { next.transition = { ...next.transition, fadeDurationMs: Number(event.target.value) } })}>
          {FADES.map(([ms, label]) => <option key={ms} value={ms}>{label}{ms ? ` (${ms} ms)` : ''}</option>)}
        </select></label>
      <label className="field"><span>Stage-facing text size</span>
        <input type="number" min="12" max="240" defaultValue={singer.fontSizePx || 36}
          onBlur={event => onSave(next => { next.singer = { ...next.singer, fontSizePx: Math.max(12, Math.min(240, number(event.target.value, 36))) } })} /></label>
    </div>
    <label className="editor__check"><input type="checkbox" checked={transition.syncMode === true}
      onChange={event => onSave(next => { next.transition = { ...next.transition, syncMode: event.target.checked } })} /> Change every TV at the same moment (experimental)</label>
    <p className="muted">Changes apply the next time the screens start.</p>
  </section>
}

function PowerPointSection({ host }) {
  const on = host?.features?.powerPoint === true
  return <section className="stack show-settings__section">
    <h2>PowerPoint presentations</h2>
    <p className="muted">Show a PowerPoint file for each language, slide by slide together, as libre.show did before services were made here. Needs PowerPoint or LibreOffice on this computer.</p>
    <label className="editor__check"><input type="checkbox" checked={on} onChange={event => desktopHost.setPowerPoint(event.target.checked)} /> Show PowerPoint presentations on the Services page</label>
  </section>
}

function LayoutSection({ showActive }) {
  return <section className="stack show-settings__section">
    <h2>Layout</h2>
    <p className="muted">The classic layout is libre.show’s earlier window, with Prepare, Load and Show. “New layout” at its top brings you back here.</p>
    <div className="editor__actions"><button type="button" className="button" disabled={showActive} onClick={() => desktopHost.setLayout('classic')}>Use the classic layout</button></div>
    {showActive && <p className="muted">End the show first.</p>}
  </section>
}
