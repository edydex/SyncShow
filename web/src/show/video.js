// A video slide on the Show page, as the desktop app runs it: the video opens paused on its first
// frame; the first Right or Space plays it; Space pauses or resumes; Right goes on to the next slide.
// The controller sends where the video is (playing from a point since a moment, or paused at a point)
// with the rest of the live state, and every screen showing the slide follows it.

/**
 * Further apart than this (in seconds), a screen jumps to where the controller says the video is.
 * Checked again while it plays, a screen is left alone unless it is well behind or ahead (a tab the
 * computer slowed down): starting a video takes each screen a moment, and a jump would show.
 */
export const DRIFT = 0.4
export const WANDER = 1.2

/** A video slide just opened: paused on its first frame. */
export const armed = cueId => ({ cueId, state: 'armed', at: 0, since: 0 })

/** Where the video is now, in seconds (never past its end, when that is known). */
export function positionOf(playback, now = Date.now(), duration = Infinity) {
  if (!playback || playback.state === 'armed') return 0
  const at = playback.state === 'playing' ? playback.at + Math.max(0, now - playback.since) / 1000 : playback.at
  return Math.max(0, Math.min(at, duration))
}

/** Played to the end (the last frame stays on screen). */
export const isOver = (playback, now = Date.now(), duration = Infinity) =>
  playback?.state === 'playing' && Number.isFinite(duration) && duration > 0 && positionOf(playback, now) >= duration - 0.05

export const play = (playback, now = Date.now(), duration = Infinity) => ({ cueId: playback.cueId, state: 'playing',
  at: isOver(playback, now, duration) ? 0 : positionOf(playback, now, duration), since: now })
export const pause = (playback, now = Date.now(), duration = Infinity) => ({ cueId: playback.cueId, state: 'paused', at: positionOf(playback, now, duration), since: now })
/** Back on the first frame, paused. */
export const toStart = playback => armed(playback.cueId)
/** Somewhere else in the video, still playing or paused as it was. */
export const seek = (playback, seconds, now = Date.now()) => ({ cueId: playback.cueId, state: playback.state === 'playing' ? 'playing' : 'paused', at: Math.max(0, seconds), since: now })

/**
 * Right ('right') or Space ('space') on a video slide: the new playback, or null when the key should
 * go on to the next slide (the video is playing or paused and Right was pressed, or it is over).
 */
export function forward(playback, input, now = Date.now(), duration = Infinity) {
  if (!playback || isOver(playback, now, duration)) return null
  if (playback.state === 'armed') return play(playback, now, duration)
  if (input !== 'space') return null
  return playback.state === 'playing' ? pause(playback, now, duration) : play(playback, now, duration)
}

/** 83 → "1:23"; an hour or more → "1:02:03". */
export function clock(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '–:––'
  const whole = Math.floor(seconds), h = Math.floor(whole / 3600), m = Math.floor(whole / 60) % 60, s = String(whole % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}

/**
 * Puts a <video> where the controller says: on its first frame, paused at a point, or playing from
 * the right point (a screen that opens late, or falls behind, jumps there). Answers play()'s promise
 * when it starts playing, so a browser that holds back the sound can be noticed.
 */
export function follow(clip, playback, now = Date.now(), tolerance = DRIFT) {
  if (!playback || playback.state === 'armed') {
    if (!clip.paused) clip.pause()
    if (clip.currentTime > 0) clip.currentTime = 0
    return null
  }
  const duration = Number.isFinite(clip.duration) ? clip.duration : Infinity
  const target = positionOf(playback, now, duration)
  const jumped = Math.abs(clip.currentTime - target) > tolerance
  if (jumped) clip.currentTime = target
  if (playback.state !== 'playing') { if (!clip.paused) clip.pause(); return null }
  // Past its end (by the controller's count), a screen a little behind plays on to its own end, and
  // one that already ended stays on the last frame (play() would start it again from the beginning).
  if (target >= duration || clip.ended) return null
  // After a jump it is asked to play again: a video that stalled (near its end, say) may not go on by itself.
  return clip.paused || jumped ? clip.play() : null
}
