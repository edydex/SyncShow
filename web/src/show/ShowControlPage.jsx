import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { SHOW_HOME, servicePath } from './paths.js'
import qrcode from 'qrcode-generator'
import SlideView from './SlideView.jsx'
import { fetchVideosAhead, loadDeck, screenName } from './core.js'
import { COLORS, markId, marksAt, wordAt } from './marks.js'
import { openLive } from './live.js'
import { failureText } from '../lib/toast.js'
import { notesForOperator } from './editing.js'
import { sectionsOf, slideLabel, slidePart } from './parts.js'
import { armed, clock, forward, isOver, pause, play, positionOf, seek, toStart } from './video.js'
import { isDesktop } from '../lib/host.js'
import { useDesktopScreens } from './desktop/useDesktopScreens.js'

// In the desktop app the TVs are the desktop's own windows (see desktop/useDesktopScreens.js).
const ScreensSheet = lazy(() => import('./desktop/ScreensSheet.jsx'))

const TOOL_LABELS = { highlight: 'Highlight', underline: 'Underline', circle: 'Circle', pen: 'Pen', eraser: 'Eraser' }
const TOOL_ICONS = {
  highlight: 'M4 20h16M7 16l9-9 3 3-9 9H7v-3z',
  underline: 'M7 4v7a5 5 0 0 0 10 0V4M5 20h14',
  circle: 'M12 5c5 0 8.5 3 8.5 7s-3.5 7-8.5 7-8.5-3-8.5-7 3.5-6.5 7-7',
  eraser: 'M8 20h12M4.6 15.4l9.2-9.2a2 2 0 0 1 2.8 0l2.2 2.2a2 2 0 0 1 0 2.8L12 18H7.2l-2.6-2.6zM9.4 10.6l5 5',
  pen: 'M4 20c3-1 4-3 6-6s4-8 8-10M4 20l1-4',
}
const Icon = ({ d }) => <svg viewBox="0 0 24 24" aria-hidden="true"><path d={d} /></svg>

const WIDE = '(min-width: 1000px)'
// Wide enough to mark the slide in the middle with the parts and the controls still beside it.
const ROOMY = '(min-width: 1440px)'
const SHORT_NAMES = { english: 'Eng', russian: 'Рус', media: 'Stage' }
const THUMB_SIZES = [8, 9.5, 11, 13, 15.5, 18.5]

function useMedia(query) {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const list = window.matchMedia(query), on = () => setMatches(list.matches)
    list.addEventListener('change', on); on()
    return () => list.removeEventListener('change', on)
  }, [query])
  return matches
}

const store = key => ({
  read: fallback => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback } catch { return fallback } },
  write: value => { try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* storage full or off */ } },
})

