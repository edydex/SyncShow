// The church's songs and sermons, as the church workspace keeps them. Songs are the church server's
// own song records (the server turns the lyrics into slides); sermons are made and listed through
// the workspace's "Prepare a sermon" requests, and their slides are a service document of their own.
import { churchApi, currentChurch, currentSession } from '../lib/church.js'

/** A request to the church server's records, which explain a refusal in their own way. */
export async function records(path, { method = 'GET', body } = {}) {
  const church = currentChurch(), session = currentSession()
  if (!church || !session) throw new Error('Sign in first.')
  const response = await fetch(`${church.apiBaseUrl}/${path}`, { method, credentials: 'omit', cache: 'no-store',
    headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}), Authorization: `Community ${session.token}` },
    body: body ? JSON.stringify(body) : undefined })
  const result = await response.json().catch(() => ({}))
  if (!response.ok) {
    const first = result.errors?.[0]
    const field = first?.data?.errors?.[0]
    const message = response.status === 403 ? 'Your access does not include this. Ask your church’s administrator.'
      : field?.message ? `${field.label || field.path}: ${field.message}` : first?.message || result.message || 'Something went wrong. Please try again.'
    const error = new Error(message)
    error.status = response.status
    error.path = field?.path
    throw error
  }
  return result
}

// ── Songs ────────────────────────────────────────────────────────────────────────────────────────

const LISTED = ['title', 'russianTitle', 'authors', 'tags', 'songbookVisibility', 'updatedAt']

// A song's categories: who sings it. Each church names its own; these four come first. Church servers
// before categories stored only the first three, in lowercase, and still expect them that way.
export const SONG_CATEGORIES = ['Communal', 'Choir', 'Solo', 'Youth']
const STORED = { communal: 'communal', choir: 'choir', solo: 'solo' }
export const MAX_CATEGORY_LENGTH = 40

/** Categories as people read them: tidied, a starting one in its usual spelling, each once. */
export function categoryNames(values) {
  const seen = new Set(), names = []
  for (const value of Array.isArray(values) ? values : []) {
    if (typeof value !== 'string') continue
    const typed = value.replace(/\s+/g, ' ').trim()
    const name = SONG_CATEGORIES.find(known => known.toLowerCase() === typed.toLowerCase()) ?? typed
    if (!name || seen.has(name.toLowerCase())) continue
    seen.add(name.toLowerCase()); names.push(name)
  }
  return names
}
const storedCategory = name => STORED[name.toLowerCase()] ?? name
// What a church server before categories answers, in words, when given another one.
export const OLDER_SERVER_CATEGORIES = 'For now the church server saves only Communal, Choir and Solo. Other categories, like Youth, can be saved after its next update.'

const sameCategories = (a, b) => JSON.stringify(categoryNames(a).map(name => name.toLowerCase()).sort()) === JSON.stringify(categoryNames(b).map(name => name.toLowerCase()).sort())

/** What saving a row of the songs table sends: its categories and publication status, only if they changed. */
export function songRowChange(song, draft) {
  const change = {}
  if (!sameCategories(song.categories, draft.categories)) change.tags = categoryNames(draft.categories).map(storedCategory)
  if (draft.songbook && draft.songbook !== song.songbook) change.songbookVisibility = draft.songbook
  return change
}
export const SONG_FIELDS = ['title', 'russianTitle', 'lyrics', 'russianLyrics', 'authors', 'chordSheet', 'russianChordSheet', 'songbookVisibility', 'defaultSongLanguage',
  'tags', 'key', 'tempo', 'alternateTitles', 'description', 'rightsStatus', 'ccliNumber', 'copyright', 'rightsNotes', 'sourceUrl']

// The saved copy of the song list. Its name changes whenever what a listed song holds changes, so a
// copy saved by an earlier libre.show is never read as the new kind.
export const SONGS = 'show/songs-v2'

