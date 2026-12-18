import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import SlideView from './SlideView.jsx'
import { fetchVideosAhead, loadDeck, screenName } from './core.js'
import { openLive } from './live.js'
import { failureText } from '../lib/toast.js'

/**
 * The screen: the slide the controller is on, full screen, with its marks drawing in. Open it on
 * the computer that drives the TV or projector; click once to go full screen.
 */
export default function ShowScreenPage() {
  const { syncId } = useParams()
  const [params] = useSearchParams()
  const screen = params.get('screen') || 'english'
  const [show, setShow] = useState(null)
  const [error, setError] = useState('')
  const [state, setState] = useState(null)
  const [link, setLink] = useState('connecting')
  const [revision, setRevision] = useState(0)
  const [held, setHeld] = useState(false)
  const live = useRef(null)

  useEffect(() => {
    let alive = true
    loadDeck(syncId).then(value => alive && setShow(value), reason => alive && setError(failureText(reason)))
    return () => { alive = false }
  }, [syncId, revision])

  useEffect(() => {
    const link = openLive(syncId, { onState: setState, onStatus: setLink })
    link.watch(screen)
    live.current = link
    return () => link.close()
  }, [syncId, screen])

  useEffect(() => { if (show) void fetchVideosAhead(show.deck).catch(() => {}) }, [show])
  // The browser holds a video's sound back until someone clicks in this window; the controller hears so.
  const onVideo = useCallback(({ held: value }) => { if (typeof value === 'boolean') { setHeld(value); live.current?.soundHeld(value) } }, [])

  // The controller saved a newer version of the service: load it again.
  useEffect(() => {
    if (show && state?.revision && state.revision !== show.deck.revision) setRevision(value => value + 1)
  }, [show, state?.revision])

  useEffect(() => {
    document.documentElement.classList.add('show-screen-page')
    return () => document.documentElement.classList.remove('show-screen-page')
  }, [])

  const index = useMemo(() => {
    if (!show || !state) return -1
    const byCue = show.deck.slides.findIndex(slide => slide.id === state.cueId)
    return byCue >= 0 ? byCue : Math.min(Number(state.index) || 0, show.deck.slides.length - 1)
  }, [show, state])

  const full = () => { if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {}) }
  const marks = state?.marks?.[screen] ?? []
  const cueId = show && index >= 0 ? show.deck.slides[index]?.id : null
  const video = state?.video?.cueId && state.video.cueId === cueId ? state.video : null
  const draft = state?.draft?.screen === screen ? state.draft.mark : null

  return <div className="show-screen" onClick={full}>
    {show && index >= 0 && !state.blank && <SlideView key={index} className="show-screen__slide" show={show} deck={show.deck} index={index} screen={screen} marks={marks} draft={draft}
      video={video} sound onVideo={onVideo} />}
    {held && !state?.blank && <p className="show-screen__sound">Sound is off · click here to turn it on</p>}
    {(!state || error) && <div className="show-screen__wait">
      {error ? <p>{error}</p> : <>
        <p><strong>{show?.deck.title || 'Loading…'}</strong></p>
        <p>{screenName(screen)} screen · waiting for the controller{link === 'unavailable' ? ' on this computer' : ''}</p>
        <p className="show-screen__tip">Click anywhere for full screen.</p>
      </>}
    </div>}
  </div>
}