/** Present one service: move through it, blank the screen, and mark words on the slide. */
export default function ShowControlPage() {
  const { syncId } = useParams()
  const [show, setShow] = useState(null)
  const [error, setError] = useState('')
  const saved = useMemo(() => ({ at: store(`libre-show:at:${syncId}`) }), [syncId])
  const [index, setIndex] = useState(() => saved.at.read(0))
  const [blank, setBlank] = useState(false)
  const [screen, setScreen] = useState('english')
  // Marks last as long as the presentation: a reload starts with clean slides.
  const [marks, setMarks] = useState({})
  const [history, setHistory] = useState([])
  const [tool, setTool] = useState(null)
  const [color, setColor] = useState('yellow')
  const [draft, setDraft] = useState(null)
  const [following, setFollowing] = useState({ count: 0, here: [] })
  const [link, setLink] = useState('connecting')
  const [panel, setPanel] = useState(null)
  // A video slide: where its video is (as the screens are told) and how long it is.
  const [video, setVideo] = useState(null)
  const [length, setLength] = useState(NaN)
  // Screen windows on this computer whose browser holds a video's sound back.
  const [held, setHeld] = useState({})
  const sizes = useMemo(() => store('libre-show:thumb-size'), [])
  const [size, setSize] = useState(() => Math.min(THUMB_SIZES.length - 1, Math.max(0, sizes.read(2))))
  const wide = useMedia(WIDE)
  const roomy = useMedia(ROOMY)
  const live = useRef(null)
  const view = useRef(null)
  const gesture = useRef(null)
  const grid = useRef(null)

  useEffect(() => {
    let alive = true
    loadDeck(syncId).then(({ core, renderer, deck }) => {
      if (!alive) return
      setShow({ core, renderer, deck })
      setScreen(current => deck.screens.includes(current) || current === deck.stage ? current : deck.screens[0] || 'english')
      setIndex(current => Math.min(current, Math.max(0, deck.slides.length - 1)))
    }, reason => alive && setError(failureText(reason)))
    return () => { alive = false }
  }, [syncId])

  useEffect(() => {
    const link = openLive(syncId, { onStatus: setLink })
    link.control(setFollowing, { sound: ({ from, screen, held: value }) => setHeld(current => {
      if (!value) { if (!(from in current)) return current; const { [from]: _gone, ...rest } = current; return rest }
      return current[from] === screen ? current : { ...current, [from]: screen }
    }) })
    live.current = link
    return () => link.close()
  }, [syncId])

  const deck = show?.deck
  const screens = useDesktopScreens(isDesktop ? syncId : null, deck)
  // The desktop's TVs run this service: they decide which slide is on, and the page follows them.
  const onTvs = screens.phase !== 'off'
  const shownBlank = onTvs ? screens.blank : blank
  // Marks and the video bar act on this page's own drawing; the desktop's TVs don't show them yet.
  const canMark = !onTvs
  useEffect(() => { if (screens.index !== null) { setIndex(screens.index); setDraft(null) } }, [screens.index])
  useEffect(() => { if (onTvs) setTool(null) }, [onTvs])
  const slide = deck?.slides[index]
  const keyFor = (cueId, which) => `${cueId}|${which}`
  const slideMarks = slide ? marks[keyFor(slide.id, screen)] ?? [] : []
  // Each time a video slide comes on screen, its video waits on its first frame, as in the desktop app.
  const playback = useMemo(() => slide?.kind === 'video' ? (video?.cueId === slide.id ? video : armed(slide.id)) : null, [slide, video])
  useEffect(() => { setVideo(null); setLength(NaN) }, [slide?.id])
  useEffect(() => { if (show) void fetchVideosAhead(show.deck).catch(() => {}) }, [show])

  // Everything a screen needs, sent whenever anything changes.
  useEffect(() => {
    if (!deck || !slide) return
    const current = Object.fromEntries([...deck.screens, ...(deck.stage ? [deck.stage] : [])].map(which => [which, marks[keyFor(slide.id, which)] ?? []]))
    live.current?.publish({ revision: deck.revision, index, cueId: slide.id, blank, marks: current,
      draft: draft ? { screen, mark: draft } : null, video: video?.cueId === slide.id ? video : null })
    saved.at.write(index)
  }, [deck, slide, index, blank, marks, draft, screen, saved, video])

  // Marks kept on this device by an earlier version are dropped.
  useEffect(() => { try { localStorage.removeItem(`libre-show:marks:${syncId}`) } catch { /* storage off */ } }, [syncId])
  useEffect(() => { sizes.write(size) }, [size, sizes])

  const go = useCallback(step => {
    if (!deck) return
    setDraft(null)
    if (onTvs) { if (step > 0) screens.next('right'); else screens.previous(); return }
    setIndex(current => Math.min(deck.slides.length - 1, Math.max(0, current + step)))
  }, [deck, onTvs, screens])

  const change = next => {
    if (!slide) return
    const key = keyFor(slide.id, screen)
    setHistory(list => [...list.slice(-49), { key, marks: marks[key] ?? [] }])
    setMarks(current => ({ ...current, [key]: next }))
  }
  const undo = () => {
    const last = history.at(-1)
    if (!last) return
    setHistory(list => list.slice(0, -1))
    setMarks(current => ({ ...current, [last.key]: last.marks }))
  }
  const clear = () => slideMarks.length && change([])

  // Blanking the screen pauses a playing video, as clearing does in the desktop app.
  const toggleBlank = () => {
    if (onTvs) { if (screens.blank) screens.restore(); else screens.clear(); return }
    if (!blank && playback?.state === 'playing') setVideo(pause(playback, Date.now(), length))
    setBlank(!blank)
  }
  const playOrPause = () => playback && setVideo(playback.state === 'playing' && !isOver(playback, Date.now(), length) ? pause(playback, Date.now(), length) : play(playback, Date.now(), length))
  // Right or Space on a video slide: the first plays the video; then Space pauses or resumes it, and Right goes on.
  const ahead = input => {
    // On the desktop's TVs, the desktop plays, pauses and moves on itself.
    if (onTvs) { screens.next(input); return }
    const next = blank ? null : forward(playback, input, Date.now(), length)
    if (next) setVideo(next); else go(1)
  }

  // Clickers and keyboards: arrows, Page Up/Down, space; B blanks; 1–5 pick a tool; Esc puts it down.
  useEffect(() => {
    const keys = event => {
      if (event.target.closest?.('input, select, textarea')) return
      if (['ArrowRight', 'PageDown', ' '].includes(event.key)) { event.preventDefault(); ahead(event.key === ' ' ? 'space' : 'right') }
      else if (['ArrowLeft', 'PageUp'].includes(event.key)) { event.preventDefault(); go(-1) }
      else if (event.key === 'b' || event.key === 'B' || event.key === '.') toggleBlank()
      // On the TVs, Escape blanks every screen at once (as it always has in the desktop app).
      else if (event.key === 'Escape' && onTvs && !tool) screens.clear()
      else if (event.key === 'Escape') setTool(null)
      else if (onTvs && (event.key === 'Home' || event.key === 'End')) { event.preventDefault(); screens.goTo(event.key === 'Home' ? 0 : deck.slides.length - 1) }
      else if ((event.ctrlKey || event.metaKey) && event.key === 'z') { event.preventDefault(); undo() }
      else if (/^[1-5]$/.test(event.key) && canMark) setTool(current => { const next = Object.keys(TOOL_LABELS)[Number(event.key) - 1]; return current === next ? null : next })
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  })

  const point = event => view.current?.toSlide(event.clientX, event.clientY)
  const down = event => {
    const at = point(event)
    if (!at) return
    event.currentTarget.setPointerCapture?.(event.pointerId)
    if (!tool) { gesture.current = { x: event.clientX, y: event.clientY, swipe: true }; return }
    if (tool === 'eraser') { gesture.current = { erase: { key: keyFor(slide.id, screen), before: slideMarks, gone: new Set() } }; erase(at); return }
    if (tool === 'pen') { const mark = { id: markId(), tool, color, points: [[Math.round(at.x), Math.round(at.y)]] }; gesture.current = { mark }; setDraft(mark); return }
    const word = wordAt(view.current.boxes, at)
    if (word < 0) { gesture.current = null; return }
    const mark = { id: markId(), tool, color, from: word, to: word }
    gesture.current = { mark, moved: false }
    setDraft(mark)
  }
  // The eraser takes off every mark it touches on its way; one Undo brings them all back.
  const erase = at => {
    const { key, before, gone } = gesture.current.erase
    const hits = marksAt(view.current.boxes, before, at, Math.max(18, 16 / (view.current.scale || 1))).filter(id => !gone.has(id))
    if (!hits.length) return
    for (const id of hits) gone.add(id)
    setMarks(current => ({ ...current, [key]: before.filter(mark => !gone.has(mark.id)) }))
  }
  const erased = current => {
    if (current?.erase?.gone.size) setHistory(list => [...list.slice(-49), { key: current.erase.key, marks: current.erase.before }])
  }
  const move = event => {
    const current = gesture.current
    if (current?.erase) { const at = point(event); if (at) erase(at); return }
    if (!current?.mark) return
    const at = point(event)
    if (!at) return
    if (current.mark.tool === 'pen') {
      const last = current.mark.points.at(-1)
      if (Math.hypot(at.x - last[0], at.y - last[1]) < 5) return
      current.mark = { ...current.mark, points: [...current.mark.points, [Math.round(at.x), Math.round(at.y)]] }
      setDraft(current.mark); return
    }
    const word = wordAt(view.current.boxes, at, 140)
    if (word < 0 || word === current.mark.to) return
    current.moved = true
    current.mark = { ...current.mark, to: word }
    setDraft(current.mark)
  }
  const up = event => {
    const current = gesture.current
    gesture.current = null
    if (current?.erase) { erased(current); return }
    if (current?.swipe) {
      const dx = event.clientX - current.x, dy = event.clientY - current.y
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) go(dx < 0 ? 1 : -1)
      return
    }
    setDraft(null)
    const mark = current?.mark
    if (!mark) return
    if (mark.tool === 'pen') { if (mark.points.length > 1) change([...slideMarks, mark]); return }
    // A tap on a word already marked this way takes the mark off.
    if (!current.moved) {
      const existing = slideMarks.find(other => other.tool === mark.tool && other.from !== undefined
        && Math.min(other.from, other.to) <= mark.from && mark.from <= Math.max(other.from, other.to))
      if (existing) { change(slideMarks.filter(other => other !== existing)); return }
    }
    change([...slideMarks, { ...mark, from: Math.min(mark.from, mark.to), to: Math.max(mark.from, mark.to) }])
  }

  const onView = useCallback(value => { view.current = value }, [])
  const onVideo = useCallback(({ duration }) => { if (duration > 0) setLength(duration) }, [])
  const sections = useMemo(() => show ? sectionsOf(show.deck, screen) : [], [show, screen])

  if (error) return <div className="show show--message"><Link to={SHOW_HOME}>← Services</Link><p className="error" role="alert">{error}</p></div>
  if (!show || !slide) return <div className="show show--message"><Link to={SHOW_HOME}>← Services</Link><p className="muted">Loading the service…</p></div>

  const next = deck.slides[index + 1]
  const part = slidePart(deck, slide, screen)
  // Notes for the operator, as written in Edit (not the ones the workspace writes itself).
  const notes = notesForOperator(slide.cue?.operatorNotes)
  const choices = [...deck.screens, ...(deck.stage ? [deck.stage] : [])]
  const { count } = following
  const status = count > 0 ? `Presenting on ${count}` : 'Present'
  // Beside what is on screen: the stage-facing screen (or, when that is the one shown, the first audience screen).
  const second = deck.stage ? (screen === deck.stage ? deck.screens[0] : deck.stage) : null
  const pick = value => { setDraft(null); if (onTvs) screens.goTo(value); else setIndex(value) }
  // On a large screen marking opens the slide in the middle, the parts and controls still beside it;
  // on a smaller one the slide, the tools and the way back are all there is while marking.
  const marking = roomy && Boolean(tool)
  const focus = !roomy && Boolean(tool)
  const markHead = <div className="show-run__mark-head"><strong>Marking slide {index + 1}{choices.length > 1 ? ` · ${screenName(screen)}` : ''}</strong>
    <button type="button" className="button" onClick={() => setTool(null)}>Back to the slides</button></div>
  const frame = interactive => <div className={`show__frame${shownBlank ? ' show__frame--blank' : ''}`}>
    <SlideView show={show} deck={deck} index={index} screen={screen} marks={slideMarks} draft={draft} onView={interactive ? onView : undefined} video={playback} onVideo={onVideo} />
    {interactive && <div className="show__touch" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { erased(gesture.current); gesture.current = null; setDraft(null) }} />}
    {shownBlank && <span className="show__blank-note">The screen is blank</span>}
  </div>
  const tools = <div className="show__tools" role="toolbar" aria-label="Mark the slide">
    {Object.entries(TOOL_LABELS).map(([key, label]) => <button key={key} type="button" className="show__tool" aria-pressed={tool === key}
      onClick={() => setTool(tool === key ? null : key)} title={label}><Icon d={TOOL_ICONS[key]} /><span>{label}</span></button>)}
    <span className="show__tools-end">
      <span className="show__colors">
        {Object.entries(COLORS).map(([key, value]) => <button key={key} type="button" className="show__color" aria-pressed={color === key}
          aria-label={`${key[0].toUpperCase()}${key.slice(1)}`} style={{ '--swatch': value }} onClick={() => setColor(key)} />)}
      </span>
      <button type="button" className="show__tool" onClick={undo} disabled={!history.length}><Icon d="M9 7H4V2M4 7c3-3 6-4 9-4a8 8 0 1 1-7.5 10.8" /><span>Undo</span></button>
      <button type="button" className="show__tool" onClick={clear} disabled={!slideMarks.length}><Icon d="M5 7h14M10 11v6M14 11v6M7 7l1 13h8l1-13M9 7V4h6v3" /><span>Clear</span></button>
    </span>
  </div>
  const hint = <p className="show__hint muted">{tool === 'pen' ? 'Draw on the slide.' : tool === 'eraser' ? 'Tap a mark to take it off, or drag across marks. Undo brings them back.'
    : tool ? 'Drag across words, or tap one. Tap a marked word again to take it off.' : wide ? 'Pick a tool to mark the slide.' : 'Pick a tool to mark the slide. Swipe the slide to move on.'}</p>

  return <div className={`show show-run${tool ? ' show--marking' : ''}`}>
    <header className="show__bar">
      <Link to={SHOW_HOME} className="show__back" aria-label="Back to services">‹</Link>
      <div className="show__title"><strong>{deck.title}</strong><small>{index + 1} of {deck.slides.length}{part ? ` · ${part}` : ''}</small></div>
      <div className="show__bar-end">
        <Link className="button show__edit" to={servicePath(syncId, 'edit')}>Edit</Link>
        {choices.length > 1 && <div className="show__screens" role="group" aria-label="Screen">
          {choices.map(which => <button key={which} type="button" aria-pressed={screen === which} onClick={() => setScreen(which)} aria-label={screenName(which)}
            title={which === deck.stage ? 'Stage-facing screen: for singers and the speaker' : undefined}>
            <span className="show__long">{which === deck.stage ? 'Stage' : screenName(which)}</span><span className="show__short" aria-hidden="true">{SHORT_NAMES[which] || screenName(which)}</span></button>)}
        </div>}
        {isDesktop ? <button type="button" className={`show__link${onTvs ? ' show__link--on' : ''}`} onClick={() => setPanel(panel === 'tvs' ? null : 'tvs')}
          aria-haspopup="dialog" aria-label={onTvs ? 'On the TVs. Screens' : 'Start the screens'}>
          <Icon d="M3 4h18v12H3zM8 20h8M12 16v4" /><span className="show__long">{onTvs ? (screens.blank ? 'Blank on the TVs' : 'On the TVs') : 'Start the screens'}</span>
          <span className="show__short" aria-hidden="true">{onTvs ? 'On' : 'Start'}</span></button>
          : <button type="button" className={`show__link${count ? ' show__link--on' : ''}`} onClick={() => setPanel(panel === 'screen' ? null : 'screen')}
          aria-haspopup="dialog" aria-label={count ? `Presenting on ${count} screen${count === 1 ? '' : 's'}. Choose screens` : 'Present: choose screens'}>
          <Icon d="M3 4h18v12H3zM8 20h8M12 16v4" /><span className="show__long">{status}</span><span className="show__short" aria-hidden="true">{count ? `On ${count}` : 'Present'}</span></button>}
      </div>
    </header>

    {focus ? <main className="show-run__focus" aria-label="Mark the slide">
      <div className="show-run__focus-body">{markHead}{frame(true)}{tools}{hint}</div>
    </main> : <main className="show-run__stage">
      <nav className="show-run__sections" aria-label="Parts of the service">
        <SectionList sections={sections} index={index} onPick={section => grid.current?.querySelector(`[data-section="${section.start}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' })} />
      </nav>

      <section className="show-run__middle" aria-label={marking ? 'Mark the slide' : 'Slides'}>
        {marking ? <div className="show-run__mark">
          {markHead}
          {frame(true)}
          {hint}
        </div> : <>
          <div className="show-run__grid-head">
            <strong>Slides</strong>
            {!wide && sections.length > 1 && <label className="show-run__jump"><span className="sr-only">Go to a part of the service</span>
              <select value="" onChange={event => grid.current?.querySelector(`[data-section="${event.target.value}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' })}>
                <option value="" disabled>Go to…</option>
                {sections.map(section => <option key={section.start} value={section.start}>{section.title}</option>)}
              </select></label>}
            <span className="show-run__size" role="group" aria-label="Slide size">
              <button type="button" className="button" onClick={() => setSize(value => Math.max(0, value - 1))} disabled={size === 0} aria-label="Smaller slides">−</button>
              <button type="button" className="button" onClick={() => setSize(value => Math.min(THUMB_SIZES.length - 1, value + 1))} disabled={size === THUMB_SIZES.length - 1} aria-label="Larger slides">+</button>
            </span>
          </div>
          <SlideGrid show={show} deck={deck} sections={sections} index={index} screen={screen} size={THUMB_SIZES[size]} scroller={wide ? grid : null} gridRef={grid} onPick={pick} />
        </>}
      </section>

      <section className="show-run__side" aria-label="On screen">
        <div className="show-run__live">
          <small className="show-run__live-label"><span className="show-run__dot" aria-hidden="true" />{isDesktop && !onTvs ? `Not on the TVs yet · slide ${index + 1}` : shownBlank ? 'Blank on screen' : `On screen · slide ${index + 1}`}</small>
          {frame(!wide)}
          {playback && canMark && <VideoBar playback={playback} length={length} sound={screenName(deck.project.items?.[slide.cue.itemId]?.audioChannelId || '')}
            held={[...new Set(Object.values(held))].map(screenName)} onPlay={playOrPause} onStart={() => setVideo(toStart(playback))}
            onSeek={seconds => setVideo(seek(playback, seconds, Date.now()))} />}
        </div>
        {!wide && canMark && <>{tools}{hint}</>}
        <div className="show__nav">
          <button type="button" className="button" onClick={() => go(-1)} disabled={index === 0}>‹ Back</button>
          <button type="button" className={`button${shownBlank ? ' button--primary' : ''}`} aria-pressed={shownBlank} onClick={toggleBlank}>{shownBlank ? 'Show' : 'Blank'}</button>
          <button type="button" className="button button--primary" onClick={() => go(1)} disabled={index >= deck.slides.length - 1}>Next ›</button>
        </div>
        {wide && canMark && tools}
        {onTvs && playback && <p className="muted show-run__tv-video">Video: Right or Space plays it; then Space pauses or resumes, and Right goes on.</p>}
        {screens.error && panel !== 'tvs' && <p className="error" role="alert">{screens.error} <button type="button" className="button" onClick={screens.dismissError}>OK</button></p>}
        {notes && <p className="show-run__notes"><small>Notes</small>{notes}</p>}
        {second ? <div className="show-run__second">
          <small className="show-run__live-label">{second === deck.stage ? 'Stage-facing screen' : `${screenName(second)} screen`}</small>
          <div className="show__next">
            <div className={`show__frame${shownBlank ? ' show__frame--blank' : ''}`}>
              <SlideView show={show} deck={deck} index={index} screen={second} marks={marks[keyFor(slide.id, second)] ?? []} animate={false} video={playback} onVideo={onVideo} />
            </div>
            <div className="show__next-text"><small className="muted">Next</small><span>{next ? slideLabel(next, deck, screen) : 'End of the service'}</span></div>
          </div>
        </div> : <div className="show__next">
          {next ? <button type="button" className="show__next-slide" onClick={() => go(1)} aria-label="Go to the next slide">
            <SlideView show={show} deck={deck} index={index + 1} screen={screen} marks={marks[keyFor(next.id, screen)] ?? []} animate={false} />
          </button> : null}
          <div className="show__next-text">
            <small className="muted">Next</small>
            <span>{next ? slideLabel(next, deck, screen) : 'End of the service'}</span>
          </div>
        </div>}
      </section>
    </main>}

    {panel === 'tvs' && <Suspense fallback={null}><ScreensSheet screens={screens} onClose={() => setPanel(null)} /></Suspense>}
    {panel === 'screen' && <PresentSheet syncId={syncId} choices={choices} stage={deck.stage} following={following} link={link} onClose={() => setPanel(null)} />}
  </div>
}