/** Every song of the church that isn't archived, by title. */
export async function listSongs() {
  const select = LISTED.map(field => `select[${field}]=true`).join('&')
  const result = await records(`songs?depth=0&limit=2000&sort=title&where[status][not_equals]=archived&${select}`)
  return result.docs.map(song => ({ id: song.id, title: song.title, russianTitle: song.russianTitle || '', authors: song.authors || [], categories: categoryNames(song.tags),
    songbook: song.songbookVisibility, updatedAt: song.updatedAt }))
}

export const readSong = id => records(`songs/${encodeURIComponent(id)}?depth=0`)

/** The song as the form shows it: lists as text, missing values empty. */
export function songForm(song = {}) {
  const form = {}
  for (const field of SONG_FIELDS) form[field] = song[field] ?? ''
  form.authors = (song.authors || []).join(', ')
  form.alternateTitles = (song.alternateTitles || []).join(', ')
  form.tags = categoryNames(song.tags)
  form.songbookVisibility = song.songbookVisibility || 'members'
  form.defaultSongLanguage = song.defaultSongLanguage || 'ru'
  form.rightsStatus = song.rightsStatus || 'needs-review'
  form.tempo = song.tempo == null ? '' : String(song.tempo)
  return form
}

const list = text => String(text || '').split(/[,\n]/).map(part => part.trim()).filter(Boolean)

/** What the server stores for the form (only what changed since the stored song `before`, if given). */
export function songRecord(form, before = null) {
  const record = { ...form, authors: list(form.authors), alternateTitles: list(form.alternateTitles), tempo: form.tempo === '' ? null : Number(form.tempo),
    tags: categoryNames(form.tags).map(storedCategory) }
  for (const field of ['title', 'russianTitle']) record[field] = String(record[field] || '').trim()
  if (!before) return record
  const old = songRecord(songForm(before))
  return Object.fromEntries(Object.entries(record).filter(([field, value]) => JSON.stringify(value) !== JSON.stringify(old[field])))
}

/** Slides the lyrics make: blank lines separate them. */
export const slideCount = lyrics => String(lyrics || '').split(/\n\s*\n/).filter(part => part.trim()).length

// ── Sermons ──────────────────────────────────────────────────────────────────────────────────────

export const listSermons = () => churchApi('community/sermon-presentations')

/** A new sermon (as "Prepare a sermon" makes them); its slides are prepared next. */
export function createSermon({ title, speaker, language, serviceDate, preacherId }) {
  return churchApi('community/sermon-drafts', { method: 'POST', body: { title: title.trim(), speaker: speaker.trim(), language, serviceDate,
    requestId: globalThis.crypto.randomUUID(), ...(preacherId ? { preacherId: Number(preacherId) } : {}) } })
}

/** A sermon's title, speaker and date, changed against the revision that was listed. */
export function saveSermonDetails(item, { title, speaker, serviceDate }) {
  return churchApi(`community/sermon-presentations/${encodeURIComponent(item.syncId)}`, { method: 'PATCH',
    body: { title: title.trim(), speaker: speaker.trim(), serviceDate, baseRevision: item.revision } })
}

/** Someone from the directory as the preacher, or nobody. */
export const setSermonPreacher = (syncId, personId) => churchApi(`community/sermon-presentations/${encodeURIComponent(syncId)}/preacher`,
  { method: 'POST', body: { personId: personId ? Number(personId) : null } })

/** A sermon leaves the lists for good (services that include it keep their slides). */
export const archiveSermon = item => churchApi(`community/sermon-presentations/${encodeURIComponent(item.syncId)}/archive`,
  { method: 'POST', body: { baseRevision: item.revision } })

/** A sermon's slides: made on first opening, then edited like a service. */
export async function openSermonSlides(syncId) {
  await churchApi(`community/sermon-presentations/${encodeURIComponent(syncId)}`, { method: 'POST', body: {} })
  return `slides-${syncId}`
}

export const nextSunday = () => { const next = new Date(); next.setDate(next.getDate() + ((7 - next.getDay()) % 7 || 7)); return next.toISOString().slice(0, 10) }
