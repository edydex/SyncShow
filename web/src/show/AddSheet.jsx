import { useEffect, useMemo, useRef, useState } from 'react'
import { churchApi } from '../lib/church.js'
import { useProfile } from '../lib/profile.js'
import { failureText } from '../lib/toast.js'
import { borrowAssets } from './core.js'
import { addPassage, addPreparedSermon, addSection, addSlide, addSong, changeTemplate, createSong, deckFor, insertTemplate, listPreparedSermons, listTemplates, moveToPlace,
  passageChoices, passageName, removeTemplate, templateProject, templateVerses, withWeekVerse } from './editing.js'
import MediaLibrary from './MediaLibrary.jsx'
import RowMenu from './RowMenu.jsx'
import SlideView from './SlideView.jsx'
import { songForm } from './library.js'

// What can be added, by kind, as in the church workspace.
const CATEGORIES = [['sermon', 'Sermon', 'Title, points, quotes, verses'], ['song', 'Song', 'From the song library'], ['passage', 'Bible', 'A reading in each language'],
  ['templates', 'Templates', 'Your church’s ready-made slides'], ['media', 'Media', 'Your pictures and videos'], ['other', 'Free-form', 'Text, pictures and shapes anywhere']]
const SERMON_SLIDES = [['title', 'Sermon title', 'The sermon’s name; a picture can go behind it'], ['point', 'Main point', 'The next point of the outline'],
  ['quote', 'Quote or text', 'Words on their own, with a source if you like'], ['verses', 'Bible passage', 'Verses as part of the sermon, in each language']]
// A template holds sermon, picture, free-form and blank slides: songs and readings come from their libraries.
const IN_TEMPLATES = ['sermon', 'media', 'other']
const ADDED_NOTE = { other: 'Add text, pictures and shapes, and place them anywhere.', blank: '', title: '' }

/**
 * Adding after the chosen slide (or into the chosen section): a sermon slide or a prepared sermon,
 * a song (or a new one), a Bible passage, one of the church's templates, a picture or video, a blank,
 * or a section divider. While a template is being built, only what a template can hold.
 */