/** A video slide's controls: play or pause, back to the start, where it is, and which screen has the sound. */
function VideoBar({ playback, length, sound, held, onPlay, onStart, onSeek }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    setNow(Date.now())
    if (playback.state !== 'playing') return undefined
    const timer = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(timer)
  }, [playback])
  const over = isOver(playback, now, length)
  const at = positionOf(playback, now, length)
  const label = over ? 'Play again' : playback.state === 'playing' ? 'Pause' : 'Play'
  // The seek bar lets go of the keyboard after a drag, so a clicker's next press moves the slides, not the video.
  return <div className="show-run__video" role="group" aria-label="Video">
    <div className="show-run__video-row">
      <button type="button" className="button button--primary" onClick={onPlay}>{label}</button>
      <button type="button" className="button" onClick={onStart} disabled={playback.state === 'armed'}>Back to the start</button>
      <span className="show-run__video-time" aria-live="off">{clock(at)} / {Number.isFinite(length) ? clock(length) : '…'}</span>
    </div>
    <input type="range" className="show-run__video-seek" aria-label="Where the video is" min="0" max={Number.isFinite(length) ? length : 0} step="0.1"
      value={at} disabled={!Number.isFinite(length)} onChange={event => onSeek(Number(event.target.value))} onPointerUp={event => event.currentTarget.blur()} />
    <small className="muted">{over ? 'The video is over. Right goes on.' : playback.state === 'armed' ? 'Right or Space plays it.' : 'Space pauses or resumes; Right goes on.'}
      {sound ? ` Sound: ${sound} screen.` : ''}</small>
    {held.length > 0 && <p className="show-run__video-held" role="alert">{held.join(', ')} window: the browser is keeping the sound off. Click inside that window once to turn it on.</p>}
  </div>
}

