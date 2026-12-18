import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { cacheKey, refresh, useCached } from '../lib/cache.js'
import { failureText } from '../lib/toast.js'
import { MAX_CATEGORY_LENGTH, OLDER_SERVER_CATEGORIES, SONGS, SONG_CATEGORIES, categoryNames, listSongs, readSong, records, slideCount, songForm, songRecord } from './library.js'
import { PUBLICATION } from './SongLibraryPage.jsx'
import { SongImport } from './SongImport.jsx'

const RIGHTS = [['needs-review', 'Needs review'], ['public-domain', 'Public domain'], ['licensed', 'Covered by our church license'], ['permission-granted', 'Direct permission received'],
  ['community-translation', 'Community or oral translation'], ['mixed', 'Mixed (explain in the notes)'], ['metadata-only', 'Listing only: no words or music included']]

/** A song's categories: the church's own to tick (Communal, Choir, Solo and Youth to start), or a new one. */
function CategoryPicker({ value, known, onChange }) {
  const [adding, setAdding] = useState(null)
  const names = categoryNames([...SONG_CATEGORIES, ...known, ...value])
  const toggle = name => onChange(value.includes(name) ? value.filter(other => other !== name) : [...value, name])
  const add = () => {
    const [name] = categoryNames([adding || ''])
    const existing = name && names.find(other => other.toLowerCase() === name.toLowerCase())
    if (name && !value.includes(existing || name)) onChange([...value, existing || name])
    setAdding(null)
  }
  return <fieldset className="field show-song__categories"><legend>Category</legend>
    <div className="show-song__chips">
      {names.map(name => <button key={name} type="button" className="show-song__chip" aria-pressed={value.includes(name)} onClick={() => toggle(name)}>{name}</button>)}
      {adding === null
        ? <button type="button" className="show-song__chip show-song__chip--add" onClick={() => setAdding('')}>+ New category</button>
        : <span className="show-song__adding">
            <input autoFocus aria-label="New category" placeholder="New category" maxLength={MAX_CATEGORY_LENGTH} value={adding} onChange={event => setAdding(event.target.value)}
              onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); add() } if (event.key === 'Escape') setAdding(null) }} />
            <button type="button" className="button" onClick={add} disabled={!adding.trim()}>Add</button>
            <button type="button" className="button" onClick={() => setAdding(null)}>Cancel</button>
          </span>}
    </div>
  </fieldset>
}