export default function AddSheet({ core, show, project, syncId, screen, kind, setKind, selectedId, where, chosenIds, building, manage, busyMedia, mediaReady, mediaVersion, onMedia, onFiles, onPicture, onVideo, onBuild, onAdded, onError, onClose }) {
  const [busy, setBusy] = useState(false)
  // Verses inside the sermon: chosen from the Sermon cards, added without a reading's title or blank.
  const [verses, setVerses] = useState(false)
  const run = async work => {
    setBusy(true); onError('')
    try { await work() } catch (reason) { onError(failureText(reason)) } finally { setBusy(false) }
  }
  const add = key => run(async () => onAdded(addSlide(core, project, key, selectedId), ADDED_NOTE[key] ?? 'Type the words for each language on the slide.', key))
  // A page of its own, over the editor: Escape or Cancel goes back without adding anything.
  useEffect(() => {
    const keys = event => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  }, [onClose])
  return <div className="show-add" role="dialog" aria-modal="true" aria-label="Add a slide">
    <header className="show__bar show-add__bar">
      <button type="button" className="button" onClick={onClose}>Cancel</button>
      <div className="show__title"><strong>Add a slide</strong>{where && <small>{where}</small>}</div>
    </header>
    <div className="show-add__body">
      <div className="show-add__kinds" role="tablist" aria-label="Kind of slide">
        {CATEGORIES.filter(([key]) => !building || IN_TEMPLATES.includes(key)).map(([key, label, hint]) => <button key={key} type="button" role="tab" aria-selected={kind === key} className="show-add__kind" onClick={() => { setKind(key); setVerses(false) }}>
          <KindMark kind={key} /><span className="show-add__kind-text"><span>{label}</span><small>{hint}</small></span></button>)}
      </div>
      <div className="show-add__extras">
        <button type="button" className="show-add__blank" disabled={busy} onClick={() => add('blank')}>Blank slide</button>
        {!building && <button type="button" className="show-add__blank" aria-pressed={kind === 'section'} onClick={() => setKind('section')}>Section divider</button>}
      </div>
      <div className="show-add__pane" role="tabpanel">
        {kind === 'sermon' && !verses && <>
          <ul className="show-add__cards">
            {SERMON_SLIDES.map(([key, label, hint]) => <li key={key}><button type="button" className="show-add__card" disabled={busy} aria-label={label} onClick={() => key === 'verses' ? setVerses(true) : add(key)}>
              <SlideSketch kind={key} /><strong>{label}</strong><span className="muted">{hint}</span></button></li>)}
          </ul>
          {!building && <PreparedSermon busy={busy} onAdd={choice => run(async () => {
            const made = await addPreparedSermon(core, project, { ...choice, selectedId })
            borrowAssets(syncId, made.assets, id => `community/service-documents/${encodeURIComponent(made.from)}/assets/${encodeURIComponent(id)}`)
            onAdded(made, choice.follow ? 'Sermon added. It follows the preacher’s slides from now on: when they save, this service gets the change.' : 'The whole sermon is added, with its pictures and notes.', 'sermon')
          })} />}
        </>}
        {kind === 'sermon' && verses && <div className="stack">
          <button type="button" className="button show-add__back" onClick={() => setVerses(false)}>‹ Sermon slides</button>
          <h2 className="show-add__heading">Bible passage in the sermon</h2>
          <PassagePicker core={core} busy={busy} sermon onAdd={choice => run(async () => onAdded(await addPassage(core, project, { ...choice, selectedId }), ''))} />
        </div>}
        {kind === 'song' && <SongPicker busy={busy} onPick={songId => run(async () => {
          const made = await addSong(core, project, songId, selectedId)
          onAdded(made, made.unaligned ? 'Added. One translation doesn’t follow the same verses, so its screen shows the main language for now.' : '')
        })} onCreate={form => run(async () => {
          const made = await addSong(core, project, await createSong(form), selectedId)
          onAdded(made, 'The song is saved in the song library and added here.')
        })} />}
        {kind === 'other' && <div className="show-add__picture">
          <SlideSketch kind="other" />
          <p>Text, pictures and shapes (a brace, a circle) placed anywhere on the slide, each language on its own.</p>
          <button type="button" className="button button--primary" disabled={busy} onClick={() => add('other')}>Add a free-form slide</button>
        </div>}
        {kind === 'passage' && <PassagePicker core={core} busy={busy} onAdd={choice => run(async () => onAdded(await addPassage(core, project, { ...choice, selectedId }), ''))} />}
        {kind === 'templates' && <TemplatesPane core={core} show={show} screen={screen} busy={busy} manage={manage} onBuild={onBuild} onError={onError}
          onInsert={(template, verse) => run(async () => {
            let made = insertTemplate(core, project, template, selectedId)
            borrowAssets(syncId, made.assets, id => `community/service-documents/library/slides/${encodeURIComponent(template.id)}/assets/${encodeURIComponent(id)}`)
            // This week's verse in place of the one saved with the template.
            if (verse) {
              const swapped = await withWeekVerse(core, made.project, made.itemIds[verse.index], verse.choice, verse.index ? made.itemIds[verse.index - 1] : selectedId)
              made = { ...made, project: swapped.project }
            }
            onAdded(made, made.empty ? 'Type this week’s words on the slide.' : '')
          })} />}
        {kind === 'media' && (() => {
          // A church server without Media yet: a picture or a video from this device.
          const plain = <MediaPane busy={busy || busyMedia} uploading={busyMedia} onPicture={onPicture} onVideo={onVideo} onTemplates={building ? null : () => setKind('templates')} />
          return mediaReady === false ? plain : <MediaLibrary title="Media" hint="Every picture and video your services have used. Pick one to add it."
            screen={screen} busy={busy || busyMedia} uploading={busyMedia} manage={manage} version={mediaVersion} onPick={onMedia} onFiles={onFiles} onError={onError} fallback={plain} />
        })()}
        {kind === 'section' && <SectionForm busy={busy} chosen={chosenIds.length} onAdd={(name, gather) => run(async () => {
          const made = addSection(core, project, name, selectedId)
          const filled = gather ? { ...made, project: moveToPlace(core, made.project, chosenIds, { parentId: made.id, index: 0 }).project } : made
          onAdded(filled, gather ? '' : 'Add slides to this section, or drag slides onto its heading in the list.', 'section')
        })} />}
      </div>
    </div>
  </div>
}

