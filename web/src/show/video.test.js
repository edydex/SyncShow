import { describe, expect, test } from 'vitest'
import { armed, clock, follow, forward, isOver, pause, play, positionOf, seek, toStart } from './video.js'

const T = 1_000_000

describe('a video slide on the Show page runs as in the desktop app', () => {
  test('the first Right or Space plays it; then Space pauses and resumes, and Right goes on', () => {
    const start = armed('cue-1')
    expect(positionOf(start, T)).toBe(0)
    const playing = forward(start, 'right', T, 60)
    expect(playing).toEqual({ cueId: 'cue-1', state: 'playing', at: 0, since: T })
    expect(forward(armed('cue-1'), 'space', T, 60)?.state).toBe('playing')
    expect(forward(playing, 'right', T + 5000, 60)).toBeNull()
    const paused = forward(playing, 'space', T + 5000, 60)
    expect(paused).toMatchObject({ state: 'paused', at: 5 })
    expect(positionOf(paused, T + 60_000)).toBe(5)
    expect(forward(paused, 'right', T + 9000, 60)).toBeNull()
    const again = forward(paused, 'space', T + 9000, 60)
    expect(again).toMatchObject({ state: 'playing', at: 5, since: T + 9000 })
    expect(positionOf(again, T + 11_500, 60)).toBe(7.5)
  })

  test('a video that played to the end stays on its last frame; Right or Space goes on, Play starts it again', () => {
    const playing = play(armed('cue-1'), T, 30)
    expect(isOver(playing, T + 29_000, 30)).toBe(false)
    expect(isOver(playing, T + 31_000, 30)).toBe(true)
    expect(positionOf(playing, T + 40_000, 30)).toBe(30)
    expect(forward(playing, 'space', T + 31_000, 30)).toBeNull()
    expect(forward(playing, 'right', T + 31_000, 30)).toBeNull()
    expect(play(playing, T + 31_000, 30)).toMatchObject({ state: 'playing', at: 0, since: T + 31_000 })
    // Its length unknown (it didn't load here), it is never counted as over.
    expect(isOver(playing, T + 99_000)).toBe(false)
  })

  test('back to the start, and moving through it, keep it playing or paused as it was', () => {
    const playing = play(armed('cue-1'), T)
    expect(toStart(playing)).toEqual(armed('cue-1'))
    expect(seek(playing, 12, T + 1000)).toEqual({ cueId: 'cue-1', state: 'playing', at: 12, since: T + 1000 })
    expect(seek(pause(playing, T + 3000), 20, T + 4000)).toMatchObject({ state: 'paused', at: 20 })
    expect(seek(armed('cue-1'), 8, T)).toMatchObject({ state: 'paused', at: 8 })
  })

  test('times read as minutes and seconds', () => {
    expect([clock(0), clock(9.7), clock(83), clock(3723), clock(NaN)]).toEqual(['0:00', '0:09', '1:23', '1:02:03', '–:––'])
  })
})

describe('a screen follows where the controller says the video is', () => {
  const clip = (values = {}) => ({ paused: true, ended: false, currentTime: 0, duration: 60, played: 0,
    pause() { this.paused = true }, play() { this.paused = false; this.played++; return Promise.resolve() }, ...values })

  test('a screen opened late, or one that fell behind, jumps to the right place; a small difference is left alone', () => {
    const video = clip()
    follow(video, { state: 'playing', at: 10, since: T }, T + 20_000)
    expect(video).toMatchObject({ currentTime: 30, paused: false, played: 1 })
    video.currentTime = 30.2
    follow(video, { state: 'playing', at: 10, since: T }, T + 20_000)
    expect(video).toMatchObject({ currentTime: 30.2, played: 1 })
  })

  test('paused, on the first frame, or past the end, it does not play', () => {
    const video = clip({ paused: false, currentTime: 14 })
    follow(video, { state: 'paused', at: 12, since: T }, T + 5000)
    expect(video).toMatchObject({ paused: true, currentTime: 12 })
    follow(video, null, T)
    expect(video).toMatchObject({ paused: true, currentTime: 0 })
    follow(video, { state: 'playing', at: 0, since: T }, T + 90_000)
    expect(video).toMatchObject({ paused: true, currentTime: 60, played: 0 })
  })

  test('a screen that reached the end a moment early stays on its last frame, but Play again starts it over', () => {
    const video = clip({ ended: true, currentTime: 60 })
    expect(follow(video, { state: 'playing', at: 0, since: T }, T + 59_800)).toBeNull()
    expect(video.played).toBe(0)
    const restarted = clip({ ended: true, currentTime: 60 })
    Object.defineProperty(restarted, 'currentTime', { get() { return this.time ?? 60 }, set(value) { this.time = value; this.ended = false } })
    follow(restarted, { state: 'playing', at: 0, since: T }, T)
    expect(restarted).toMatchObject({ time: 0, paused: false, played: 1 })
  })
})

test('checked again while it plays, a screen a little behind is left alone; one well behind catches up', () => {
  const video = { paused: false, ended: false, currentTime: 9.4, duration: 60, pause() { this.paused = true }, play() { this.paused = false; return Promise.resolve() } }
  follow(video, { state: 'playing', at: 0, since: T }, T + 10_000, 1.2)
  expect(video.currentTime).toBe(9.4)
  video.currentTime = 8
  follow(video, { state: 'playing', at: 0, since: T }, T + 10_000, 1.2)
  expect(video.currentTime).toBe(10)
})

test('a screen a little behind at the end plays on to its own end', () => {
  const video = { paused: false, ended: false, currentTime: 59.5, duration: 60, pause() { this.paused = true }, play() { this.paused = false; return Promise.resolve() } }
  follow(video, { state: 'playing', at: 0, since: T }, T + 61_000, 1.2)
  expect(video).toMatchObject({ paused: false, currentTime: 59.5 })
})