function SectionList({ sections, index, onPick }) {
  const list = useRef(null)
  const live = sections.findLast(section => section.start <= index)
  useEffect(() => { list.current?.querySelector('[aria-current="location"]')?.scrollIntoView({ block: 'nearest' }) }, [live])
  return <ol className="show-run__section-list" ref={list}>
    {sections.map(section => <li key={section.start}>
      <button type="button" aria-current={section === live ? 'location' : undefined} onClick={() => onPick(section)}>
        <span>{section.title}</span><small>{section.slides.length}</small></button>
    </li>)}
  </ol>
}

/** Every slide, drawn small, in its part of the service; the one on screen is outlined. */
function SlideGrid({ show, deck, sections, index, screen, size, scroller, gridRef, onPick }) {
  // Where the slides scroll on their own (a computer), the one on screen stays in view.
  useEffect(() => { if (scroller) gridRef.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' }) }, [index, gridRef, scroller])
  return <div className="show-run__grid" ref={gridRef} style={{ '--thumb': `${size}rem` }}>
    {sections.map(section => <section key={section.start} className="show-run__part" data-section={section.start} aria-label={section.title}>
      <h3 className="show-run__part-title"><span>{section.title}</span><small>{section.slides.length} slide{section.slides.length === 1 ? '' : 's'}</small></h3>
      <ol className="show-run__thumbs">
        {section.slides.map(item => <li key={item.id}>
          <button type="button" className="show-run__thumb" aria-current={item.index === index} onClick={() => onPick(item.index)}
            aria-label={`Slide ${item.index + 1}: ${slideLabel(item, deck, screen)}`}>
            <span className="show-run__thumb-head"><span>{item.index + 1}</span>
              {item.cue.translationAction && <span className="show-run__cue">{item.cue.translationAction === 'start' ? '▶ Translate' : '■ Stop translating'}</span>}
              {item.index === index && <span className="show-run__on">On screen</span>}</span>
            <LazySlide show={show} deck={deck} index={item.index} screen={screen} scroller={scroller} />
            <span className="show-run__thumb-text">{slideLabel(item, deck, screen)}</span>
          </button>
        </li>)}
      </ol>
    </section>)}
  </div>
}

/** A slide drawn only once it comes near the visible part of the list (a service can have hundreds). */
function LazySlide({ scroller, ...props }) {
  const box = useRef(null)
  const [near, setNear] = useState(false)
  useEffect(() => {
    if (near || !box.current) return undefined
    const watcher = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) setNear(true) },
      { root: scroller?.current || null, rootMargin: '400px 0px' })
    watcher.observe(box.current)
    return () => watcher.disconnect()
  }, [near, scroller])
  return <div ref={box} className="show-run__thumb-slide">{near ? <SlideView {...props} animate={false} /> : <div className="show-slide" />}</div>
}

