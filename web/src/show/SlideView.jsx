import { useEffect, useMemo, useRef, useState } from 'react'
import { CANVAS, assetUrl, sceneAssets, sceneFor } from './core.js'
import { indexWords, isDark, markLayer, paintMarks, wordBoxes } from './marks.js'
import { WANDER, follow } from './video.js'

/** Stops waiting for a click to turn the sound on; answers whether it was waiting. */
function letGo(holding) {
  const listener = holding.current
  if (!listener) return false
  holding.current = null
  window.removeEventListener('pointerdown', listener, true)
  window.removeEventListener('keydown', listener, true)
  return true
}

const EMPTY_PICTURE = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'

/**
 * One slide, drawn by SyncShow's projector renderer, with its marks on top. `onView` gets what
 * marking needs (the words, their boxes, a way to turn screen points into slide units).
 *
 * A video slide follows `video` (where the controller says the video is). Only a screen that is
 * given `sound` plays it aloud, and only if the slide puts the sound on that screen; previews are
 * silent. `onVideo` hears the video's length, and whether the browser held the sound back.
 */
export default function SlideView({ show, deck, index, screen, marks = [], draft = null, animate = true, onView, video = null, sound = false, onVideo, className = '' }) {
  const { core, renderer } = show
  const host = useRef(null)
  const [view, setView] = useState(null)
  const seen = useRef(new Set())
  const clip = useRef(null)
  const [clipReady, setClipReady] = useState(0)
  const heard = useRef(onVideo)
  heard.current = onVideo
  // While the browser holds the sound back: what turns it on at the next click or key.
  const holding = useRef(null)
  const scene = useMemo(() => sceneFor(core, deck, index, screen), [core, deck, index, screen])

  useEffect(() => {
    if (!scene || !host.current) return undefined
    let live = true, built = null, observer = null
    const container = host.current
    ;(async () => {
      const urls = {}
      await Promise.all(sceneAssets(scene).map(async id => { urls[id] = await assetUrl(deck.syncId, id) }))
      if (!live) return
      // A picture that can't be fetched leaves its place empty; the rest of the slide still shows.
      try { built = renderer.buildScene(scene, { resolveAssetUrl: id => urls[id] || EMPTY_PICTURE }) } catch (reason) {
        // Say so on the slide rather than leaving it black.
        const note = document.createElement('p')
        note.className = 'show-slide__note'
        note.textContent = 'This slide shows only in the libre.show desktop app.'
        container.replaceChildren(note)
        console.warn('Slide could not be drawn', reason)
        return
      }
      container.replaceChildren(built.element)
      // A slide in a hidden box (the next-slide preview on a sideways phone) has nothing to fit yet.
      // The renderer keeps each text box's last height limit when it fits the words again, so a slide
      // that grows (a phone turned sideways, a screen window made full screen) would cut its words
      // off at the old size: the limits go before each fit, and the fit sets them anew.
      const relayout = () => {
        try {
          for (const node of built.element.querySelectorAll('[style*="max-height"]')) node.style.maxHeight = ''
          built.relayout(); return true
        } catch { return false /* no size yet; the next resize fits it */ }
      }
      await built.prepare().catch(() => {})
      await document.fonts?.ready
      if (!live) return
      // A box that is still being laid out (a page that just changed) gets a few frames to take its size.
      for (let frame = 0; frame < 30 && live && !relayout(); frame++) await new Promise(resolve => requestAnimationFrame(resolve))
      if (!live) return
      const found = built.element.querySelector('video')
      if (found) {
        if (!sound) found.muted = true
        clip.current = found
        setClipReady(value => value + 1)
        heard.current?.({ duration: found.duration })
      }
      const surface = built.element.querySelector('.native-scene-surface')
      const words = indexWords(surface)
      const under = markLayer(surface, CANVAS, true), over = markLayer(surface, CANVAS, false)
      const measure = () => {
        const frame = surface.getBoundingClientRect()
        return { surface, words, under, over, dark: isDark(scene.background), boxes: wordBoxes(surface, words, CANVAS),
          scale: frame.width / CANVAS.width || 1,
          // A point on the screen, in slide units.
          toSlide: (clientX, clientY) => { const rect = surface.getBoundingClientRect(), scale = rect.width / CANVAS.width || 1
            return { x: (clientX - rect.left) / scale, y: (clientY - rect.top) / scale } } }
      }
      seen.current = new Set()
      setView(measure())
      observer = new ResizeObserver(() => { if (!live) return; relayout(); setView(measure()) })
      observer.observe(container)
      observer.observe(built.element)
    })()
    return () => {
      live = false; clip.current = null
      if (letGo(holding)) heard.current?.({ held: false })
      observer?.disconnect(); built?.destroy?.(); container.replaceChildren()
    }
  }, [scene, renderer, deck.syncId, sound])

  // The video goes where the controller says, and is checked every few seconds while it plays.
  const { state: playState, at: playAt, since: playSince } = video || {}
  useEffect(() => {
    const element = clip.current
    if (!element) return undefined
    const playback = playState ? { state: playState, at: playAt, since: playSince } : null
    let current = true
    const apply = (tolerance = undefined) => follow(element, playback, Date.now(), tolerance)?.catch(reason => {
      // The browser won't play sound before someone clicks in this window: play it silently until then.
      if (!current || reason?.name !== 'NotAllowedError' || element.muted || holding.current) return
      element.muted = true
      element.play().catch(() => {})
      heard.current?.({ held: true })
      const listener = () => { letGo(holding); element.muted = false; heard.current?.({ held: false }) }
      holding.current = listener
      window.addEventListener('pointerdown', listener, true)
      window.addEventListener('keydown', listener, true)
    })
    apply()
    const timer = playState === 'playing' ? setInterval(() => apply(WANDER), 3000) : null
    return () => { current = false; if (timer) clearInterval(timer) }
  }, [playState, playAt, playSince, clipReady])

  useEffect(() => {
    if (!view) return
    const all = draft ? [...marks, draft] : marks
    // Marks already on screen when this slide opened appear at once; new ones draw in.
    if (!animate) for (const mark of all) if (mark.id) seen.current.add(mark.id)
    paintMarks(view, all, seen.current)
    onView?.(view)
  }, [view, marks, draft, animate, onView])

  return <div className={`show-slide ${className}`} ref={host} />
}
