import { useRef, useState } from 'react'

// A song's titles and lyrics read from its PowerPoint, the same way the planner's song form reads
// them: Russian and English lines sorted apart, slide order and repeats kept, nothing uploaded.
const FIELDS = ['russianTitle', 'title', 'russianLyrics', 'lyrics', 'authors', 'defaultSongLanguage']
const MAX_BYTES = 32 * 1024 * 1024
const pick = form => Object.fromEntries(FIELDS.map(name => [name, form[name]]))
const hasText = form => FIELDS.slice(0, 5).some(name => String(form[name] || '').trim())
const LANGUAGE = { ru: 'Russian', en: 'English' }

/** "Import PowerPoint" on a song: fills its titles, lyrics and authors from the file's slides. */
export function SongImport({ form, onFill, disabled }) {
  const input = useRef(null), button = useRef(null)
  const [reader, setReader] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // { inspection, firstIsTitle, applied: the fields as filled, before: as they were }
  const [found, setFound] = useState(null)
  const draft = found && reader ? reader.draftSongPptx(found.inspection, found.firstIsTitle) : null

  const fill = (state, next) => {
    const before = pick(form)
    const values = { russianTitle: next.russianTitle, title: next.title, russianLyrics: next.russianLyrics, lyrics: next.lyrics, authors: next.authors.join(', '),
      defaultSongLanguage: hasText(before) ? before.defaultSongLanguage : next.defaultSongLanguage }
    onFill(values)
    setFound({ ...state, applied: values, before })
    document.querySelector('.show-song__body')?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }
  const read = async file => {
    setBusy(true); setError(''); setFound(null)
    let module = reader
    try {
      if (file.size > MAX_BYTES) throw Object.assign(new Error('Choose a PowerPoint file smaller than 32 MB.'), { plain: true })
      module ||= await import('../../vendor/show-core/song-pptx.js')
      setReader(module)
      const inspection = await module.inspectSongPptx(new Uint8Array(await file.arrayBuffer()), file.name)
      const state = { inspection, firstIsTitle: inspection.firstSlideIsTitle }
      const next = module.draftSongPptx(inspection)
      // An empty song is filled straight away; one with words asks first.
      if (!hasText(form) && !next.unresolved.length) fill(state, next)
      else setFound(state)
    } catch (reason) {
      setError(reason?.plain || (module && reason instanceof module.SongPptxImportError) ? reason.message : 'This PowerPoint could not be read. Save it as .pptx and try again.')
    } finally { setBusy(false) }
  }
  const sortLine = (line, choice) => {
    const inspection = structuredClone(found.inspection)
    const slide = inspection.slides.find(candidate => candidate.number === line.slide)
    const at = slide.lines.findIndex(candidate => candidate.language === 'unknown' && candidate.text === line.text)
    if (choice === 'skip') slide.lines.splice(at, 1); else slide.lines[at].language = choice
    setFound({ ...found, inspection })
  }
  const unchanged = found?.applied && FIELDS.every(name => form[name] === found.applied[name])

  return <section className="show-song__import" aria-label="Import a song from PowerPoint">
    <input ref={input} type="file" hidden accept=".pptx,application/vnd.openxmlformats-officedocument.presentationml.presentation"
      onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) read(file) }} />
    <div className="show-song__import-intro">
      <button ref={button} type="button" className="button" disabled={busy || disabled} onClick={() => input.current?.click()}>{busy ? 'Reading the PowerPoint…' : 'Import PowerPoint'}</button>
      <small className="muted">Fills the titles and lyrics from a song’s slides. Russian and English are sorted apart.</small>
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    {found && draft && <div className="show-song__import-found">
      <p><strong>{found.inspection.fileName}</strong> · {draft.lyricSlides === 1 ? '1 slide of lyrics' : `${draft.lyricSlides} slides of lyrics`}</p>
      {found.applied
        ? <div className="show-song__import-done"><p role="status">The titles, lyrics and authors above are filled from it. Check them, then Save.</p>
          {unchanged && <button type="button" className="button" onClick={() => { onFill(found.before); setFound(null); button.current?.focus() }}>Undo import</button>}</div>
        : <p>{draft.unresolved.length ? 'Some text isn’t clearly Russian or English. Choose for each, then fill the song.' : 'Replace this song’s titles, lyrics and authors with the ones in this file? Its other details stay as they are.'}</p>}
      {!found.applied && draft.unresolved.length > 0 && <ul className="show-song__import-lines">
        {draft.unresolved.map((line, index) => <li key={`${line.slide}-${index}`}><span>Slide {line.slide}: {line.text}</span>
          <span className="show-song__import-choices">{['ru', 'en', 'skip'].map(choice => <button key={choice} type="button" className="button" onClick={() => sortLine(line, choice)}>{LANGUAGE[choice] || 'Leave out'}</button>)}</span></li>)}
      </ul>}
      <label className="editor__check"><input type="checkbox" checked={found.firstIsTitle} onChange={event => {
        const state = { inspection: found.inspection, firstIsTitle: event.target.checked }
        const next = reader.draftSongPptx(state.inspection, state.firstIsTitle)
        if (unchanged && !next.unresolved.length) { onFill(found.before); fill(state, next) } else setFound(state)
      }} /> The first slide is the song’s title</label>
      {draft.titleFallback && <p className="muted">No English title was found, so the original title is used as the library name. Nothing is translated.</p>}
      {(!draft.lyrics || !draft.russianLyrics) && <p className="muted">The file has lyrics in one language; the other lyrics stay empty.</p>}
      {draft.sectionLabels.length > 0 && <p className="muted">Verse and chorus headings become slide breaks: {draft.sectionLabels.join(' · ')}</p>}
      {draft.blankSlides.length > 0 && <p className="muted">Empty or picture-only slides left out: {draft.blankSlides.join(', ')}</p>}
      {draft.missingLanguages.map(item => <p key={`${item.slide}-${item.language}`} className="muted">Slide {item.slide} has no {LANGUAGE[item.language]} lyrics. Add them under its slide label before saving.</p>)}
      {!found.applied && <div className="editor__actions">
        <button type="button" className="button button--primary" disabled={!draft.title.trim() || (!draft.russianLyrics.trim() && !draft.lyrics.trim()) || draft.unresolved.length > 0}
          onClick={() => fill(found, draft)}>Fill the song</button>
        <button type="button" className="button" onClick={() => { setFound(null); button.current?.focus() }}>Cancel</button>
      </div>}
    </div>}
  </section>
}
