import { useEffect, useRef, useState } from 'react'
import { failureText } from '../lib/toast.js'
import { changeMedia, listMedia, mediaPreview, mediaSections, pairLabel } from './media.js'
import RowMenu from './RowMenu.jsx'

const ACCEPT = { all: 'image/png,image/jpeg,image/webp,video/mp4,video/webm', image: 'image/png,image/jpeg,image/webp', video: 'video/mp4,video/webm' }
const KINDS = [['all', 'All'], ['image', 'Pictures'], ['video', 'Videos']]

/**
 * Media: every picture and video the church's services have shown, kept at the top, not used yet,
 * then by the service that last showed each one. Pick one, upload (or drop) new ones, and, for
 * planners, keep one at the top, rename it or hide it. On a church server without Media yet,
 * `fallback` shows instead.
 */
export default function MediaLibrary({ kind: fixed = null, screen, busy, uploading, manage = true, version = 0, title, hint, pickLabel = 'Add', onPick, onFiles, onError, fallback = null }) {
  // undefined while loading; null when the church server has no Media yet.
  const [library, setLibrary] = useState(undefined)
  const [search, setSearch] = useState('')
  const [kind, setKind] = useState(fixed || 'all')
  const [hidden, setHidden] = useState(null)
  const [renaming, setRenaming] = useState(null)
  const [working, setWorking] = useState(false)
  const [over, setOver] = useState(false)
  const depth = useRef(0)
  const input = useRef(null)
  useEffect(() => {
    let live = true
    listMedia({ fresh: version > 0 }).then(found => { if (live) setLibrary(found) }, reason => { if (live) { setLibrary({ items: [], hidden: 0 }); onError(failureText(reason)) } })
    return () => { live = false }
  }, [version]) // eslint-disable-line react-hooks/exhaustive-deps
  if (library === null) return fallback

  const work = async (item, changes) => {
    setWorking(true); onError('')
    try {
      setLibrary(await changeMedia(item.key, changes)); setRenaming(null)
      if (hidden) setHidden((await listMedia({ hidden: true }))?.items || [])
    } catch (reason) { onError(failureText(reason)) } finally { setWorking(false) }
  }
  const showHidden = async () => {
    if (hidden) { setHidden(null); return }
    try { setHidden((await listMedia({ hidden: true }))?.items || []) } catch (reason) { onError(failureText(reason)) }
  }
  const accept = ACCEPT[fixed || 'all']
  const take = list => {
    const files = [...(list || [])].filter(file => accept.split(',').includes(file.type))
    if (files.length && !busy) onFiles(files)
    else if (list?.length && !files.length) onError(fixed === 'video' ? 'Choose an MP4 or WebM video.' : fixed === 'image' ? 'Choose a PNG, JPEG or WebP picture.' : 'Choose pictures (PNG, JPEG, WebP) or videos (MP4, WebM).')
  }
  const sections = library ? mediaSections(library.items, { search, kind }) : []
  const tile = (item, inHidden = false) => <MediaTile key={item.key} item={item} screen={screen} busy={busy || working} manage={manage} pickLabel={pickLabel} hiddenView={inHidden}
    renaming={renaming === item.key} onRename={() => setRenaming(item.key)} onCancelRename={() => setRenaming(null)}
    onPick={() => onPick(item)} onChange={changes => work(item, changes)} />
  return <div className={`show-media${over ? ' show-media--over' : ''}`}
    onDragEnter={event => { event.preventDefault(); depth.current += 1; setOver(true) }}
    onDragOver={event => event.preventDefault()}
    onDragLeave={() => { depth.current -= 1; if (depth.current <= 0) { depth.current = 0; setOver(false) } }}
    onDrop={event => { event.preventDefault(); depth.current = 0; setOver(false); take(event.dataTransfer?.files) }}>
    <div className="show-media__head">
      {title && <div className="show-media__title"><h2 className="show-add__heading">{title}</h2>{hint && <p className="muted">{hint}</p>}</div>}
      <button type="button" className="button button--primary" disabled={busy} onClick={() => { input.current.value = ''; input.current.click() }}>{uploading ? 'Uploading…' : 'Upload…'}</button>
      <input ref={input} type="file" accept={accept} multiple hidden onChange={event => take(event.target.files)} />
    </div>
    <div className="show-media__find">
      <input type="search" className="show-media__search" placeholder="Search by name" aria-label="Search Media" value={search} onChange={event => setSearch(event.target.value)} />
      {!fixed && <div className="show__screens" role="group" aria-label="Show">
        {KINDS.map(([key, label]) => <button key={key} type="button" aria-pressed={kind === key} onClick={() => setKind(key)}>{label}</button>)}
      </div>}
    </div>
    {library === undefined ? <p className="muted">Loading…</p>
      : !library.items.length ? <p className="muted">No pictures or videos yet. Upload some, or drop them here.</p>
      : !sections.length ? <p className="muted">Nothing in Media {search.trim() ? 'has that name' : `is a ${kind === 'video' ? 'video' : 'picture'}`}.</p>
      : sections.map(section => <section key={section.key} className="show-media__section" aria-label={section.title}>
        <h3 className="show-media__heading">{section.title}</h3>
        <ul className="show-media__grid">{section.items.map(item => tile(item))}</ul>
      </section>)}
    {hidden && <section className="show-media__section" aria-label="Hidden from Media">
      <h3 className="show-media__heading">Hidden from Media</h3>
      {hidden.length ? <ul className="show-media__grid">{hidden.map(item => tile(item, true))}</ul> : <p className="muted">None now.</p>}
    </section>}
    <p className="muted show-media__tip">
      {over ? 'Drop them to upload.' : 'Drop pictures or videos anywhere here to upload them.'}
      {library?.items.some(item => pairLabel(item)) ? ' “EN · RU” is a picture made in each language: each screen shows its own.' : ''}
      {manage && library?.hidden > 0 && <> <button type="button" className="show-add__link" onClick={showHidden}>{hidden ? 'Done with hidden ones' : `${library.hidden} hidden · Show them`}</button></>}
    </p>
  </div>
}

