import { useEffect, useMemo, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { churchApi, currentChurch } from '../lib/church.js'
import { failureText } from '../lib/toast.js'
import Comments from './Comments.jsx'
import { loadShowCore, screenName, setLinkPictures } from './core.js'
import { deckFor, prepareLoaded, rowsFor, slideFields } from './editing.js'
import { servicePath } from './paths.js'
import { openLink, readComments } from './sharing.js'
import SlideView from './SlideView.jsx'

const ROLE_NOTE = { viewer: 'View only', commenter: 'Can comment', editor: 'Can edit' }
const day = value => value ? new Date(`${value}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) : ''

/**
 * A shared service to look through: through a view-only link (no sign-in), or signed in when it was
 * shared with you. Commenters and editors see the comments and can suggest changes to the words.
 */
export default function ViewPage({ link = false }) {
  const { token, syncId: routeId } = useParams()
  const [search] = useSearchParams()
  const [loaded, setLoaded] = useState(null) // { show, project, syncId, role, church }
  const [error, setError] = useState('')
  const [screen, setScreen] = useState('english')
  const [selected, setSelected] = useState(null)
  const [comments, setComments] = useState([])

  useEffect(() => {
    let live = true
    ;(async () => {
      const show = await loadShowCore()
      const opened = link ? await openLink(token, search.get('church')) : { ...(await churchApi(`community/service-documents/${encodeURIComponent(routeId)}`)), church: currentChurch() }
      const syncId = opened.serviceDocument.syncId
      if (link) setLinkPictures(syncId, opened.pictureUrl)
      const project = prepareLoaded(show.core, show.core.parseHeritageServiceDocumentSource(opened.serviceDocument.documentSource, { requireCanonical: false }).project)
      if (!live) return
      setScreen(project.channelIds.find(id => id !== 'media') || 'english')
      setLoaded({ show, project, syncId, role: opened.access?.role || 'viewer', church: opened.church })
      if (!link && ['commenter', 'editor'].includes(opened.access?.role)) setComments((await readComments(syncId)).comments)
    })().catch(reason => { if (live) setError(failureText(reason)) })
    return () => { live = false }
  }, [link, token, routeId, search])

  const core = loaded?.show.core
  const rows = useMemo(() => loaded ? rowsFor(core, loaded.project, screen).filter(row => row.cue) : [], [loaded, core, screen])
  const deck = useMemo(() => loaded ? deckFor(core, loaded.project, loaded.syncId) : null, [loaded, core])
  const index = Math.max(0, rows.findIndex(row => row.id === selected))
  const row = rows[index] || null
  const deckIndex = row && deck ? deck.slides.findIndex(slide => slide.id === row.id) : -1
  const go = to => { const next = rows[Math.max(0, Math.min(rows.length - 1, to))]; if (next) setSelected(next.id) }
  useEffect(() => {
    const keys = event => {
      if (event.target.closest?.('input, textarea, select')) return
      if (event.key === 'ArrowRight' || event.key === 'PageDown') go(index + 1)
      if (event.key === 'ArrowLeft' || event.key === 'PageUp') go(index - 1)
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  })

  if (error) return <div className="show show--message"><p className="error" role="alert">{error}</p></div>
  if (!loaded || !deck) return <div className="show show--message"><p className="muted" role="status">Opening the service…</p></div>
  const { project, role } = loaded
  const talk = role === 'commenter' || role === 'editor'
  const fields = row && talk ? slideFields(core, project, row, screen).fields.filter(field => !field.toggle && !field.hidden && typeof field.value === 'string' && (field.value || !field.placeholder)) : []
  return <div className="show-view">
    <header className="app__header">
      <span className="app__church">{loaded.church?.name || 'Shared service'}<small>libre.show</small></span>
      <span className="show-view__role">{role === 'editor' && !link ? <Link className="button" to={servicePath(loaded.syncId, 'edit')}>Edit</Link> : null}
        <span className="show-view__pill">{ROLE_NOTE[role] || 'View only'}</span></span>
    </header>
    <div className="show-view__body">
      <nav className="show-view__list" aria-label="Slides">
        <ol className="show__slides">{rows.map((item, at) => <li key={item.id}><button type="button" aria-current={at === index} onClick={() => setSelected(item.id)}>
          <span className="show__number">{item.number}</span><span>{item.title || item.kind}</span></button></li>)}</ol>
      </nav>
      <main className="show-view__main">
        <div className="show-view__top">
          <div><h1>{project.title || 'Service'}</h1><p className="muted">{day(project.serviceDate)}</p></div>
          {deck.screens.length > 1 && <div className="show__screens" role="group" aria-label="Screen">
            {deck.screens.map(which => <button key={which} type="button" aria-pressed={screen === which} onClick={() => setScreen(which)}>{screenName(which)}</button>)}
          </div>}
        </div>
        {deckIndex >= 0 ? <SlideView show={loaded.show} deck={deck} index={deckIndex} screen={screen} animate={false} /> : <p className="muted">This service has no slides yet.</p>}
        {rows.length > 0 && <div className="show-view__nav">
          <button type="button" className="button" onClick={() => go(index - 1)} disabled={index === 0}>‹ Previous</button>
          <span className="muted">{index + 1} of {rows.length}</span>
          <button type="button" className="button button--primary" onClick={() => go(index + 1)} disabled={index === rows.length - 1}>Next ›</button>
        </div>}
        {talk && <Comments syncId={loaded.syncId} role={role} comments={comments} onChange={setComments} slideTitle={row?.title}
          current={row ? { itemId: row.itemId, screen, fields } : null}
          onPick={comment => { const target = rowsFor(core, project, comment.screen || screen).find(item => item.cue && item.itemId === comment.itemId); if (comment.screen) setScreen(comment.screen); if (target) setSelected(target.id) }} />}
      </main>
    </div>
  </div>
}