/** A small line mark for each kind of slide. */
function KindMark({ kind }) {
  const path = { sermon: 'M5 5h14M5 10h10M5 15h14M5 20h8', song: 'M9 18V6l10-2v12M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm10-2a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
    passage: 'M4 5c3-1 6-1 8 1 2-2 5-2 8-1v14c-3-1-6-1-8 1-2-2-5-2-8-1V5Zm8 1v14', templates: 'M4 4h16v16H4zM4 9h16M9 9v11', media: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9h.01', video: 'M3 5h18v14H3zM10 9l5 3-5 3z',
    other: 'M4 4h7v7H4zM17.5 4a3.5 3.5 0 1 1 0 7 3.5 3.5 0 1 1 0-7ZM7.5 14 11 20H4ZM14 14h6v6h-6z' }[kind]
  return <svg className="show-add__mark" viewBox="0 0 24 24" aria-hidden="true"><path d={path} /></svg>
}

/** What each kind of slide looks like, drawn small (sample words, not the service’s). */
function SlideSketch({ kind }) {
  return <div className={`show-add__sketch show-add__sketch--${kind}`} aria-hidden="true"><div className="show-add__slide">
    {kind === 'title' && <><b>Walk in the light</b><span>1 John 1:5–7</span></>}
    {kind === 'point' && <><b>From darkness to light</b><span>I. Walk in the light</span><span className="show-add__indent">A. Know the truth</span></>}
    {kind === 'quote' && <><b>I. Walk in the light</b><span>“The truth will set you free.”</span><span className="show-add__source">John 8:32</span></>}
    {kind === 'verses' && <><b>I. Walk in the light</b><span><b className="show-add__ref">1 John 1:5</b> God is light, and in Him there is no darkness at all.</span></>}
    {kind === 'other' && <><span className="show-add__free">Your text</span>
      <svg viewBox="0 0 160 90" preserveAspectRatio="none"><path d="M112 24c10 0 10 4 10 14v4c0 4 6 6 12 6-6 0-12 2-12 6v4c0 10 0 14-10 14" /><circle cx="140" cy="62" r="12" /></svg></>}
    {kind === 'picture' && <svg viewBox="0 0 160 90"><path d="M0 70 45 38l30 22 25-16 60 34v12H0Z" /><circle cx="118" cy="24" r="9" /></svg>}
  </div></div>
}

/** A sermon prepared under Sermons, added whole; it can keep following the preacher’s slides. */
function PreparedSermon({ busy, onAdd }) {
  const [sermons, setSermons] = useState(null)
  const [choice, setChoice] = useState('')
  const [follow, setFollow] = useState(true)
  useEffect(() => { listPreparedSermons().then(found => { setSermons(found); setChoice(found[0]?.syncId || '') }, () => setSermons([])) }, [])
  if (!sermons?.length) return null
  return <section className="show-add__more" aria-labelledby="prepared-sermon">
    <h2 id="prepared-sermon" className="show-add__heading">Or a prepared sermon</h2>
    <p className="muted">All of its slides, pictures and notes, as a sermon of its own in this service.</p>
    <label className="field"><span>Sermon</span>
      <select aria-label="Prepared sermon" value={choice} onChange={event => setChoice(event.target.value)}>
        {sermons.map(sermon => <option key={sermon.syncId} value={sermon.syncId}>{[sermon.serviceDate, sermon.title || 'Untitled', sermon.preacher?.name || sermon.speaker].filter(Boolean).join(' · ')}</option>)}
      </select></label>
    <label className="editor__check"><input type="checkbox" checked={follow} onChange={event => setFollow(event.target.checked)} /> Keep it updated from the preacher’s slides</label>
    <p className="muted show-add__hint">{follow ? 'When the preacher saves the sermon’s slides, this sermon section changes too; the rest of the service stays as it is.' : 'A copy: later changes to the sermon don’t reach this service.'}</p>
    <button type="button" className="button button--primary" disabled={busy || !choice} onClick={() => onAdd({ syncId: choice, follow })}>{busy ? 'Adding…' : 'Add the whole sermon'}</button>
  </section>
}