/** One picture or video: its preview (once it scrolls into view), name and how often it was used. */
function MediaTile({ item, screen, busy, manage, pickLabel, hiddenView, renaming, onRename, onCancelRename, onPick, onChange }) {
  const record = item.assets?.[screen] || item.assets?.['*'] || Object.values(item.assets || {})[0]
  const [src, setSrc] = useState(null)
  const [seen, setSeen] = useState(false)
  const box = useRef(null)
  useEffect(() => {
    if (seen || !box.current) return undefined
    if (typeof IntersectionObserver === 'undefined') { setSeen(true); return undefined }
    const watch = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) setSeen(true) }, { rootMargin: '200px' })
    watch.observe(box.current)
    return () => watch.disconnect()
  }, [seen])
  useEffect(() => {
    if (!seen) return undefined
    let live = true
    mediaPreview(record).then(url => { if (live) setSrc(url) })
    return () => { live = false }
  }, [seen, record?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const pair = pairLabel(item)
  const name = item.title || (item.kind === 'video' ? 'Video' : 'Picture')
  return <li ref={box} className="show-media__item">
    <button type="button" className="show-media__pick" disabled={busy || hiddenView} aria-label={`${pickLabel} “${name}”`} onClick={onPick}>
      <span className="show-media__thumb">
        {item.kind === 'video' ? <svg className="show-media__video" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="m10 8.5 5 3.5-5 3.5z" /></svg>
          : src && <img src={src} alt="" />}
        {pair && <span className="show-media__pair">{pair}</span>}
      </span>
      <strong>{name}</strong>
      <small className="muted">{item.kind === 'video' ? 'Video · ' : ''}{item.uses ? `Used in ${item.uses} ${item.uses === 1 ? 'service' : 'services'}` : 'Not used yet'}</small>
    </button>
    {renaming && <form className="show-add__rename" onSubmit={event => { event.preventDefault()
      const title = new FormData(event.currentTarget).get('title').trim()
      if (title !== item.title) onChange({ title }); else onCancelRename() }}>
      <label className="field"><span>Name</span><input name="title" autoFocus defaultValue={item.title} maxLength={200} /></label>
      <div className="editor__actions"><button type="submit" className="button button--primary" disabled={busy}>Rename</button>
        <button type="button" className="button" onClick={onCancelRename}>Cancel</button></div>
    </form>}
    {manage && <RowMenu label={`More for “${name}”`}>
      {hiddenView ? <button type="button" role="menuitem" onClick={() => onChange({ hidden: false })}>Show in Media again</button> : <>
        <button type="button" role="menuitem" onClick={() => onChange({ pinned: !item.pinned })}>{item.pinned ? 'Take off the top' : 'Keep at the top'}</button>
        <button type="button" role="menuitem" onClick={onRename}>Rename…</button>
        <button type="button" role="menuitem" className="show-menu__danger" onClick={() => {
          if (window.confirm(item.uses ? `Hide “${name}” from Media? Services that use it keep it.` : `Remove “${name}” from Media? No service uses it yet.`)) onChange({ hidden: true })
        }}>{item.uses ? 'Hide from Media…' : 'Remove from Media…'}</button>
      </>}
    </RowMenu>}
  </li>
}

/** Choosing a picture (or video) for a slide from Media, or uploading a new one: a page over the editor. */
export function MediaPicker({ kind = 'image', where, screen, scope, screenLabel, busy, uploading, manage, version, onScope, onPick, onFiles, onClose }) {
  const [error, setError] = useState('')
  useEffect(() => {
    const keys = event => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  }, [onClose])
  return <div className="show-add show-media-picker" role="dialog" aria-modal="true" aria-label={kind === 'video' ? 'Choose a video' : 'Choose a picture'}>
    <header className="show__bar show-add__bar">
      <button type="button" className="button" onClick={onClose}>Cancel</button>
      <div className="show__title"><strong>{kind === 'video' ? 'Choose a video' : 'Choose a picture'}</strong>{where && <small>{where}</small>}</div>
    </header>
    <div className="show-media-picker__body">
      {scope && <div className="show-media-picker__scope">
        <span className="muted">Put it on</span>
        <div className="show__screens" role="group" aria-label="Which screens">
          <button type="button" aria-pressed={scope === 'all'} onClick={() => onScope('all')}>Every screen</button>
          <button type="button" aria-pressed={scope === 'one'} onClick={() => onScope('one')}>Only the {screenLabel} screen</button>
        </div>
        <small className="muted">For a picture in each language, choose one for each screen. One marked EN · RU puts each language’s own on its screen.</small>
      </div>}
      {error && <p className="error" role="alert">{error}</p>}
      <MediaLibrary kind={kind} screen={screen} busy={busy} uploading={uploading} manage={manage} version={version} pickLabel="Use"
        onPick={onPick} onFiles={onFiles} onError={setError} />
    </div>
  </div>
}
