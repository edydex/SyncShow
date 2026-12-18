import { localDay } from '../lib/localDay.js'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { cacheKey, refresh, useCached } from '../lib/cache.js'
import { useProfile } from '../lib/profile.js'
import { failureText } from '../lib/toast.js'
import { useChurchState } from '../ChurchContext.jsx'
import { archiveSermon, createSermon, listSermons, nextSunday, openSermonSlides, saveSermonDetails, setSermonPreacher } from './library.js'
import PageHead from './PageHead.jsx'
import { servicePath } from './paths.js'
import RowMenu from './RowMenu.jsx'
import { ExportItems, useTransfer } from './Transfer.jsx'
import ShareDialog from './ShareDialog.jsx'

const day = value => value ? new Date(`${value}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }) : ''

/** A new sermon: its title, preacher and date, then straight into its slides. */
function NewSermon({ data, onOpen, onCancel }) {
  const [title, setTitle] = useState('')
  const [preacherId, setPreacherId] = useState('')
  const [speaker, setSpeaker] = useState(() => data.mayChoosePreacher ? '' : data.meName || '')
  const [typedSpeaker, setTypedSpeaker] = useState(false)
  const [serviceDate, setServiceDate] = useState(nextSunday)
  const [language, setLanguage] = useState('ru')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const choose = id => {
    setPreacherId(id)
    // The name shown as the speaker follows the preacher, unless it was typed.
    if (!typedSpeaker) setSpeaker(data.people.find(person => String(person.id) === id)?.name || '')
  }
  const create = async event => {
    event.preventDefault()
    setBusy(true); setError('')
    try {
      const made = await createSermon({ title, speaker, language, serviceDate, preacherId: data.mayChoosePreacher ? preacherId : null })
      refresh(cacheKey('show/sermons'), listSermons).catch(() => {})
      await onOpen(made.syncId)
    } catch (reason) { setError(failureText(reason)); setBusy(false) }
  }
  return <form className="stack show-list__form" onSubmit={create}>
    <label className="field"><span>Title</span><input required autoFocus maxLength={200} value={title} onChange={event => setTitle(event.target.value)} /></label>
    <div className="editor__row">
      {data.mayChoosePreacher
        ? <label className="field"><span>Preacher</span><select value={preacherId} onChange={event => choose(event.target.value)}>
            <option value="">Not in the directory</option>
            {data.people.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label>
        : <p className="field"><span>Preacher</span><strong>{data.meName || 'You'}</strong></p>}
      <label className="field"><span>Speaker’s name as shown</span><input required maxLength={200} value={speaker} onChange={event => { setSpeaker(event.target.value); setTypedSpeaker(true) }} /></label>
    </div>
    <div className="editor__row">
      <label className="field"><span>Date</span><input type="date" required value={serviceDate} onChange={event => setServiceDate(event.target.value)} /></label>
      <label className="field"><span>Language of the title</span><select value={language} onChange={event => setLanguage(event.target.value)}>
        <option value="ru">Русский</option><option value="en">English</option></select></label>
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    <div className="editor__actions"><button type="submit" className="button button--primary" disabled={busy || !title.trim() || !speaker.trim()}>{busy ? 'Creating…' : 'Create and prepare slides'}</button>
      <button type="button" className="button" onClick={onCancel}>Cancel</button></div>
  </form>
}

/** A sermon's title, speaker, date (and preacher, for "Sermons"), changed after it was made. */
function SermonDetails({ item, data, onDone, onCancel }) {
  const [title, setTitle] = useState(item.title || '')
  const [speaker, setSpeaker] = useState(item.speaker || '')
  const [serviceDate, setServiceDate] = useState(item.serviceDate || nextSunday())
  const [preacherId, setPreacherId] = useState(item.preacher?.id ? String(item.preacher.id) : '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const save = async event => {
    event.preventDefault()
    setBusy(true); setError('')
    try {
      if (title.trim() !== item.title || speaker.trim() !== item.speaker || serviceDate !== item.serviceDate) await saveSermonDetails(item, { title, speaker, serviceDate })
      if (data.mayChoosePreacher && preacherId !== (item.preacher?.id ? String(item.preacher.id) : '')) await setSermonPreacher(item.syncId, preacherId)
      await onDone()
    } catch (reason) {
      setError(reason.status === 404 && /route|not found/i.test(reason.message) && !/sermon not found/i.test(reason.message)
        ? 'Changing a sermon’s details needs the church server’s next update.' : failureText(reason))
      setBusy(false)
    }
  }
  return <form className="stack show-list__form show-sermons__details" onSubmit={save}>
    <label className="field"><span>Title</span><input required autoFocus maxLength={200} value={title} onChange={event => setTitle(event.target.value)} /></label>
    <div className="editor__row">
      {data.mayChoosePreacher && <label className="field"><span>Preacher</span><select value={preacherId} onChange={event => setPreacherId(event.target.value)}>
        <option value="">Not in the directory</option>
        {data.people.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label>}
      <label className="field"><span>Speaker’s name as shown</span><input required maxLength={200} value={speaker} onChange={event => setSpeaker(event.target.value)} /></label>
    </div>
    <label className="field show-sermons__date"><span>Date</span><input type="date" required value={serviceDate} onChange={event => setServiceDate(event.target.value)} /></label>
    {error && <p className="error" role="alert">{error}</p>}
    <div className="editor__actions"><button type="submit" className="button button--primary" disabled={busy || !title.trim() || !speaker.trim()}>{busy ? 'Saving…' : 'Save details'}</button>
      <button type="button" className="button" onClick={onCancel}>Cancel</button></div>
  </form>
}

/** Sermons: the church's sermons (or a preacher's own), to add one, prepare its slides, and change or archive it. */
export default function SermonsPage() {
  const { profile } = useProfile()
  const { church } = useChurchState()
  const navigate = useNavigate()
  const may = profile?.permissions?.some(permission => permission === 'sermons' || permission === 'own-sermons')
  const sermons = useCached(may ? 'show/sermons' : null, listSermons, { maxAge: 0 })
  const [adding, setAdding] = useState(false)
  const [opening, setOpening] = useState('')
  const [details, setDetails] = useState('')
  const [error, setError] = useState('')
  const transfer = useTransfer()
  const [sharing, setSharing] = useState(null)
  if (!may) return <section className="stack"><PageHead title="Sermons">Preparing sermons needs the “Sermons” or “Own sermons” permission. Ask your church’s administrator.</PageHead></section>
  const open = async syncId => {
    setOpening(syncId); setError('')
    try { navigate(servicePath(await openSermonSlides(syncId), 'edit')) } catch (reason) { setError(failureText(reason)); setOpening('') }
  }
  const data = sermons.data
  const archive = async item => {
    if (!window.confirm(`Archive “${item.title || 'this sermon'}”? It leaves the sermon list for good, also in the libre.show desktop app. Services that already include it keep its slides. This can’t be undone.`)) return
    setError('')
    try { await archiveSermon(item); await refresh(cacheKey('show/sermons'), listSermons) } catch (reason) { setError(failureText(reason)) }
  }
  const today = localDay()
  const items = data?.items || []
  const upcoming = items.filter(item => (item.serviceDate || '') >= today).sort((a, b) => a.serviceDate.localeCompare(b.serviceDate))
  const past = items.filter(item => (item.serviceDate || '') < today).sort((a, b) => (b.serviceDate || '').localeCompare(a.serviceDate || ''))
  // "Sermons" changes any sermon; "Own sermons", the ones they preach.
  const mine = item => data.mayChoosePreacher || (data.me != null && item.preacher?.id === data.me)
  const row = item => {
    // Church servers before this change list no revision, and can't change details or archive.
    const ready = 'revision' in item, locked = !ready || item.published
    return <li key={item.syncId} className="show-sermons__item">
      <div className="show-list__item">
        <button type="button" className="show-sermons__open" onClick={() => open(item.syncId)} disabled={Boolean(opening)}>
          <strong>{item.title || 'Sermon'}</strong>
          <span className="muted">{[item.preacher?.name || item.speaker, day(item.serviceDate), item.published && 'On the website'].filter(Boolean).join(' · ')}{opening === item.syncId ? ' · Opening…' : ''}</span>
        </button>
        {mine(item) && <RowMenu label={`More for ${item.title || 'this sermon'}`}>
          <button type="button" role="menuitem" disabled={locked} onClick={() => setDetails(item.syncId)}>Edit details</button>
          <button type="button" role="menuitem" disabled={locked} onClick={() => archive(item)}>Archive…</button>
          <button type="button" role="menuitem" onClick={async () => {
            try { setSharing({ syncId: await openSermonSlides(item.syncId), title: `${item.title || 'Sermon'} (slides)`, planner: true }) } catch (reason) { setError(failureText(reason)) }
          }}>Share…</button>
          <ExportItems onPick={(kind, label) => transfer.exportIt(() => openSermonSlides(item.syncId), kind, `${item.title || 'the sermon'}’s slides as ${label}`)} />
          {data.mayChoosePreacher && church?.origin && <><p className="show-menu__label">Website</p>
            <a role="menuitem" href={`${church.origin}/admin/sermon-publications`} target="_blank" rel="noopener noreferrer">Publish on the website ↗</a></>}
          {!ready && <p className="show-menu__note">Editing details and archiving work after the church server’s next update.</p>}
          {ready && item.published && <p className="show-menu__note">This sermon is on the church website. To change or archive it, take it off the website first, in the church workspace.</p>}
        </RowMenu>}
      </div>
      {details === item.syncId && <SermonDetails item={item} data={data} onCancel={() => setDetails('')}
        onDone={async () => { await refresh(cacheKey('show/sermons'), listSermons); setDetails('') }} />}
    </li>
  }
  return <section className="stack show-list">
    <PageHead title="Sermons" action={data && !adding && <button type="button" className="button button--primary" onClick={() => setAdding(true)}>New sermon</button>}>
      {data && !data.mayChoosePreacher ? 'Your sermons. ' : ''}Open a sermon to prepare its slides. Upcoming services that include it get the slides when you save them.</PageHead>
    {data && adding && <NewSermon data={data} onOpen={open} onCancel={() => setAdding(false)} />}
    {transfer.panel}
    {sharing && <ShareDialog {...sharing} onClose={() => setSharing(null)} />}
    {(error || (sermons.error && !data)) && <p className="error" role="alert">{error || sermons.error}</p>}
    {!data && !sermons.error && <p className="muted">Loading…</p>}
    {upcoming.length > 0 && <><h2>Coming up</h2><ul className="songs">{upcoming.map(row)}</ul></>}
    {past.length > 0 && <><h2>Earlier</h2><ul className="songs">{past.slice(0, 30).map(row)}</ul></>}
    {data && !items.length && <p className="muted">No sermons yet. Add the first one.</p>}
  </section>
}
