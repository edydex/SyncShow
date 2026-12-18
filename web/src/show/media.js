// Media: every picture and video the church's services and sermons have shown (the church server
// finds them in its services), with what planners pin, rename and hide, and files uploaded to keep.
// A slide that gave each language its own picture (welcome-en, welcome-ru) is one item, a pair.
import { churchApi, currentChurch, currentSession } from '../lib/church.js'

const MEDIA = 'community/service-documents/library/media'

async function readMedia(hidden) {
  try { return await churchApi(`${MEDIA}${hidden ? '?hidden=1' : ''}`) } catch (reason) {
    if (reason?.status === 404 || reason?.status === 405) return null
    throw reason
  }
}
// The editor asks once whether there is a library; Add a slide and the picture chooser then show it.
let latest = null
/** The library ({ items, hidden }), or null when the church server has none yet (before its update). */
export function listMedia({ hidden = false, fresh = false } = {}) {
  if (hidden) return readMedia(true)
  if (fresh || !latest || Date.now() - latest.at > 15000) {
    const promise = readMedia(false)
    latest = { at: Date.now(), promise }
    promise.catch(() => { if (latest?.promise === promise) latest = null })
  }
  return latest.promise
}

/** A change to one item (a name, kept at the top, hidden), answered with the library as it is now. */
export async function changeMedia(key, changes) {
  const library = await churchApi(MEDIA, { method: 'PUT', body: { key, ...changes } })
  latest = { at: Date.now(), promise: Promise.resolve(library) }
  return library
}

/** A file just uploaded, kept in Media; on a church server without Media, nothing happens. */
export const keepUpload = asset => changeMedia(asset.id, { asset }).catch(reason => { if (reason?.status !== 404 && reason?.status !== 405) throw reason })

/** Where the church server gives a library file (small: a preview for the grid). */
export const mediaPath = (assetId, small = false) => `${MEDIA}/assets/${encodeURIComponent(assetId)}${small ? '?size=small' : ''}`

// Previews need the signed-in session, which an <img> cannot send: fetched once, kept as object URLs.
const previews = new Map()
export function rememberPreview(assetId, url) { previews.set(assetId, Promise.resolve(url)) }
export function mediaPreview(record) {
  if (!record || record.kind === 'video') return Promise.resolve(null)
  if (!previews.has(record.id)) previews.set(record.id, (async () => {
    const church = currentChurch(), session = currentSession()
    if (!church || !session) return null
    const response = await fetch(`${church.apiBaseUrl}/${mediaPath(record.id, true)}`, { credentials: 'omit', headers: { Authorization: `Community ${session.token}` } })
    return response.ok ? URL.createObjectURL(await response.blob()) : null
  })().catch(() => null))
  return previews.get(record.id)
}

/** An item's screens, for "EN · RU" on a pair. */
const SHORT = { english: 'EN', russian: 'RU' }
export const pairLabel = item => {
  const screens = Object.keys(item.assets || {}).filter(screen => screen !== '*' && screen !== 'media')
  return new Set(screens.map(screen => item.assets[screen].id)).size > 1 ? screens.map(screen => SHORT[screen] || screen.slice(0, 2).toUpperCase()).join(' · ') : ''
}
export const isPair = item => Boolean(pairLabel(item))

/** An uploaded file as a library item, so it is put in a slide as one picked from Media. */
export const uploadedItem = asset => ({ key: asset.id, kind: asset.kind === 'video' ? 'video' : 'image', title: asset.altText || asset.fileName || '', assets: { '*': asset }, uses: 0, uploaded: true })

/**
 * The library in its parts: kept at the top, uploaded and not used yet, then by the service that
 * last showed each one (newest first). `search` keeps the ones whose name or file name has it.
 */
export function mediaSections(items, { search = '', kind = 'all' } = {}) {
  const words = search.trim().toLowerCase()
  const shown = items.filter(item => (kind === 'all' || item.kind === kind)
    && (!words || [item.title, ...Object.values(item.assets || {}).map(record => record.fileName)].some(text => String(text || '').toLowerCase().includes(words))))
  const sections = []
  const into = (key, title, item) => {
    let section = sections.find(found => found.key === key)
    if (!section) sections.push(section = { key, title, items: [] })
    section.items.push(item)
  }
  for (const item of shown) {
    if (item.pinned) into('pinned', 'Kept at the top', item)
    else if (!item.uses) into('new', 'Not used yet', item)
    else into(`service:${item.service?.syncId}`, serviceHeading(item.service), item)
  }
  return sections
}

/** "Sunday, December 14 · Morning service" (the year too, when it isn't this year). */
export function serviceHeading(service) {
  if (!service) return 'Used before'
  const date = service.date ? new Date(`${service.date}T12:00:00`) : null
  const day = date && !Number.isNaN(date.getTime()) ? date.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric',
    ...(date.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) }) : ''
  return [day, service.title].filter(Boolean).join(' · ') || 'Used before'
}
