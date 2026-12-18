import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import PageHead from './PageHead.jsx'
import RowMenu from './RowMenu.jsx'
import { ExportItems, ImportButton, useTransfer } from './Transfer.jsx'
import ShareDialog from './ShareDialog.jsx'
import { ROLE_LABEL, sharedWithMe } from './sharing.js'
import { SHOW_HOME, servicePath } from './paths.js'
import { churchApi } from '../lib/church.js'
import { cacheKey, refresh, useCached } from '../lib/cache.js'
import { useProfile } from '../lib/profile.js'
import { localDay } from '../lib/localDay.js'
import { takeOpenedFiles } from './desktop/desktop.js'
import { hostState, isDesktop } from '../lib/host.js'
import { useChurchState } from '../ChurchContext.jsx'
import { THIS_BROWSER } from '../lib/thisBrowser.js'
import { failureText } from '../lib/toast.js'

const PLANS = ['services', 'sermons', 'own-sermons']
export const maySeeShow = profile => Boolean(profile?.permissions?.some(permission => PLANS.includes(permission)))

// The list of services, read again after one is made here so it shows on the way back.
const SERVICES = 'community/service-documents'
const refreshServices = () => refresh(cacheKey(SERVICES), () => churchApi(SERVICES)).catch(() => {})

/** A new, empty service: its title and date, then straight into the editor. */
function NewService({ onCancel }) {
  const navigate = useNavigate()
  const [title, setTitle] = useState('Sunday Morning Service')
  const [date, setDate] = useState(() => { const next = new Date(); next.setDate(next.getDate() + ((7 - next.getDay()) % 7 || 7)); return localDay(next) })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const create = async event => {
    event.preventDefault()
    setBusy(true); setError('')
    try {
      const syncId = `service-${date}-${globalThis.crypto.randomUUID().slice(0, 8)}`
      const result = await churchApi('community/service-documents', { method: 'POST', body: { schemaVersion: 1, requestId: globalThis.crypto.randomUUID(), syncId, title: title.trim(), serviceDate: date } })
      refreshServices()
      navigate(servicePath(result.serviceDocument?.syncId || syncId, 'edit'))
    } catch (reason) { setError(failureText(reason)); setBusy(false) }
  }
  return <form className="stack show-list__form" onSubmit={create}>
    <div className="editor__row">
      <label className="field"><span>Title</span><input required maxLength={190} value={title} onChange={event => setTitle(event.target.value)} /></label>
      <label className="field"><span>Date</span><input type="date" required value={date} onChange={event => setDate(event.target.value)} /></label>
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    <div className="editor__actions"><button type="submit" className="button button--primary" disabled={busy || !title.trim()}>{busy ? 'Creating…' : 'Create and edit'}</button>
      <button type="button" className="button" onClick={onCancel}>Cancel</button></div>
  </form>
}