/** The church's songs, by title in either language, and a new song when none fits. */
function SongPicker({ busy, onPick, onCreate }) {
  const [songs, setSongs] = useState(null)
  const [search, setSearch] = useState('')
  const [creating, setCreating] = useState(null)
  const { profile } = useProfile()
  const maySave = (profile?.permissions || []).includes('songs')
  useEffect(() => { churchApi('community/service-documents/library/songs').then(result => setSongs(result.items), () => setSongs([])) }, [])
  const words = search.trim().toLowerCase()
  const shown = (songs || []).filter(song => !words || `${song.title} ${song.russianTitle || ''}`.toLowerCase().includes(words)).slice(0, 40)
  if (creating) return <SongCreator busy={busy} start={creating} onBack={() => setCreating(null)} onSave={onCreate} />
  const typed = search.trim().slice(0, 200)
  return <>
    <label className="field"><span className="sr-only">Find a song</span><input type="search" autoFocus placeholder="Find a song, in English or Russian" value={search} onChange={event => setSearch(event.target.value)} /></label>
    {songs === null ? <p className="muted">Loading the song library…</p> : <ul className="show-edit__songs">
      {shown.map(song => <li key={song.syncId}><button type="button" disabled={busy} onClick={() => onPick(song.syncId)}>
        <span className="show-add__song"><strong>{song.title}</strong><Languages song={song} /></span>
        {song.russianTitle && song.russianTitle !== song.title && <span className="muted">{song.russianTitle}</span>}</button></li>)}
      {!shown.length && <li className="muted">{songs.length ? 'No song matches.' : 'The song library is empty.'}</li>}
      {maySave && <li><button type="button" className="show-add__create" disabled={busy} onClick={() => setCreating(/[а-яё]/i.test(typed) ? { russianTitle: typed } : { title: typed })}>
        <strong>+ {typed ? `Create “${typed}”` : 'Create a song'}</strong><span className="muted">Saved in the song library, then added here.</span></button></li>}
    </ul>}
  </>
}

/** The languages a library song has words in. */
function Languages({ song }) {
  const languages = [...new Set((song.previewSections || []).map(section => section.language).filter(Boolean))]
  return languages.length ? <span className="show-add__languages" aria-label={`Words in ${languages.map(code => ({ en: 'English', ru: 'Russian' }[code] || code)).join(' and ')}`}>
    {languages.map(code => <small key={code}>{code.toUpperCase()}</small>)}</span> : null
}

/** A new song for the library: its titles and words (blank lines separate slides). Everything else waits for the Songs page. */
function SongCreator({ busy, start, onBack, onSave }) {
  const [form, setForm] = useState(() => ({ ...songForm(), ...start }))
  const set = change => setForm(value => ({ ...value, ...change }))
  const ready = form.title.trim() && (form.lyrics.trim() || form.russianLyrics.trim())
  return <form className="stack show-add__song-form" onSubmit={event => { event.preventDefault(); if (ready) onSave(form) }}>
    <button type="button" className="button show-add__back" onClick={onBack}>‹ Songs</button>
    <h2 className="show-add__heading">New song</h2>
    <div className="editor__row">
      <label className="field"><span>Russian title</span><input value={form.russianTitle} autoFocus={Boolean(form.russianTitle)} onChange={event => set({ russianTitle: event.target.value })} /></label>
      <label className="field"><span>English title</span><input value={form.title} required autoFocus={!form.russianTitle} placeholder="Needed, even for a song sung only in Russian" onChange={event => set({ title: event.target.value })} /></label>
    </div>
    <p className="muted show-add__hint">Blank lines separate slides. Write <b>Chorus</b> (or <b>Припев</b>) on its own line above the chorus; to sing it again later, write the word on its own.</p>
    <div className="editor__row">
      <label className="field"><span>Russian words</span><textarea rows={8} value={form.russianLyrics} placeholder="Куплет 1…" onChange={event => set({ russianLyrics: event.target.value })} /></label>
      <label className="field"><span>English words</span><textarea rows={8} value={form.lyrics} placeholder="Verse 1…" onChange={event => set({ lyrics: event.target.value })} /></label>
    </div>
    <label className="field"><span>Main language in services</span><select aria-label="Main language in services" value={form.defaultSongLanguage} onChange={event => set({ defaultSongLanguage: event.target.value })}>
      <option value="ru">Russian</option><option value="en">English</option></select></label>
    <p className="muted show-add__hint">Authors, categories, chords and rights can be added later on the Songs page.</p>
    <button type="submit" className="button button--primary" disabled={busy || !ready}>{busy ? 'Saving…' : 'Save the song and add it'}</button>
  </form>
}