const screenUrl = (syncId, which) => `${window.location.origin}${servicePath(syncId, 'screen')}?screen=${encodeURIComponent(which)}`
const windowName = which => `libre-show-screen-${which}`

/**
 * Where each window goes when the computer has more than one display (Chrome and Edge can say so):
 * the displays other than this one first, one screen each.
 */
async function displaysFor(count) {
  const details = await window.getScreenDetails()
  const others = details.screens.filter(display => display !== details.currentScreen)
  const pool = others.length ? others : details.screens
  return Array.from({ length: count }, (_, at) => pool[at % pool.length])
}

/** Present: choose the screens, open each in its own window here, or open its link on another device. */
function PresentSheet({ syncId, choices, stage, following, link, onClose }) {
  const remembered = useMemo(() => store('libre-show:present-screens'), [])
  const [chosen, setChosen] = useState(() => {
    const saved = remembered.read(null)
    const valid = Array.isArray(saved) ? choices.filter(which => saved.includes(which)) : []
    return valid.length ? valid : choices.filter(which => which !== stage)
  })
  const [blocked, setBlocked] = useState([])
  const [opened, setOpened] = useState(false)
  const [elsewhere, setElsewhere] = useState(null)
  const [copied, setCopied] = useState(false)
  // Several displays on this computer: each window can be put on its own (Chrome and Edge ask first).
  const canPlace = typeof window.getScreenDetails === 'function' && window.screen?.isExtended === true
  const [place, setPlace] = useState(canPlace)
  useEffect(() => { remembered.write(chosen) }, [chosen, remembered])
  useEffect(() => {
    const keys = event => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  }, [onClose])
  const toggle = which => setChosen(current => current.includes(which) ? current.filter(other => other !== which) : choices.filter(other => other === which || current.includes(other)))
  const open = (which, display) => window.open(screenUrl(syncId, which), windowName(which), display
    ? `popup,left=${display.availLeft},top=${display.availTop},width=${display.availWidth},height=${display.availHeight}`
    : 'popup,width=960,height=540')
  const openAll = async () => {
    let displays = []
    if (canPlace && place) displays = await displaysFor(chosen.length).catch(() => [])
    // A browser may open only one window per click; the ones it held back get a button each.
    const missed = chosen.filter((which, at) => !open(which, displays[at]))
    setBlocked(missed); setOpened(true)
  }
  const openOne = which => { if (open(which)) setBlocked(current => current.filter(other => other !== which)) }
  const here = new Set(following.here)
  const url = elsewhere ? screenUrl(syncId, elsewhere) : ''
  const code = useMemo(() => { if (!url) return ''; const qr = qrcode(0, 'M'); qr.addData(url); qr.make(); return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true }) }, [url])
  useEffect(() => { setCopied(false) }, [url])
  return <div className="show__sheet show-present" role="dialog" aria-label="Present">
    <div className="show__sheet-head"><strong>Present</strong><button type="button" className="button" onClick={onClose}>Done</button></div>
    <p className="show-run__following" role="status">{following.count
      ? `${following.count} screen${following.count === 1 ? ' follows' : 's follow'} this service${here.size ? ` · on this computer: ${[...here].map(screenName).join(', ')}` : ''}.`
      : 'No screen follows this service yet.'}</p>
    <fieldset className="show-present__screens">
      <legend>Screens to present</legend>
      {choices.map(which => <label key={which} className="show-present__screen">
        <input type="checkbox" checked={chosen.includes(which)} onChange={() => toggle(which)} />
        <span><strong>{screenName(which)}</strong>{which === stage && <small>For singers and the speaker: the words now and what comes next</small>}</span>
        {here.has(which) && <small className="show-present__on">Open here</small>}
      </label>)}
    </fieldset>
    {canPlace && <label className="editor__check"><input type="checkbox" checked={place} onChange={event => setPlace(event.target.checked)} /> Put each window on its own display</label>}
    <button type="button" className="button button--primary" disabled={!chosen.length} onClick={openAll}>
      {chosen.length > 1 ? `Open ${chosen.length} windows` : 'Open a window'}</button>
    <p className="muted">Each screen opens in its own window on this computer. Move each window to its TV or projector{canPlace && place ? ' (if it isn’t there already)' : ''}, then click inside it to fill the screen.</p>
    {opened && blocked.length > 0 && <div className="show-present__blocked" role="alert">
      <p>The browser opened {chosen.length - blocked.length ? 'one window at a time' : 'no window'}. Open the rest:</p>
      <div className="editor__actions">{blocked.map(which => <button key={which} type="button" className="button" onClick={() => openOne(which)}>Open {screenName(which)}</button>)}</div>
      <p className="muted">To open them all with one click next time, allow pop-ups for this site in the browser.</p>
    </div>}
    <details className="show-present__elsewhere" onToggle={event => { if (event.currentTarget.open && !elsewhere) setElsewhere(chosen[0] || choices[0]) }}>
      <summary>On another device</summary>
      <p>A TV with its own computer, or a tablet: open the screen’s link there, signed in to libre.church.</p>
      {choices.length > 1 && <div className="show__screens" role="group" aria-label="Which screen">
        {choices.map(which => <button key={which} type="button" aria-pressed={elsewhere === which} onClick={() => setElsewhere(which)}>{screenName(which)}</button>)}
      </div>}
      {url && <>
        <div className="show__qr" dangerouslySetInnerHTML={{ __html: code }} />
        <p className="show__url">{url}</p>
        <button type="button" className="button" onClick={() => navigator.clipboard?.writeText(url).then(() => setCopied(true))}>{copied ? 'Copied' : 'Copy link'}</button>
      </>}
      {link === 'unavailable' && <p className="muted">The church server doesn’t pass slides between devices yet, so screens must be opened on this computer for now.</p>}
    </details>
  </div>
}