/** One song: its titles and lyrics in both languages (blank lines separate slides), and the rest. */
export default function SongEditPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const [loaded, setLoaded] = useState(null)
  const [form, setForm] = useState(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [conflict, setConflict] = useState(false)
  const [message, setMessage] = useState('')
  // The categories the church's other songs use.
  const library = useCached(SONGS, listSongs, { maxAge: 10 * 60_000 })
  const known = (Array.isArray(library.data) ? library.data : []).flatMap(song => song.categories || [])

  const current = useRef(null)
  current.current = loaded
  useEffect(() => {
    setError(''); setConflict(false)
    if (!id) { setLoaded(null); setForm(songForm()); return }
    // Just saved as a new song: it is already here, and anything typed since must stay.
    if (current.current && String(current.current.id) === String(id)) return
    readSong(id).then(song => { setLoaded(song); setForm(songForm(song)) }, reason => setError(failureText(reason)))
  }, [id])
  const before = loaded ? songForm(loaded) : songForm()
  const dirty = Boolean(form) && JSON.stringify(form) !== JSON.stringify(before)
  useEffect(() => {
    const warn = event => { if (dirty) { event.preventDefault(); event.returnValue = '' } }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  const set = change => { setForm(current => ({ ...current, ...change })); setMessage('') }
  const field = (name, label, props = {}) => <label className="field"><span>{label}</span>
    <input value={form[name]} onChange={event => set({ [name]: event.target.value })} {...props} /></label>
  const lyrics = (name, label, placeholder) => <label className="field show-song__lyrics"><span>{label}</span>
    <textarea value={form[name]} placeholder={placeholder} spellCheck onChange={event => set({ [name]: event.target.value })} />
    <small className="muted">{slideCount(form[name]) === 1 ? '1 slide' : `${slideCount(form[name])} slides`}</small></label>

  const save = async ({ overwrite = false } = {}) => {
    setSaving(true); setError(''); setMessage('')
    try {
      if (!loaded) {
        const result = await records('songs?depth=0', { method: 'POST', body: songRecord(form) })
        refresh(cacheKey(SONGS), listSongs).catch(() => {})
        setLoaded(result.doc); setForm(songForm(result.doc)); setMessage('Saved. The song can now be added to services.')
        navigate(`/songs/${result.doc.id}`, { replace: true })
        return
      }
      // Someone may have changed the song elsewhere since it was opened here.
      const latest = await records(`songs/${encodeURIComponent(loaded.id)}?depth=0&select[updatedAt]=true`)
      if (!overwrite && latest.updatedAt !== loaded.updatedAt) { setConflict(true); return }
      const result = await records(`songs/${encodeURIComponent(loaded.id)}?depth=0`, { method: 'PATCH', body: songRecord(form, loaded) })
      refresh(cacheKey(SONGS), listSongs).catch(() => {})
      setLoaded(result.doc); setForm(songForm(result.doc)); setConflict(false); setMessage('Saved. Services get the new words when this song is added again.')
    } catch (reason) {
      // Church servers before categories keep only the first three.
      setError(reason.path === 'tags' ? OLDER_SERVER_CATEGORIES : failureText(reason))
    } finally { setSaving(false) }
  }
  const archive = async () => {
    if (!window.confirm('Archive this song? It leaves the library and the songbook. Services that already have it keep their copy.')) return
    setSaving(true); setError('')
    try {
      await records(`songs/${encodeURIComponent(loaded.id)}?depth=0`, { method: 'PATCH', body: { status: 'archived' } })
      await refresh(cacheKey(SONGS), listSongs).catch(() => {})
      navigate('/songs')
    } catch (reason) { setError(failureText(reason)); setSaving(false) }
  }

  if (!form) return <main className="show-song"><p className={error ? 'error' : 'muted'} role={error ? 'alert' : 'status'}>{error || 'Loading…'}</p></main>
  return <div className="show-song">
    <header className="show__bar">
      <Link to="/songs" className="show__back" aria-label="Back to songs" onClick={event => { if (dirty && !window.confirm('Leave without saving your changes?')) event.preventDefault() }}>‹</Link>
      <div className="show__title"><strong>{form.title || form.russianTitle || 'New song'}</strong><small>{!loaded ? 'Not saved yet' : dirty ? 'Not saved yet' : 'Saved'}</small></div>
      <div className="show__bar-end">
        <button type="button" className="button button--primary" onClick={() => save()} disabled={saving || (loaded && !dirty) || !form.title.trim()}>{saving ? 'Saving…' : loaded && !dirty ? 'Saved' : 'Save'}</button>
      </div>
    </header>
    <main className="show-song__body">
      {conflict && <div className="error" role="alert"><p>This song was changed elsewhere since you opened it.</p>
        <div className="editor__actions"><button type="button" className="button" onClick={() => { setLoaded(null); setForm(null); readSong(id).then(song => { setLoaded(song); setForm(songForm(song)); setConflict(false) }) }}>Open the latest version</button>
          <button type="button" className="button" onClick={() => save({ overwrite: true })}>Save mine anyway</button></div></div>}
      {error && <p className="error" role="alert">{error}</p>}
      {message && <p className="show-edit__message" role="status">{message}</p>}
      <div className="show-song__pair">
        {field('russianTitle', 'Russian title')}
        {field('title', 'English title', { required: true, placeholder: 'Needed, even for a song sung only in Russian' })}
      </div>
      <p className="muted show-song__hint">Blank lines separate slides. Write <b>Chorus</b> (or <b>Припев</b>) on its own line above the chorus; to sing it again later, write the word on its own.</p>
      <div className="show-song__pair">
        {lyrics('russianLyrics', 'Russian lyrics', 'Куплет 1…')}
        {lyrics('lyrics', 'English lyrics', 'Verse 1…')}
      </div>
      <div className="show-song__pair">
        {field('authors', 'Authors', { placeholder: 'Separate names with commas' })}
        <label className="field"><span>Publication status</span><select value={form.songbookVisibility} onChange={event => set({ songbookVisibility: event.target.value })}>
          {Object.entries(PUBLICATION).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
          <small className="muted">{{ published: 'The church website and Heritage Songs.', members: 'Signed-in members in libre.church, and anyone with the link.', unlisted: 'Only people with the link.', private: 'Only in the church workspace and services.' }[form.songbookVisibility]}</small></label>
      </div>
      <CategoryPicker value={form.tags} known={known} onChange={tags => set({ tags })} />
      <SongImport form={form} disabled={saving} onFill={values => set(values)} />
      <details className="show-song__more">
        <summary>More: main language, key, chords, source</summary>
        <div className="show-song__pair">
          <label className="field"><span>Main language in services</span><select value={form.defaultSongLanguage} onChange={event => set({ defaultSongLanguage: event.target.value })}>
            <option value="ru">Russian</option><option value="en">English</option></select></label>
          {field('key', 'Usual key')}
          {field('tempo', 'Tempo (BPM)', { type: 'number', min: 1, inputMode: 'numeric' })}
          {field('alternateTitles', 'Other titles people may search', { placeholder: 'Separate with commas' })}
          <label className="field"><span>Short description</span><textarea rows={2} value={form.description} onChange={event => set({ description: event.target.value })} /></label>
        </div>
        <div className="show-song__pair">
          <label className="field show-song__chords"><span>Russian chord sheet</span><textarea rows={8} value={form.russianChordSheet} onChange={event => set({ russianChordSheet: event.target.value })} /></label>
          <label className="field show-song__chords"><span>English chord sheet</span><textarea rows={8} value={form.chordSheet} onChange={event => set({ chordSheet: event.target.value })} /></label>
        </div>
        <div className="show-song__pair">
          <label className="field"><span>What the church knows about this version</span><select value={form.rightsStatus} onChange={event => set({ rightsStatus: event.target.value })}>
            {RIGHTS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          {field('ccliNumber', 'CCLI song number')}
          {field('copyright', 'Copyright notice')}
          {field('sourceUrl', 'Source link', { type: 'url' })}
          <label className="field"><span>Source, translator or permission notes</span><textarea rows={2} value={form.rightsNotes} onChange={event => set({ rightsNotes: event.target.value })} /></label>
        </div>
      </details>
      {loaded && <div className="show-song__end"><button type="button" className="button show-edit__delete" onClick={archive} disabled={saving}>Archive song</button></div>}
    </main>
  </div>
}