/**
 * A Bible passage: typed as people write it ("John 3:16-18", "1 chr 3 7-10", "John 8:31-32,44"), or
 * chosen by book, chapter and verses. A reading gets a title (centered, or the pre-sermon look).
 */
function PassagePicker({ core, busy, onAdd, sermon: inSermon = false, editions: preset = null, submit = '' }) {
  const [catalog, setCatalog] = useState(null)
  const [typed, setTyped] = useState('')
  const [picked, setPicked] = useState('')
  const [manual, setManual] = useState(null)
  const [english, setEnglish] = useState('')
  const [russian, setRussian] = useState('')
  const [sermon, setSermon] = useState(inSermon)
  const [readingTemplate, setReadingTemplate] = useState('centered')
  useEffect(() => {
    churchApi('community/service-documents/library/bible-passage').then(result => {
      setCatalog(result)
      const first = language => result.translations.find(edition => edition.language === language)?.id || result.translations[0]?.id || ''
      // A template's verse keeps the editions it was saved with, where the church still has them.
      const known = id => result.translations.some(edition => edition.id === id) ? id : ''
      setEnglish(value => value || known(preset?.english) || first('en')); setRussian(value => value || known(preset?.russian) || first('ru'))
    }, () => setCatalog({ translations: [], books: [] }))
  }, [])
  const choices = useMemo(() => catalog ? passageChoices(core, catalog, typed) : [], [core, catalog, typed])
  if (!catalog) return <p className="muted">Loading the Bible list…</p>
  const usable = choices.filter(choice => !choice.invalidReason)
  const book = catalog.books.find(entry => entry.id === manual?.bookId)
  // Chosen by hand: checked as typed (a half-typed number is left alone).
  const manualProblem = !manual ? '' : !(manual.chapter >= 1) || (book?.chapters && manual.chapter > book.chapters) ? `Choose a chapter from 1 to ${book?.chapters || 150}.`
    : !(manual.startVerse >= 1) ? 'Choose the first verse.' : !(manual.endVerse >= manual.startVerse) ? 'The last verse comes before the first.' : ''
  // One meaning, or the book chosen from several: that passage. Book and verses chosen by hand win.
  const resolved = manual ? manualProblem ? null : manual : (usable.length === 1 && choices.length === 1 ? usable[0] : usable.find(choice => choice.book === picked)) || null
  const status = manual ? manualProblem || passageName(manual) : resolved ? passageName(resolved) : !typed.trim() ? 'For example John 3:16-18, 1 chr 3 7-10 or John 8:31-32,44.'
    : choices.length > 1 ? 'Which book did you mean?' : choices[0]?.invalidReason || 'Type a book, chapter and verses, for example John 3:16.'
  const problem = manual ? Boolean(manualProblem) : !resolved && typed.trim() && choices.length <= 1
  const editions = language => catalog.translations.filter(edition => !edition.language || edition.language === language)
  const setManualPart = change => setManual(value => {
    const next = { ...value, ...change, verseNumbers: undefined }
    next.book = catalog.books.find(entry => entry.id === next.bookId)?.name || ''
    // A later first verse moves the last one along; the last verse itself is never changed while typed.
    if (change.startVerse !== undefined && !(next.endVerse >= next.startVerse)) next.endVerse = next.startVerse
    return next
  })
  const openManual = open => {
    if (!open) { setManual(null); return }
    const from = resolved || { bookId: catalog.books[0]?.id, book: catalog.books[0]?.name, chapter: 1, startVerse: 1, endVerse: 1 }
    setManual({ ...from, verseNumbers: undefined })
  }
  return <form className="stack" onSubmit={event => { event.preventDefault(); if (resolved) onAdd({ passage: resolved, catalog, english, russian, sermon, readingTemplate }) }}>
    <label className="field"><span>Passage</span>
      <input autoFocus value={typed} placeholder="John 3:16-18" autoComplete="off" aria-describedby="passage-status"
        onChange={event => { setTyped(event.target.value); setPicked(''); setManual(null) }} /></label>
    <p id="passage-status" className={`show-add__status${problem ? ' show-add__status--problem' : ''}`} role="status">{status}</p>
    {!manual && !resolved && choices.length > 1 && <div className="show-add__books" role="group" aria-label="Books">
      {choices.map(choice => <button key={choice.book} type="button" className="button" disabled={Boolean(choice.invalidReason)} title={choice.invalidReason || undefined}
        onClick={() => setPicked(choice.book)}>{choice.book}</button>)}</div>}
    <details className="show-add__manual" open={Boolean(manual)} onToggle={event => { if (event.currentTarget.open !== Boolean(manual)) openManual(event.currentTarget.open) }}>
      <summary>Choose the book and verses</summary>
      {manual && <div className="show-add__verses">
        <label className="field"><span>Book</span><select aria-label="Book" value={manual.bookId} onChange={event => {
          const chapters = catalog.books.find(entry => entry.id === event.target.value)?.chapters || 1
          setManualPart({ bookId: event.target.value, chapter: Math.min(manual.chapter, chapters) })
        }}>{catalog.books.map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</select></label>
        <label className="field"><span>Chapter</span><input type="number" inputMode="numeric" min="1" max={book?.chapters || 200} value={manual.chapter || ''} onChange={event => setManualPart({ chapter: Number(event.target.value) })} /></label>
        <label className="field"><span>From verse</span><input type="number" inputMode="numeric" min="1" max="999" value={manual.startVerse || ''} onChange={event => setManualPart({ startVerse: Number(event.target.value) })} /></label>
        <label className="field"><span>To verse</span><input type="number" inputMode="numeric" min="1" max="999" value={manual.endVerse || ''} onChange={event => setManualPart({ endVerse: Number(event.target.value) })} /></label>
      </div>}
    </details>
    <div className="editor__row">
      <label className="field"><span>English</span><select aria-label="English translation" value={english} onChange={event => setEnglish(event.target.value)}>
        {editions('en').map(edition => <option key={edition.id} value={edition.id}>{edition.name || edition.id}</option>)}</select></label>
      <label className="field"><span>Русский</span><select aria-label="Russian translation" value={russian} onChange={event => setRussian(event.target.value)}>
        {editions('ru').map(edition => <option key={edition.id} value={edition.id}>{edition.name || edition.id}</option>)}</select></label>
    </div>
    {!inSermon && <label className="editor__check"><input type="checkbox" checked={sermon} onChange={event => setSermon(event.target.checked)} /> Part of the sermon (no reading title or blank after it)</label>}
    {!sermon && <label className="field"><span>Reading title</span><select aria-label="Reading title" value={readingTemplate} onChange={event => setReadingTemplate(event.target.value)}>
      <option value="centered">Centered title</option><option value="pre-sermon">Before the sermon (passage, edition, topic)</option></select></label>}
    <button type="submit" className="button button--primary" disabled={busy || !resolved}>{busy ? 'Adding…' : submit || (inSermon ? 'Add to the sermon' : sermon ? 'Add the verses' : 'Add the reading')}</button>
  </form>
}

/**
 * The church's templates: its ready-made slides (a welcome, "Prayer of the week"), one slide or
 * several, each shown as its first slide. A template with a verse asks for this week's verse.
 */
function TemplatesPane({ core, show, screen, busy, manage, onInsert, onBuild, onError }) {
  const [templates, setTemplates] = useState(null)
  const [asking, setAsking] = useState(null)
  const [renaming, setRenaming] = useState(null)
  const [working, setWorking] = useState(false)
  useEffect(() => { listTemplates().then(setTemplates, reason => { setTemplates([]); onError(failureText(reason)) }) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const work = async task => {
    setWorking(true); onError('')
    try { setTemplates(await task()); setRenaming(null) } catch (reason) { onError(failureText(reason)) } finally { setWorking(false) }
  }
  const pick = template => {
    const verse = templateVerses(core, template)[0]
    if (verse) setAsking({ template, verse }); else onInsert(template, null)
  }
  if (asking) {
    const { template, verse } = asking
    return <div className="stack show-add__verse-step">
      <button type="button" className="button show-add__back" onClick={() => setAsking(null)}>‹ Templates</button>
      <h2 className="show-add__heading">{template.title} · this week’s verse</h2>
      <p className="muted">Last time: {verse.label || verse.reference || 'the saved verse'}. Choose this week’s verse, or keep that one.</p>
      <PassagePicker core={core} busy={busy} sermon editions={verse.editions} submit="Add with this verse" onAdd={choice => onInsert(template, { index: verse.index, choice })} />
      <button type="button" className="button" disabled={busy} onClick={() => onInsert(template, null)}>Keep {verse.reference || 'the saved verse'}</button>
    </div>
  }
  const sizeOf = template => templateProject(core, template).rootItemIds.length
  return <div className="show-add__templates">
    <div>
      <h2 className="show-add__heading">Templates</h2>
      <p className="muted">Slides your church uses again and again. Pick one to add it here.</p>
    </div>
    {templates === null ? <p className="muted">Loading…</p> : <>
      <ul className="show-add__template-list">
        {manage && <li className="show-add__template">
          <button type="button" className="show-add__template-build" disabled={busy || working} onClick={() => onBuild(null)}>
            <span className="show-add__template-plus" aria-hidden="true">+</span>
            <strong>Build a template</strong>
            <small className="muted">Make its slides on their own, outside any service</small>
          </button>
        </li>}
        {templates.map(template => <li key={template.id} className="show-add__template">
          <button type="button" className="show-add__template-pick" disabled={busy || working} aria-label={`Add “${template.title}”`} onClick={() => pick(template)}>
            <TemplatePreview core={core} show={show} template={template} screen={screen} />
            <strong>{template.title}</strong>
            <small className={template.autoStart ? 'show-add__tag' : 'muted'}>{template.autoStart ? 'Starts every new service' : sizeOf(template) === 1 ? '1 slide' : `${sizeOf(template)} slides`}</small>
          </button>
          {renaming === template.id && <form className="show-add__rename" onSubmit={event => { event.preventDefault()
            const title = new FormData(event.currentTarget).get('title').trim()
            if (title && title !== template.title) work(() => changeTemplate(template, { title })); else setRenaming(null) }}>
            <label className="field"><span>Name</span><input name="title" autoFocus defaultValue={template.title} maxLength={200} /></label>
            <div className="editor__actions"><button type="submit" className="button button--primary" disabled={working}>Rename</button>
              <button type="button" className="button" onClick={() => setRenaming(null)}>Cancel</button></div>
          </form>}
          {manage && <RowMenu label={`More for “${template.title}”`}>
            <button type="button" role="menuitem" onClick={() => onBuild(template)}>Edit…</button>
            <button type="button" role="menuitem" onClick={() => setRenaming(template.id)}>Rename…</button>
            <button type="button" role="menuitem" onClick={() => work(() => changeTemplate(template, { autoStart: !template.autoStart }))}>
              {template.autoStart ? 'Stop starting new services with it' : 'Start every new service with it'}</button>
            <button type="button" role="menuitem" className="show-menu__danger" onClick={() => {
              if (window.confirm(`Remove “${template.title}” from Templates? Services that already have it keep their copy.`)) work(() => removeTemplate(template.id))
            }}>Remove from Templates…</button>
          </RowMenu>}
        </li>)}
      </ul>
      {manage && <p className="muted">Already have the slides in a service? Choose them in the list, then <strong>Build a template from these slides…</strong> in their menu (right-click, or ⋯ under the slide).</p>}
      {!templates.length && !manage && <p className="muted">None yet. A planner can build them, such as a welcome or a weekly prayer.</p>}
    </>}
  </div>
}

/** A template's first slide, drawn as the screens show it, its pictures fetched from the template. */
function TemplatePreview({ core, show, template, screen }) {
  const deck = useMemo(() => {
    const own = templateProject(core, template)
    const made = deckFor(core, own, `template-${template.id}`)
    borrowAssets(made.syncId, Object.keys(own.assets), id => `community/service-documents/library/slides/${encodeURIComponent(template.id)}/assets/${encodeURIComponent(id)}`)
    return made
  }, [core, template])
  const shown = deck.project.channelIds.includes(screen) ? screen : deck.screens[0]
  return <span className="show-add__template-slide" aria-hidden="true">{show && deck.slides.length > 0 && <SlideView show={show} deck={deck} index={0} screen={shown} animate={false} />}</span>
}

/** A picture or a video that fills the screen, chosen or dropped here. */
function MediaPane({ busy, uploading, onPicture, onVideo, onTemplates }) {
  const kinds = [['picture', 'Picture', 'PNG, JPEG or WebP. Under the slide you choose whether it fits, fills or stretches.', 'image/png,image/jpeg,image/webp', onPicture],
    ['video', 'Video', 'MP4 or WebM, up to 250 MB. It opens paused; Right or Space plays it.', 'video/mp4,video/webm', onVideo]]
  return <div className="show-add__media">
    <div>
      <h2 className="show-add__heading">Media</h2>
      <p className="muted">A picture or a video that fills every language’s screen.</p>
    </div>
    <div className="show-add__drops">
      {kinds.map(([key, label, hint, accept, choose]) => <DropArea key={key} kind={key} label={label} hint={hint} accept={accept} busy={busy} onFile={choose} />)}
    </div>
    {uploading && <p className="muted" role="status">Uploading…</p>}
    {onTemplates && <p className="muted">Looking for saved slides like a welcome? They’re in <button type="button" className="show-add__link" onClick={onTemplates}>Templates</button> now.</p>}
  </div>
}

function DropArea({ kind, label, hint, accept, busy, onFile }) {
  const [over, setOver] = useState(false)
  const depth = useRef(0)
  const fileOf = event => [...(event.dataTransfer?.files || [])].find(file => accept.split(',').includes(file.type))
  return <div className={`show-add__drop${over ? ' show-add__drop--over' : ''}`}
    onDragEnter={event => { event.preventDefault(); depth.current += 1; setOver(true) }}
    onDragOver={event => event.preventDefault()}
    onDragLeave={() => { depth.current -= 1; if (depth.current <= 0) { depth.current = 0; setOver(false) } }}
    onDrop={event => { event.preventDefault(); depth.current = 0; setOver(false); const file = fileOf(event); if (file && !busy) onFile(file) }}>
    <KindMark kind={kind === 'video' ? 'video' : 'media'} />
    <strong>{label}</strong>
    <p className="muted">{hint}</p>
    <button type="button" className="button button--primary" disabled={busy} onClick={() => onFile(null)}>Choose a {kind}</button>
    <small className="muted">or drop it here</small>
  </div>
}

/** A section divider: a heading in the slide list (Worship, Announcements) that no screen shows. */
function SectionForm({ busy, chosen, onAdd }) {
  const [name, setName] = useState('')
  const [gather, setGather] = useState(chosen > 1)
  return <form className="stack show-add__section" onSubmit={event => { event.preventDefault(); onAdd(name, gather && chosen > 1) }}>
    <h2 className="show-add__heading">Section divider</h2>
    <p className="muted">A heading in the slide list, such as Worship or Announcements, that opens and closes like a song. It shows on no screen.</p>
    <label className="field"><span>Name</span><input autoFocus value={name} maxLength={200} placeholder="Worship" onChange={event => setName(event.target.value)} /></label>
    {chosen > 1 && <label className="editor__check"><input type="checkbox" checked={gather} onChange={event => setGather(event.target.checked)} /> Put the {chosen} chosen slides in it</label>}
    <button type="submit" className="button button--primary" disabled={busy || !name.trim()}>Add the section</button>
  </form>
}
