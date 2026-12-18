// The slide code is SyncShow's own (vendor/show-core, built by scripts/build-show-core.mjs), so a
// slide here looks exactly as it will on the projector. It is large, so it loads only on Show pages.
import { churchApi, currentChurch, currentSession } from '../lib/church.js'
import { groupsOf } from './parts.js'

let loading = null
export function loadShowCore() {
  // The canvas layout must be on window before the renderer is used for a free-form slide. Loaded as a
  // plain script it puts itself there; in the built site it is a module that exports itself instead.
  loading ||= import('../../vendor/show-core/canvas-layout.js').then(layout => {
    window.SyncShowCanvasLayout ||= layout.default?.BRACE_PATH ? layout.default : layout.BRACE_PATH ? layout : undefined
    if (!window.SyncShowCanvasLayout) throw new Error('The free-form slide code did not load.')
  }).then(() => Promise.all([
    import('../../vendor/show-core/show-core.js'),
    import('../../vendor/show-core/native-cue-renderer.js'),
    import('../../vendor/show-core/native-scene.css'),
  ])).then(([core]) => ({ core: core.default, renderer: window.SyncShowNativeCueRenderer }))
  return loading
}

export const CANVAS = { width: 1920, height: 1080 }

/** A service's slides, in show order, from the document the church server keeps. */
export function deckFromDocument(core, serviceDocument) {
  const { project } = core.parseHeritageServiceDocumentSource(serviceDocument.documentSource, { requireCanonical: false })
  // A new service has no slides yet; it still opens.
  const compiled = core.compileServiceProject(project, { allowEmpty: true })
  const groups = groupsOf(project)
  const slides = compiled.cueIds.map((id, index) => {
    const cue = compiled.cues[id]
    return { id, index, cue, kind: cue.kind, title: cue.title || '', group: (cue.groupPath || []).filter(Boolean), groupIds: groups(cue.itemId) }
  })
  // The audience screens; the stage-facing screen (for singers and the speaker) is the media one.
  const screens = project.channelIds.filter(id => id !== 'media')
  const stage = project.channelIds.includes('media') ? 'media' : null
  return { syncId: serviceDocument.syncId, revision: serviceDocument.revision, title: project.title || 'Service', date: project.serviceDate || '', project, slides, screens, stage }
}

/** One slide drawn for one screen, as SyncShow's projector would. */
export function sceneFor(core, deck, index, screen) {
  const slide = deck.slides[index]
  if (!slide) return null
  try {
    return core.compileNativeCueScene(slide.cue, screen, { ...CANVAS, nextCue: deck.slides[index + 1]?.cue || null, presentation: deck.project.presentation })
  } catch {
    return { schemaVersion: 3, kind: 'syncshow-native-cue-scene', cueId: slide.id, sourceKind: slide.kind, canvas: CANVAS, layout: 'blank', background: '#000000' }
  }
}

export const screenName = id => ({ english: 'English', russian: 'Русский', media: 'Stage-facing' }[id] || id)

/** Every picture or video a scene shows (by asset id). */
export function sceneAssets(scene) {
  const found = new Set()
  JSON.stringify(scene, (_key, value) => { if (typeof value === 'string' && /^sha256:[a-f0-9]{64}$/.test(value)) found.add(value); return value })
  return [...found]
}

// Pictures need the signed-in session, which an <img> cannot send, so they are fetched once and
// kept as object URLs for as long as the page is open.
const assetUrls = new Map()
// A service opened through a view-only link fetches its pictures through the link, without sign-in.
const linkPictures = new Map()
export function setLinkPictures(syncId, pictureUrl) { linkPictures.set(syncId, pictureUrl) }
export async function assetUrl(syncId, assetId) {
  const key = `${syncId}|${assetId}`
  if (!assetUrls.has(key) && linkPictures.has(syncId)) assetUrls.set(key, fetch(linkPictures.get(syncId)(assetId), { credentials: 'omit' })
    .then(async response => response.ok ? URL.createObjectURL(await response.blob()) : null).catch(() => null))
  if (!assetUrls.has(key)) assetUrls.set(key, (async () => {
    const church = currentChurch(), session = currentSession()
    if (!church || !session) return null
    const response = await fetch(`${church.apiBaseUrl}/community/service-documents/${encodeURIComponent(syncId)}/assets/${encodeURIComponent(assetId)}`,
      { credentials: 'omit', headers: { Authorization: `Community ${session.token}` } })
    return response.ok ? URL.createObjectURL(await response.blob()) : null
  })().catch(() => null))
  return assetUrls.get(key)
}

/**
 * Pictures and videos a slide brought from elsewhere (a prepared sermon, a slide saved in Media)
 * show from there until the service is saved with them.
 */
export function borrowAssets(syncId, assetIds, pathFor) {
  for (const assetId of assetIds) assetUrls.set(`${syncId}|${assetId}`, (async () => {
    const church = currentChurch(), session = currentSession()
    if (!church || !session) return null
    const response = await fetch(`${church.apiBaseUrl}/${pathFor(assetId)}`, { credentials: 'omit', headers: { Authorization: `Community ${session.token}` } })
    return response.ok ? URL.createObjectURL(await response.blob()) : null
  })().catch(() => null))
}

/**
 * The service's videos, fetched one after another as soon as it opens, so a video slide is ready
 * when it comes (a video can be large; pictures are quick enough to fetch when their slide shows).
 */
export async function fetchVideosAhead(deck) {
  const ids = new Set(deck.slides.filter(slide => slide.kind === 'video').map(slide => deck.project.items?.[slide.cue.itemId]?.assetId).filter(Boolean))
  for (const id of ids) await assetUrl(deck.syncId, id)
}

/** A picture's bytes, as the church server keeps it for a service. */
export async function readAssetBytes(syncId, assetId) {
  const church = currentChurch(), session = currentSession()
  if (!church || !session) throw new Error('Sign in first.')
  const response = await fetch(`${church.apiBaseUrl}/community/service-documents/${encodeURIComponent(syncId)}/assets/${encodeURIComponent(assetId)}`,
    { credentials: 'omit', cache: 'no-store', headers: { Authorization: `Community ${session.token}` } })
  if (!response.ok) throw new Error(`A picture could not be read from the church server (${response.status}).`)
  return new Uint8Array(await response.arrayBuffer())
}

/**
 * Slides copied from a service into a template being built show the service's pictures: the copies
 * already on this page (uploaded here, not saved yet), else the service's own.
 */
export function shareAssets(fromSyncId, toKey, assetIds) {
  for (const assetId of assetIds) assetUrls.set(`${toKey}|${assetId}`, assetUrls.get(`${fromSyncId}|${assetId}`) || assetUrl(fromSyncId, assetId))
}

/** A picture just uploaded from this device shows from the device until the service is saved. */
export function rememberAssetUrl(syncId, assetId, url) { assetUrls.set(`${syncId}|${assetId}`, Promise.resolve(url)) }

export async function loadDeck(syncId) {
  const [{ core, renderer }, result] = await Promise.all([loadShowCore(), churchApi(`community/service-documents/${encodeURIComponent(syncId)}`)])
  return { core, renderer, deck: deckFromDocument(core, result.serviceDocument) }
}
