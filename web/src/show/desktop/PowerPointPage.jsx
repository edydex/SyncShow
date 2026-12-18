import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { SHOW_HOME } from '../paths.js'
import { desktop, desktopHost } from './desktop.js'
import { desktopMessage, useDesktopScreens } from './useDesktopScreens.js'

const ScreensSheet = lazy(() => import('./ScreensSheet.jsx'))

/**
 * PowerPoint presentations, as libre.show showed them before services were made in it: one file
 * per language, shown slide by slide together on their TVs. Each file is turned into pictures on
 * this computer (by PowerPoint or LibreOffice) before Show.
 */
export default function PowerPointPage() {
  const [roles, setRoles] = useState([])
  const [loaded, setLoaded] = useState({}) // roleId → { slideCount }
  const [slides, setSlides] = useState([]) // the first loaded language's slides, for the list
  const [progress, setProgress] = useState({}) // roleId → { percent, message }
  const [error, setError] = useState('')
  const [panel, setPanel] = useState(false)
  const screens = useDesktopScreens(null, null, { powerPoint: true })
  const running = screens.phase !== 'off'

  const reload = useCallback(async () => {
    const [info, app] = await Promise.all([desktopHost.screens(), desktop.getAppState()])
    const decks = info.roles.filter(role => role.kind === 'deck' && role.enabled)
    setRoles(decks)
    const presentations = app?.serviceHandoff ? {} : app?.presentations || {}
    setLoaded(Object.fromEntries(decks.map(role => [role.id, presentations[role.id]?.loaded ? presentations[role.id] : null])))
    const first = decks.find(role => presentations[role.id]?.loaded)
    setSlides(first ? await desktop.getSlideList(first.id) : [])
  }, [])
  useEffect(() => { reload().catch(reason => setError(desktopMessage(reason))) }, [reload])
  useEffect(() => {
    desktop.onConversionProgress?.(data => {
      if (!data?.language) return
      setProgress(current => ({ ...current, [data.language]: { percent: Math.round(data.progress ?? 0), message: data.message || '' } }))
    })
  }, [])

  const choose = async role => {
    setError('')
    try {
      const filePath = await desktop.openPptxDialog(role.id)
      if (!filePath) return
      setProgress(current => ({ ...current, [role.id]: { percent: 0, message: 'Turning the slides into pictures…' } }))
      const result = await desktop.convertPptx(filePath, role.id)
      if (!result?.success) throw new Error(result?.error?.message || result?.error || 'The presentation could not be turned into pictures.')
      await reload()
    } catch (reason) { setError(desktopMessage(reason)) }
    setProgress(current => { const { [role.id]: _done, ...rest } = current; return rest })
  }

  const go = index => (running ? screens.goTo(index) : null)
  useEffect(() => {
    if (!running) return undefined
    const keys = event => {
      if (event.target.closest?.('input, select, textarea')) return
      if (['ArrowRight', 'PageDown', ' '].includes(event.key)) { event.preventDefault(); screens.next(event.key === ' ' ? 'space' : 'right') }
      else if (['ArrowLeft', 'PageUp'].includes(event.key)) { event.preventDefault(); screens.previous() }
      else if (event.key === 'Escape') screens.clear()
      else if (event.key === 'Home' || event.key === 'End') { event.preventDefault(); screens.goTo(event.key === 'Home' ? 0 : slides.length - 1) }
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  })
  const ready = roles.some(role => loaded[role.id])

  return <div className="app show-home show-settings">
    <header className="app__header">
      <Link to={SHOW_HOME} className="button">‹ Services</Link>
      <span className="app__church">PowerPoint presentations<small>libre.show</small></span>
      {ready && <button type="button" className={`show__link${running ? ' show__link--on' : ''}`} onClick={() => setPanel(!panel)}>{running ? (screens.blank ? 'Blank on the TVs' : 'On the TVs') : 'Start the screens'}</button>}
    </header>
    <main className="app__main stack">
      {error && <p className="error" role="alert">{error}</p>}
      <section className="stack show-settings__section">
        <h2>Files</h2>
        <p className="muted">Choose this week’s file for each language. The slides are shown together: slide 5 in one language with slide 5 in the other.</p>
        <ul className="show-settings__screens">
          {roles.map(role => <li key={role.id}>
            <span><strong>{role.label}</strong><br /><small className="muted">{progress[role.id] ? `${progress[role.id].message || 'Working…'} ${progress[role.id].percent ? `${progress[role.id].percent}%` : ''}`
              : loaded[role.id] ? `${loaded[role.id].slideCount} slides` : 'No file yet'}</small></span>
            <span className="editor__actions"><button type="button" className="button" disabled={running || Boolean(progress[role.id])} onClick={() => choose(role)}>{loaded[role.id] ? 'Choose another file…' : 'Choose a file…'}</button></span>
          </li>)}
        </ul>
      </section>
      {slides.length > 0 && <section className="stack">
        <h2>Slides</h2>
        <div className="show__nav">
          <button type="button" className="button" onClick={() => screens.previous()} disabled={!running}>‹ Back</button>
          <button type="button" className={`button${screens.blank ? ' button--primary' : ''}`} disabled={!running} onClick={() => (screens.blank ? screens.restore() : screens.clear())}>{screens.blank ? 'Show' : 'Blank'}</button>
          <button type="button" className="button button--primary" onClick={() => screens.next('right')} disabled={!running}>Next ›</button>
        </div>
        <ol className="show-run__thumbs show-ppt__thumbs">
          {slides.map(slide => <li key={slide.index}>
            <button type="button" className="show-run__thumb" aria-current={screens.index === slide.index} onClick={() => go(slide.index)} disabled={!running} aria-label={`Slide ${slide.index + 1}`}>
              <span className="show-run__thumb-head"><span>{slide.index + 1}</span>{screens.index === slide.index && <span className="show-run__on">On screen</span>}</span>
              {slide.thumbnailBase64 ? <img src={slide.thumbnailBase64} alt="" className="show-ppt__thumb" /> : <div className="show-slide" />}
              <span className="show-run__thumb-text">{String(slide.text || '').split('\n')[0]}</span>
            </button>
          </li>)}
        </ol>
      </section>}
    </main>
    {panel && <Suspense fallback={null}><ScreensSheet screens={screens} onClose={() => setPanel(false)} /></Suspense>}
  </div>
}