const day = value => value ? new Date(`${value}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) : ''

/** Show: the church's services, to present one from this device. */
export default function ShowPage() {
  const { profile } = useProfile()
  // Kept in this browser (no church): nothing to share with anyone.
  const { church } = useChurchState()
  const local = church?.id === THIS_BROWSER || church?.id === 'this-computer'
  const services = profile?.permissions?.includes('services')
  const saved = useCached(services ? 'community/service-documents' : null, () => churchApi('community/service-documents'), { maxAge: 60_000 })
  const [adding, setAdding] = useState(false)
  const navigate = useNavigate()
  const transfer = useTransfer({ onImported: syncId => { refreshServices(); navigate(servicePath(syncId, 'edit')) } })
  // In the desktop app: a .libreshow file opened from the computer is imported here.
  const importOpened = useRef(transfer.importIt)
  importOpened.current = transfer.importIt
  useEffect(() => (isDesktop ? takeOpenedFiles(file => importOpened.current(file)) : undefined), [])
  const [sharing, setSharing] = useState(null) // { syncId, title, planner }
  // Services and sermon slides shared with someone who doesn't plan services.
  const shared = useCached(profile && !services ? 'show/shared' : null, sharedWithMe, { maxAge: 0 })
  const shareDialog = sharing && <ShareDialog {...sharing} onClose={() => setSharing(null)} />
  if (!profile) return <section className="stack"><PageHead title="Services">Sign in to present your church’s services.</PageHead></section>
  if (!services) {
    const items = (shared.data?.items || []).filter(item => item.status !== 'archived' && item.status !== 'cancelled')
    return <section className="stack show-list">
      <PageHead title="Shared with you">Services and sermon slides people have shared with you.</PageHead>
      {shared.error && !shared.data && <p className="error" role="alert">{shared.error}</p>}
      {!shared.data && !shared.error && <p className="muted">Loading…</p>}
      {shared.data && !items.length && <p className="muted">{shared.data.olderServer ? 'Sharing comes with the church server’s next update. ' : 'Nothing has been shared with you yet. '}Preparing services needs the “Service slides” permission; ask your church’s administrator.</p>}
      {items.length > 0 && <ul className="songs">{items.map(item => <li key={item.syncId} className="show-list__item">
        <Link to={`/${encodeURIComponent(item.syncId)}/view`}><strong>{item.title || (item.purpose === 'sermon' ? 'Sermon slides' : 'Service')}</strong>
          <span className="muted">{[item.purpose === 'sermon' && 'Sermon slides', day(item.serviceDate), ROLE_LABEL[item.role]].filter(Boolean).join(' · ')}</span></Link>
        {item.role === 'editor' && <Link className="button show-list__edit" to={servicePath(item.syncId, 'edit')} aria-label={`Edit ${item.title || 'service'}`}>Edit</Link>}
        <RowMenu label={`More for ${item.title || 'this service'}`}>
          {item.role === 'editor' && <button type="button" role="menuitem" onClick={() => setSharing({ syncId: item.syncId, title: item.title, planner: false })}>Share…</button>}
          <ExportItems onPick={(kind, label) => transfer.exportIt(item.syncId, kind, `${item.title || 'the service'} as ${label}`)} />
        </RowMenu></li>)}</ul>}
      {transfer.panel}
      {shareDialog}
    </section>
  }
  const today = localDay()
  const items = [...(saved.data?.items ?? [])].filter(item => item.status !== 'archived' && item.status !== 'cancelled')
  const upcoming = items.filter(item => (item.serviceDate || '') >= today).sort((a, b) => a.serviceDate.localeCompare(b.serviceDate))
  const past = items.filter(item => (item.serviceDate || '') < today).sort((a, b) => (b.serviceDate || '').localeCompare(a.serviceDate || ''))
  const row = item => <li key={item.syncId} className="show-list__item">
    <Link to={servicePath(item.syncId)}><strong>{item.title || 'Service'}</strong><span className="muted">{day(item.serviceDate)}{item.status === 'ready' ? ' · Ready' : ''}{item.savedHere ? ' · Not sent to the church yet' : ''}</span></Link>
    <Link className="button show-list__edit" to={servicePath(item.syncId, 'edit')} aria-label={`Edit ${item.title || 'service'}`}>Edit</Link>
    <RowMenu label={`More for ${item.title || 'this service'}`}>
      {!local && <button type="button" role="menuitem" onClick={() => setSharing({ syncId: item.syncId, title: item.title, planner: true })}>Share…</button>}
      <ExportItems onPick={(kind, label) => transfer.exportIt(item.syncId, kind, `${item.title || 'the service'} as ${label}`)} />
    </RowMenu></li>
  return <section className="stack show-list">
    <PageHead title="Services" action={!adding && <span className="show-head__actions">
      {isDesktop && hostState()?.features?.powerPoint && <Link className="button" to="/powerpoint">PowerPoint</Link>}
      <ImportButton onFile={transfer.importIt} disabled={transfer.busy} />
      <button type="button" className="button button--primary" onClick={() => setAdding(true)}>New service</button></span>}>
      {isDesktop ? 'Prepare a service, then show it on the TVs. Everything is kept on this computer.' : 'Prepare and present a service from this phone, tablet or computer, and mark the slides as you go.'}</PageHead>
    {adding && <NewService onCancel={() => setAdding(false)} />}
    {transfer.panel}
    {shareDialog}
    {saved.data?.offline && <p className="muted" role="status">The church server can’t be reached. These are the services kept on this computer; changes are sent when it can be reached.</p>}
    {church?.id === THIS_BROWSER && <p className="muted show-list__note" role="note">These services are kept in this browser only. To keep one safe, or open it in the desktop app, save it as a .libreshow file from its ⋯ menu. Import opens a .libreshow file here.</p>}
    {saved.error && !saved.data && <p className="error" role="alert">{saved.error}</p>}
    {!saved.data && !saved.error && <p className="muted">Loading…</p>}
    {upcoming.length > 0 && <><h2>Coming up</h2><ul className="songs">{upcoming.map(row)}</ul></>}
    {past.length > 0 && <><h2>Earlier</h2><ul className="songs">{past.slice(0, 12).map(row)}</ul></>}
    {saved.data && !items.length && <p className="muted">{isDesktop || local ? 'No services yet. Make one with New service.' : 'No services yet. Plan one in the church workspace.'}</p>}
  </section>
}
