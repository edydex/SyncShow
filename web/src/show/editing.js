// Editing a service in the Show editor, with the workspace planner's own steps (bundled in
// vendor/show-core), so a service built here is the same as one built in the workspace.
import { churchApi, currentChurch, currentSession } from '../lib/church.js'
import { records, songRecord } from './library.js'

export const uuid = () => globalThis.crypto.randomUUID()
const copy = value => JSON.parse(JSON.stringify(value))

/** As the planner does when it opens a service. */
export const prepareLoaded = (core, project) => core.preparePlannerPresentation(project, { paginateItemIds: new Set() }).project

/** As the planner does after adding: new passages are split into slide-sized pages. */
export function prepareAdded(core, before, after) {
  const added = new Set(Object.keys(after.items).filter(id => !before.items[id]))
  return core.preparePlannerPresentation(after, { paginateItemIds: added }).project
}

/** The slide rows the planner shows, for one screen's language. */
export const rowsFor = (core, project, screen) => core.plannerSlides(project, screen)

/** A row's slide for SlideView (it draws from a deck of compiled slides). */
export function deckFor(core, project, syncId) {
  const compiled = core.compileServiceProject(project, { allowEmpty: true })
  const slides = compiled.cueIds.map((id, index) => ({ id, index, cue: compiled.cues[id], kind: compiled.cues[id].kind, title: compiled.cues[id].title || '', group: [] }))
  return { syncId, revision: null, title: project.title, project, slides, screens: project.channelIds.filter(id => id !== 'media') }
}

const ROLE_LABELS = { title: 'Title', body: 'Text', lyrics: 'Words', subtitle: 'Subtitle', credit: 'Credit' }

/** The grey words an empty part of a sermon slide shows while editing. They never go to the screens. */
export const GUIDES = { title: 'Sermon title', subtitle: 'Subtitle (optional)', heading: 'Heading (optional)', text: 'Click to add your text',
  credit: 'Author / source (optional)', point: 'Add point…', subpoint: 'Add sub-point…' }

const SERMON_SLIDES = ['title', 'point', 'quote']

/**
 * What can be typed on a slide in one language: each field's label, its text, and the change
 * that writes it. A sermon slide's empty parts carry the grey words (`placeholder`) shown in
 * their place, and a main point's outline is one field per row, with rows for the next point and
 * sub-point (`expanded` opens a sub-point under an earlier point). Fields marked `hidden` are
 * not drawn on the slide.
 */
export function slideFields(core, project, row, screen, { expanded = null, source = false } = {}) {
  const item = project.items[row.itemId]
  if (!item || !row.cue) return { fields: [], note: '' }
  if (item.kind === 'sermon' && SERMON_SLIDES.includes(item.sermonTemplate)) return sermonFields(core, project, row, screen, expanded, source)
  if (item.sermonTemplate === 'other') return { fields: [], note: '', canvas: true }
  const blocks = row.cue.channels?.[screen]?.blocks || []
  if (item.kind === 'bible') {
    // The words as shown (verse numbers included); a change is kept for this service only.
    const fields = blocks.flatMap((block, index) => {
      if (block.type !== 'bible') return []
      const display = core.scriptureDisplay(block, row.cue.presetId)
      return [{ key: `${row.id}|${screen}|${index}`, label: 'Bible text', value: display.text, spans: display.spans, canFormat: true, multiline: true,
        apply: (current, text, styled) => {
          const fresh = rowsFor(core, current, screen).find(other => other.id === row.id) || row
          return core.editPlannerSlide(current, fresh, screen, index, text, styled ?? core.remapTextSpans(display.text, text, display.spans))
        } }]
    })
    return { fields, note: '' }
  }
  if (item.kind === 'video') return { fields: [], note: 'The video opens paused. On the Show page and in the desktop app, the first Right or Space plays it; Space pauses or resumes; Right goes on to the next slide.' }
  if (item.kind === 'blank' || item.kind === 'picture') return { fields: [], note: '' }
  const fields = []
  blocks.forEach((block, index) => {
    if (block.type !== 'text' || !core.editablePreviewBlock(project, row, screen, block)) return
    // As in the workspace, sermon and notice words can be formatted; song words cannot.
    const canFormat = item.kind === 'sermon' || item.kind === 'notice'
    fields.push({ key: `${row.id}|${screen}|${index}`, label: ROLE_LABELS[block.role] || 'Text', value: block.text, spans: canFormat ? block.spans || [] : [], canFormat,
      multiline: block.role !== 'title' && block.role !== 'credit',
      apply: (current, text, styled) => {
        // The row's cue must come from the project being changed.
        const fresh = rowsFor(core, current, screen).find(other => other.id === row.id) || row
        return core.editPlannerSlide(current, fresh, screen, index, text, canFormat ? styled ?? core.remapTextSpans(block.text, text, block.spans || []) : undefined)
      } })
  })
  return { fields, note: item.kind === 'song' && !fields.length ? 'These words follow another screen.' : '' }
}

/**
 * A quote's name in the slide list is its first words. Words cleared in one language leave the other
 * language's; cleared in every language (a template's slide left empty for that week's words), the kind.
 */
function renamedQuote(core, project, id) {
  const item = project.items[id]
  if (item?.sermonTemplate !== 'quote') return project
  const shown = project.channelIds.flatMap(channel => [item.textByChannel?.[channel], item.titlesByChannel?.[channel]]).filter(text => text?.trim())
  // Its name still comes from words on the slide.
  if (item.title === 'Quote / text' ? !shown.length : shown.some(text => text.includes(item.title))) return project
  const title = shown.length ? shown[0].trim().split('\n')[0].slice(0, 200) : 'Quote / text'
  const next = copy(project)
  next.items[id].title = title
  return core.normalizeServiceProject(next)
}

/** A sermon title, main point or quote: its words as the sermon gives them (a point inherits the outline so far). */
function sermonFields(core, project, row, screen, expanded, source) {
  const id = row.itemId, item = project.items[id]
  const resolved = core.resolveSermonContext(project)[id]?.item || item
  const part = (field, label, value, spans, placeholder, options = {}) => ({ key: `${id}|${screen}|${field}`, part: field, label, value: value || '', spans: spans || [], placeholder,
    canFormat: field === 'heading' || field === 'body', multiline: field === 'body', ...options,
    apply: (current, text, styled) => renamedQuote(core, core.editTemplateField(current, id, screen, field, text, field === 'credit' ? [] : styled ?? core.remapTextSpans(value || '', text, spans || [])), id) })
  const heading = resolved.titlesByChannel?.[screen] || '', headingSpans = resolved.titleSpansByChannel?.[screen]
  const body = resolved.textByChannel?.[screen] || '', bodySpans = resolved.spansByChannel?.[screen]
  if (item.sermonTemplate === 'title') {
    // A title shown only as its picture still names the sermon: the points after it take it as their heading.
    const hidden = item.sermonPresentation?.showText === false
    const title = part('heading', 'Sermon title', heading, headingSpans, GUIDES.title, hidden ? { hidden } : { joined: 'title' })
    return { fields: hidden ? [title] : [title, part('body', 'Subtitle', body, bodySpans, GUIDES.subtitle, { joined: 'subtitle' })], note: '' }
  }
  // A quote's source (bottom right) shows on the slide once it has words, or when asked for: most quotes have none.
  const credit = item.quoteSourcesByChannel?.[screen] ?? ''
  if (item.sermonTemplate === 'quote') return { fields: [part('heading', 'Heading', heading, headingSpans, GUIDES.heading), part('body', 'Text', body, bodySpans, GUIDES.text),
    ...(credit.trim() || source ? [part('credit', 'Source', credit, [], GUIDES.credit, { canFormat: false })] : [])], note: '' }
  // A main point: its heading, then the outline row by row, as in the workspace's outline editor.
  const rows = core.outlineEditorRows(core.parseOutline(body, bodySpans || []), expanded).map(({ row: line, addSubpoint }, index) => ({
    key: `${id}|${screen}|row|${line.id}`, part: 'row', index, kind: line.kind, parentId: line.parentId, prefix: line.prefix, prefixSpans: line.prefixSpans,
    label: line.kind === 'subpoint' ? `Sub-point ${line.marker}` : line.kind === 'point' ? `Point ${line.marker}` : 'Outline text',
    value: line.text, spans: line.spans, placeholder: line.kind === 'subpoint' ? GUIDES.subpoint : GUIDES.point, guide: Boolean(line.guide),
    addSubpoint: addSubpoint ? { id: addSubpoint.id, marker: addSubpoint.marker, parentId: addSubpoint.parentId, key: `${id}|${screen}|row|${addSubpoint.id}` } : null,
    canFormat: true, multiline: false,
    apply: (current, text, styled) => {
      const now = core.resolveSermonContext(current)[id]?.item
      const lines = core.parseOutline(now?.textByChannel?.[screen] || '', now?.spansByChannel?.[screen] || [])
      const next = core.serializeOutline(core.updateOutlineRow(lines, line.id, text, styled ?? core.remapTextSpans(line.text, text, line.spans)))
      return core.editTemplateField(current, id, screen, 'body', next.text, next.spans)
    } }))
  // The whole outline as one text, for suggestions made before points were typed row by row.
  return { fields: [part('heading', 'Heading', heading, headingSpans, GUIDES.heading), ...rows, part('body', 'Points', body, bodySpans, '', { hidden: true })], note: '' }
}

/**
 * The service as the editor draws it: the chosen sermon slide's empty parts hold their grey
 * words, and a main point's outline has its guide rows. Only for drawing; never saved.
 */
export function guidedProject(project, row, screen, fields) {
  const item = project.items[row?.itemId]
  if (item?.kind !== 'sermon' || !SERMON_SLIDES.includes(item.sermonTemplate) || !fields.some(field => field.placeholder && !field.hidden)) return project
  const shown = copy(item)
  const put = (texts, styles, field) => {
    shown[texts] = { ...shown[texts], [screen]: field.value || field.placeholder }
    shown[styles] = { ...shown[styles], [screen]: field.value ? field.spans : [] }
  }
  for (const field of fields) {
    if (field.hidden) continue
    if (field.part === 'heading') put('titlesByChannel', 'titleSpansByChannel', field)
    else if (field.part === 'body') put('textByChannel', 'spansByChannel', field)
    else if (field.part === 'credit') shown.quoteSourcesByChannel = { ...shown.quoteSourcesByChannel, [screen]: field.value || field.placeholder }
  }
  const lines = fields.filter(field => field.part === 'row')
  if (lines.length) {
    const outline = serializeRows(lines.map(field => ({ prefix: field.prefix, prefixSpans: field.prefixSpans, text: field.value || field.placeholder, spans: field.value ? field.spans : [] })))
    shown.textByChannel = { ...shown.textByChannel, [screen]: outline.text }
    shown.spansByChannel = { ...shown.spansByChannel, [screen]: outline.spans }
  }
  // Drawn as written here, not as inherited from the slides before.
  if (item.sermonTemplate !== 'title') shown.sermonInheritance = { ...shown.sermonInheritance, [screen]: { heading: false, pointKeys: [] } }
  return { ...project, items: { ...project.items, [item.id]: shown } }
}

/** Outline rows back to one text with its spans, as the workspace saves an outline. */
function serializeRows(rows) {
  let text = ''
  const spans = []
  for (const row of rows) {
    if (text) text += '\n'
    const offset = text.length
    text += row.prefix + row.text
    spans.push(...(row.prefixSpans || []).map(span => ({ ...span, start: span.start + offset, end: span.end + offset })),
      ...(row.spans || []).map(span => ({ ...span, start: span.start + offset + row.prefix.length, end: span.end + offset + row.prefix.length })))
  }
  return { text, spans }
}

/** A sermon title shows its words or only its picture. */
export const withTitleText = (project, itemId, on) => withTitleLook(project, itemId, { showText: Boolean(on) })

/** A sermon title's look: its words shown or not, its picture darkened or not. */
export function withTitleLook(project, itemId, change) {
  const next = copy(project), item = next.items[itemId]
  item.sermonPresentation = { showText: true, darkenBackground: true, ...item.sermonPresentation, ...change }
  item.updatedAt = new Date().toISOString()
  return next
}

/** The picture behind a sermon title on one screen. */
export const titlePicture = (item, screen) => item?.backgroundAssetIdsByChannel?.[screen] || item?.backgroundAssetId || null

/**
 * A picture behind a sermon title, or none: on this screen and on every screen that showed the
 * same picture as this one (or none). Screens with a picture of their own keep it.
 */
export function withTitlePicture(core, project, itemId, screen, asset) {
  const next = copy(project), item = next.items[itemId]
  if (asset) next.assets[asset.id] = asset
  const before = titlePicture(item, screen)
  const pictures = {}
  for (const channel of next.channelIds) {
    const own = titlePicture(item, channel)
    const picture = channel === screen || own === before ? asset?.id || null : own
    if (picture) pictures[channel] = picture
  }
  delete item.backgroundAssetId
  if (Object.keys(pictures).length) item.backgroundAssetIdsByChannel = pictures
  else delete item.backgroundAssetIdsByChannel
  item.updatedAt = new Date().toISOString()
  return core.normalizeServiceProject(next)
}

/** The screens a picture chosen for one screen goes on: that screen, and the singers' copy when it follows that screen's language. */
export function screensFollowing(project, screen) {
  const media = project.channels?.media
  if (!project.channelIds.includes('media') || screen === 'media') return [screen]
  const source = project.channelIds.find(id => id !== 'media' && project.channels?.[id]?.language === media?.language)
    || (project.channelIds.includes('russian') ? 'russian' : 'english')
  return source === screen ? [screen, 'media'] : [screen]
}

/** Whether a title's or picture slide's screens show one picture (or none), so a new one would go on every screen. */
export function picturesAlike(project, itemId) {
  const item = project.items[itemId]
  const shown = project.channelIds.filter(id => id !== 'media').map(id => item?.kind === 'picture' ? item.assetIdsByChannel?.[id] || item.assetId : titlePicture(item, id))
  return new Set(shown.map(id => id || '')).size <= 1
}

/**
 * A picture for a title or picture slide on some screens only (each language its own): `screens`
 * take it, the others keep theirs.
 */
export function withPictureOn(core, project, itemId, screens, asset) {
  const next = copy(project), item = next.items[itemId]
  next.assets[asset.id] = next.assets[asset.id] || asset
  if (item.kind === 'picture') {
    const ids = Object.fromEntries(next.channelIds.map(id => [id, item.assetIdsByChannel?.[id] || item.assetId]))
    for (const screen of screens) ids[screen] = asset.id
    item.assetIdsByChannel = ids
    delete item.assetId
  } else {
    const pictures = Object.fromEntries(next.channelIds.map(id => [id, titlePicture(item, id)]).filter(([, id]) => id))
    for (const screen of screens) pictures[screen] = asset.id
    item.backgroundAssetIdsByChannel = pictures
    delete item.backgroundAssetId
  }
  item.updatedAt = new Date().toISOString()
  return core.normalizeServiceProject(next)
}

// ── Pictures and free-form slides ────────────────────────────────────────────────────────────────

const PICTURE_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }
const VIDEO_TYPES = { 'video/mp4': 'mp4', 'video/webm': 'webm' }

/** Sends a picture or video to the church server (kept by its SHA-256, as the planner does) and describes it. */
async function uploadMedia(file, kind) {
  const types = kind === 'video' ? VIDEO_TYPES : PICTURE_TYPES
  if (!types[file?.type]) throw new Error(kind === 'video' ? 'Choose an MP4 or WebM video.' : 'Choose a PNG, JPEG or WebP picture.')
  const limit = kind === 'video' ? 250 : 75
  if (file.size < 1 || file.size > limit * 1024 * 1024) throw new Error(`Choose a ${kind === 'video' ? 'video' : 'picture'} no larger than ${limit} MB.`)
  const sha256 = [...new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))].map(value => value.toString(16).padStart(2, '0')).join('')
  const assetId = `sha256:${sha256}`
  const church = currentChurch(), session = currentSession()
  const response = await fetch(`${church.apiBaseUrl}/community/service-documents/assets/${encodeURIComponent(assetId)}`, { method: 'PUT', credentials: 'omit', cache: 'no-store',
    headers: { Accept: 'application/json', 'Content-Type': file.type, Authorization: `Community ${session.token}` }, body: file })
  const result = await response.json().catch(() => null)
  if (!response.ok || !result?.asset) throw new Error(result?.error || `The ${kind === 'video' ? 'video' : 'picture'} did not upload (${response.status}).`)
  const name = (file.name || '').normalize('NFC').replace(/[\\/\p{Cc}]/gu, '-').trim().slice(0, 180)
  const metadata = result.asset
  const extension = types[metadata.mediaType] || types[file.type]
  const asset = { id: assetId, kind, mediaType: metadata.mediaType, fileName: name || `${kind === 'video' ? 'video' : 'picture'}.${extension}`, storedName: `${sha256}.${extension}`,
    size: metadata.size, sha256, createdAt: new Date().toISOString(), altText: name.replace(/\.[^.]+$/u, ''), attribution: '' }
  if (kind !== 'video') Object.assign(asset, { width: metadata.width, height: metadata.height, orientation: metadata.orientation })
  return { url: URL.createObjectURL(file), asset }
}
export const uploadPicture = file => uploadMedia(file, 'image')
export const uploadVideo = file => uploadMedia(file, 'video')

/** A picture from a libre.show file, sent to the church server under the same SHA-256 name. */
export async function uploadPictureBytes(asset, bytes) {
  const church = currentChurch(), session = currentSession()
  const response = await fetch(`${church.apiBaseUrl}/community/service-documents/assets/${encodeURIComponent(asset.id)}`, { method: 'PUT', credentials: 'omit', cache: 'no-store',
    headers: { Accept: 'application/json', 'Content-Type': asset.mediaType, Authorization: `Community ${session.token}` }, body: new Blob([bytes], { type: asset.mediaType }) })
  const result = await response.json().catch(() => null)
  if (!response.ok || !result?.asset) throw new Error(result?.error || `A picture (${asset.fileName || asset.id}) did not upload (${response.status}).`)
  return result.asset
}

/** A whole-screen picture slide after the selected one. */
export function addPictureSlide(core, project, asset, selectedId) {
  const id = `picture-${uuid()}`
  const now = new Date().toISOString()
  const next = copy(project)
  next.assets[asset.id] = asset
  const { parentId, index } = core.insertionPoint(project, selectedId)
  next.items[id] = { id, kind: 'picture', title: asset.altText || 'Picture', operatorNotes: '', createdAt: now, updatedAt: now,
    assetIdsByChannel: Object.fromEntries(next.channelIds.map(channelId => [channelId, asset.id])), fit: 'fit', focalPoint: { x: 0.5, y: 0.5 },
    altText: asset.altText || '', attribution: '', presetId: 'picture-fullscreen' }
  if (parentId) next.items[parentId].childIds.splice(index, 0, id)
  else next.rootItemIds.splice(index, 0, id)
  return { id, project: next }
}

// ── Pictures and videos from Media: one file for every screen, or a pair (each language its own) ──

/** A Media item's file for one screen: its own, else one for a screen in the same language (the singers' copy follows Russian), else its first. */
export function mediaFor(project, item, channel) {
  const assets = item.assets || {}
  if (assets['*']) return assets['*']
  if (assets[channel]) return assets[channel]
  const language = project.channels?.[channel]?.language
  const same = language && Object.keys(assets).find(screen => project.channels?.[screen]?.language === language)
  return assets[same] || Object.values(assets)[0]
}

/** Each screen's file from a Media item, its record kept in the service. */
function picturesFor(next, item) {
  const ids = {}
  for (const channel of next.channelIds) {
    const record = mediaFor(next, item, channel)
    next.assets[record.id] = next.assets[record.id] || record
    ids[channel] = record.id
  }
  return ids
}

/** A picture or video slide from Media after the selected slide: a pair shows each language its own picture. */
export function addMediaSlide(core, project, item, selectedId) {
  const first = mediaFor(project, item, project.channelIds[0])
  const made = item.kind === 'video' ? addVideoSlide(core, project, first, selectedId) : addPictureSlide(core, project, first, selectedId)
  const next = copy(made.project), slide = next.items[made.id]
  if (item.title) slide.title = item.title
  if (item.kind !== 'video') { slide.assetIdsByChannel = picturesFor(next, item); slide.altText = item.title || slide.altText }
  return { id: made.id, project: core.normalizeServiceProject(next) }
}

/** A pair from Media behind a sermon title, or as a picture slide's picture: each screen its own language's file. */
export function withMediaPair(core, project, itemId, item) {
  const next = copy(project), slide = next.items[itemId]
  if (slide.kind === 'picture') {
    slide.assetIdsByChannel = picturesFor(next, item)
    delete slide.assetId
    if (item.title) { slide.title = item.title; slide.altText = item.title }
  } else {
    slide.backgroundAssetIdsByChannel = picturesFor(next, item)
    delete slide.backgroundAssetId
  }
  slide.updatedAt = new Date().toISOString()
  return core.normalizeServiceProject(next)
}

/** The workspace's note for the operator on a new video slide (it describes the desktop app). */
export const VIDEO_NOTE = 'First Right or Space starts playback. Space pauses or resumes; Right advances.'

// Notes the workspace writes by itself (where a song or passage came from), which aren't for reading during a service.
const MADE_NOTES = [/^From Community song \S+ v\d+\.$/, /^Exact Bible text and attribution pinned/, /^Arrangement item \d+$/]
/** A slide's notes for the operator as people wrote them, or nothing. */
export const notesForOperator = notes => {
  const text = String(notes || '').trim()
  return !text || text === VIDEO_NOTE || MADE_NOTES.some(pattern => pattern.test(text)) ? '' : text
}

/** A video slide after the selected one, as the workspace adds them: it opens paused; the first screen plays its sound. */
export function addVideoSlide(core, project, asset, selectedId) {
  const id = `video-${uuid()}`
  const now = new Date().toISOString()
  const next = copy(project)
  next.assets[asset.id] = asset
  const { parentId, index } = core.insertionPoint(project, selectedId)
  next.items[id] = { id, kind: 'video', title: asset.altText || 'Video', operatorNotes: VIDEO_NOTE,
    createdAt: now, updatedAt: now, assetId: asset.id, channelIds: [...next.channelIds], audioChannelId: next.channelIds[0], fit: 'fit', presetId: 'video-fullscreen' }
  if (parentId) next.items[parentId].childIds.splice(index, 0, id)
  else next.rootItemIds.splice(index, 0, id)
  return { id, project: core.normalizeServiceProject(next) }
}

/** A video slide's fit, its screens, the screen that plays its sound, or a new video. */
export function withVideo(core, project, itemId, change, asset = null) {
  const next = copy(project), item = next.items[itemId]
  if (asset) { next.assets[asset.id] = asset; item.assetId = asset.id; item.title = asset.altText || item.title }
  Object.assign(item, change)
  // The screen with the sound always shows the video.
  if (!item.channelIds.includes(item.audioChannelId)) item.channelIds = next.channelIds.filter(id => id === item.audioChannelId || item.channelIds.includes(id))
  item.updatedAt = new Date().toISOString()
  return core.normalizeServiceProject(next)
}

/** A new object for a free-form slide, as the workspace makes them. */
export function newCanvasObject(type, extra = {}) {
  return { id: `object-${uuid()}`, type, frame: { x: 0.15, y: 0.2, width: type === 'brace' ? 0.1 : type === 'circle' ? 0.225 : 0.4, height: type === 'text' ? 0.24 : 0.4, rotation: 0 },
    ...(type === 'text' ? { text: 'Text', spans: [], fontSize: 64, align: 'left', color: '#ffffff' } : type === 'image' ? {} : { color: '#ffc000', lineWidth: 4, filled: false }), ...extra }
}

/** A free-form slide's objects for one screen. */
const NO_OBJECTS = Object.freeze([])
export const canvasObjects = (project, itemId, screen) => project.items[itemId]?.objectsByChannel?.[screen] || NO_OBJECTS

/** Writes a free-form slide's objects (and any new picture) for one screen. */
export function withCanvas(core, project, itemId, screen, objects, asset = null) {
  const next = asset ? { ...copy(project), assets: { ...project.assets, [asset.id]: asset } } : project
  return core.editCanvasObjects(next, itemId, screen, objects)
}

/** A new slide after the selected one: a sermon title, main point, quote, or a blank. */
export function addSlide(core, project, kind, selectedId) {
  if (kind === 'blank') {
    const id = `blank-${uuid()}`
    return { id, project: core.addProjectItem(project, { id, kind: 'blank', title: 'Blank', channelIds: [...project.channelIds], presetId: 'blank-black', operatorNotes: '' },
      { ...core.insertionPoint(project, selectedId), now: new Date().toISOString() }) }
  }
  const id = `sermon-${uuid()}`
  const made = core.createTemplateDraft(project, { id, template: kind, selectedId })
  // A title made here shows its words over its picture, darkened so they can be read.
  return { id, project: kind === 'title' ? withTitleLook(made, id, { showText: true, darkenBackground: true }) : made }
}

/** A song from the church's library, with every reviewed language. */
export async function addSong(core, project, syncId, selectedId) {
  const { item } = await churchApi(`community/service-documents/library/songs/${encodeURIComponent(syncId)}`)
  const added = core.addLibrarySongToProject(project, item, { selectedId, uuid })
  return { id: added.itemId, project: added.project, unaligned: added.unaligned }
}

/**
 * What a typed passage could mean ("John 3:16-18", "1 chr 3 7-10", "John 8:31-32,44"), each with the
 * church's own book, or why it can't be used. More than one choice means the book was unclear.
 */
export function passageChoices(core, catalog, text) {
  if (!String(text || '').trim()) return []
  return core.passageSelectionChoices(text).map(choice => {
    const bookId = catalog.books.find(book => book.name === choice.book)?.id || ''
    const invalidReason = choice.invalidReason || (choice.endChapter !== choice.startChapter ? 'Choose verses from one chapter. Add the next chapter as another passage.'
      : !bookId ? `${choice.book} is not in this church’s Bible list.` : '')
    return { book: choice.book, bookId, chapter: choice.startChapter, startVerse: choice.startVerse, endVerse: choice.endVerse, verseNumbers: choice.verseNumbers, invalidReason }
  })
}

/** A passage as people write it: John 3:16–18, or John 8:31,32,44. */
export const passageName = choice => `${choice.book} ${choice.chapter}:${choice.verseNumbers ? choice.verseNumbers.join(',')
  : choice.endVerse === choice.startVerse ? choice.startVerse : `${choice.startVerse}–${choice.endVerse}`}`

/** The chosen verses in the chosen English and Russian editions: a reading (title, pages, blank) or verses in the sermon. */
export async function addPassage(core, project, { passage, catalog, english, russian, sermon, readingTemplate = 'centered', selectedId }) {
  const { bookId, chapter, startVerse, endVerse, verseNumbers } = passage
  if (!bookId || !(chapter >= 1) || !(startVerse >= 1) || !(endVerse >= startVerse)) throw new Error('Choose a book, a chapter and the verses.')
  const result = await churchApi('community/service-documents/library/bible-passage', { method: 'POST', body: {
    schemaVersion: 1, bookId, chapter, startVerse, endVerse, ...(verseNumbers ? { verseNumbers } : {}), translations: { english, russian } } })
  const name = id => catalog.translations.find(edition => edition.id === id)?.name || id
  const added = core.addPassageToProject(project, result.passage, { selectedId, uuid, sermonPassage: sermon, readingTemplate,
    translationNames: { english: name(english), russian: name(russian) } })
  return { id: added.selectId, project: added.project }
}

// ── From the church's libraries: a prepared sermon, saved Media slides ───────────────────────────

/** The sermons prepared on the Sermons page, newest first. */
export const listPreparedSermons = () => churchApi('community/sermon-presentations').then(result => result.items || [])

const LINKED_SERMON = 'heritage-community-linked-sermon'

/**
 * A prepared sermon's slides, copied in whole as a sermon section after the selected slide (as the
 * workspace's "Add whole sermon"). Following, the church server rebuilds that section whenever
 * the preacher saves the sermon's slides.
 */
export async function addPreparedSermon(core, project, { syncId, follow, selectedId }) {
  const result = await churchApi(`community/sermon-presentations/${encodeURIComponent(syncId)}`)
  if (!result.serviceDocument) throw new Error('This sermon has no slides yet. Prepare them under Sermons first.')
  const deck = core.parseHeritageServiceDocumentSource(result.serviceDocument.documentSource, { requireCanonical: false }).project
  const origin = follow ? { provider: LINKED_SERMON, providerId: `slides-${syncId}`, itemId: syncId, revision: String(result.serviceDocument.revision || '') } : null
  const imported = core.importSermonPresentation(project, deck, result.sermonDocument, selectedId, uuid, { origin })
  return { id: imported.selectedId, project: imported.project, from: result.serviceDocument.syncId, assets: Object.keys(deck.assets) }
}

// ── Templates: the church's ready-made slides (a welcome, "Prayer of the week"), one slide or several ──
// The church server keeps them as its reusable slides (the workspace calls them Media).

const TEMPLATES = 'community/service-documents/library/slides'

/** The church's templates, in the order they were made. */
export const listTemplates = () => churchApi(TEMPLATES).then(result => result.items || [])

/** A template's own slides, as a service of their own. */
export const templateProject = (core, template) => core.parseHeritageServiceDocumentSource(template.documentSource).project

/**
 * The slides chosen in the list that can go in a template, in list order: text, pictures, blank and
 * sermon slides, and the verses inside a sermon (songs and readings come from their libraries).
 */
export function templateItems(core, project, rows, rowIds) {
  const ids = core.selectedPlannerSlides(rows, rowIds).filter(row => row.cue).map(row => row.itemId)
  return [...new Set(ids)].filter(id => core.isReusableItem(project.items[id]))
}

/** The quote and text slides a template can leave empty, to type that week's words in when it is added. */
const emptiable = item => item?.kind === 'sermon' && item.sermonTemplate === 'quote'

/**
 * What a template is built from: a copy of chosen slides (their own document, as a template keeps
 * them) or, with none chosen, nothing yet but the service's screens and look.
 */
export function templateDraft(core, project, itemIds = []) {
  if (itemIds.length) return core.parseHeritageServiceDocumentSource(core.extractReusableSlides(project, itemIds)).project
  const next = copy(project)
  Object.assign(next, { items: {}, rootItemIds: [], assets: {}, resources: {} })
  delete next.planning
  return core.normalizeServiceProject(next)
}

/** Before an update, the church server kept one slide per template. */
const olderServer = reason => /Choose one slide/.test(String(reason?.message || ''))
  ? new Error('The church server needs an update before a template can hold several slides. For now, save one slide at a time.') : reason
const putTemplate = (id, body) => churchApi(`${TEMPLATES}/${encodeURIComponent(id)}`, { method: 'PUT', body })
  .then(result => result.items || [], reason => { throw olderServer(reason) })

/** Slides saved as a template (a new one, or in place of the one with `id`); answers the new list. */
export function saveTemplate(core, project, itemIds, { id = `slide-${uuid()}`, title, autoStart = false }) {
  return putTemplate(id, { title: title.trim(), autoStart: Boolean(autoStart), documentSource: core.extractReusableSlides(project, itemIds) })
}

/** A template renamed, or made to start every new service (or not); its slides stay as they are. */
export const changeTemplate = (template, changes) =>
  putTemplate(template.id, { title: template.title, autoStart: Boolean(template.autoStart), documentSource: template.documentSource, ...changes })

export const removeTemplate = id => churchApi(`${TEMPLATES}/${encodeURIComponent(id)}`, { method: 'PUT', body: { remove: true } }).then(result => result.items || [])

/** A template's verse slides, so each week's verse can be chosen as it is added. */
export function templateVerses(core, template) {
  const project = templateProject(core, template)
  return project.rootItemIds.map((id, index) => ({ index, item: project.items[id] })).filter(({ item }) => item.kind === 'bible')
    .map(({ index, item }) => ({ index, label: item.title || '', reference: Object.values(item.passagesByChannel || {})[0]?.reference || item.title || '',
      editions: Object.fromEntries(Object.entries(item.passagesByChannel || {}).map(([channel, passage]) => [channel, passage.translationId])) }))
}

/**
 * A copy of a template's slides after the selected one. Answers the slide to show next (the first
 * one left empty to type in, else the first), every copy's id, and the pictures to fetch from the template.
 */
export function insertTemplate(core, project, template, selectedId) {
  const added = core.insertReusableSlide(project, template.documentSource, selectedId, `media-${uuid()}`)
  const itemIds = added.itemIds || [added.selectedId]
  const empty = itemIds.find(id => emptiable(added.project.items[id]) && !Object.values(added.project.items[id].textByChannel || {}).some(text => text?.trim()))
  return { id: empty || added.selectedId, project: added.project, itemIds, empty: Boolean(empty), assets: Object.keys(templateProject(core, template).assets) }
}

/** This week's verse in place of the template's: the new passage goes where the old one was. */
export async function withWeekVerse(core, project, itemId, choice, fallbackId = null) {
  const next = copy(project)
  const list = Object.values(next.items).find(item => item.kind === 'group' && item.childIds.includes(itemId))?.childIds || next.rootItemIds
  const index = list.indexOf(itemId)
  const before = index > 0 ? list[index - 1] : fallbackId
  list.splice(index, 1)
  delete next.items[itemId]
  return addPassage(core, core.normalizeServiceProject(next), { ...choice, sermon: true, selectedId: before })
}

/** A song saved to the church's library from here (as the Songs page saves one); answers its library id. */
export async function createSong(form) {
  const result = await records('songs?depth=0', { method: 'POST', body: songRecord(form) })
  if (!result.doc?.syncId) throw new Error('The song was saved, but its library entry isn’t ready yet. Find it in the song search in a moment.')
  return result.doc.syncId
}

/** The document the church server keeps, from the edited project. */
export function documentSourceFor(core, project, base) {
  const next = copy(project)
  next.revision = (base?.revision ?? project.revision) + 1
  next.updatedAt = new Date().toISOString()
  return core.serializeHeritageServiceDocument(core.createHeritageServiceDocument(next))
}

// ── Typing on the slide itself ───────────────────────────────────────────────────────────────────

/** Every place on a drawn slide that can hold words someone typed. */
export const REGION_SELECTOR = '.native-scene-title, .native-scene-body, .native-song-primary, .native-song-secondary, .native-song-title-text, .native-song-title-subtitle, .native-song-title-credit, .native-scene-credit'
const bare = text => String(text || '').replace(/[\s\u2060\u00a0]+/g, '')

/**
 * Which place on the drawn slide shows each field's words. Matched by the words themselves (an
 * empty sermon part by its grey words), so it holds whatever layout the slide uses (a sermon title
 * is drawn as the slide's body, a two-language song as two parts). Fields drawn differently are
 * left out.
 */
export function matchRegions(surface, fields) {
  const places = [...surface.querySelectorAll(REGION_SELECTOR)].filter(place => !place.querySelector('.native-song-primary'))
  const used = new Set(), matched = new Map()
  for (const field of fields) {
    const shown = typeof field.value === 'string' ? field.value || field.placeholder || '' : ''
    if (field.toggle || field.hidden || field.part === 'row' || field.key.endsWith('|next') || !bare(shown)) continue
    const place = places.find(candidate => !used.has(candidate) && bare(candidate.textContent) === bare(shown))
    if (place) { used.add(place); matched.set(field, place) }
  }
  return matched
}

/**
 * Every field's place on the drawn slide. A sermon title and its subtitle are drawn as one text,
 * so each gets its own part of it; a main point's outline rows are the drawn rows, in order.
 */
export function slidePlaces(surface, fields) {
  const matched = matchRegions(surface, fields.filter(field => !field.joined))
  const title = fields.find(field => field.joined === 'title'), subtitle = fields.find(field => field.joined === 'subtitle')
  if (title && subtitle) {
    const top = title.value || title.placeholder, bottom = subtitle.value || subtitle.placeholder
    let parts = [surface.querySelector('[data-show-part="title"]'), surface.querySelector('[data-show-part="subtitle"]')]
    if (!parts[0] || !parts[1]) {
      const body = [...surface.querySelectorAll(REGION_SELECTOR)].find(place => place.textContent === `${top}\n\n${bottom}`)
      parts = body ? splitTitle(body, top.length) : []
    }
    if (parts[0] && parts[1]) { matched.set(title, parts[0]); matched.set(subtitle, parts[1]) }
  }
  const rows = fields.filter(field => field.part === 'row')
  const drawn = [...surface.querySelectorAll('.native-outline-row')]
  if (rows.length && drawn.length === rows.length) rows.forEach((field, index) => {
    const text = drawn[index].querySelector('.native-outline-text')
    if (text) matched.set(field, text)
  })
  return matched
}

/** The characters [start, end) of a drawn place. */
function rangeOf(node, start, end) {
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  range.selectNodeContents(node)
  let offset = 0, begun = false, part
  while ((part = walker.nextNode())) {
    const length = part.nodeValue.length
    if (!begun && start <= offset + length) { range.setStart(part, start - offset); begun = true }
    if (begun && end <= offset + length) { range.setEnd(part, end - offset); break }
    offset += length
  }
  return range
}

/** "Title, a blank line, subtitle" drawn as one text becomes two parts, looking the same. */
function splitTitle(body, length) {
  const title = document.createElement('span'), subtitle = document.createElement('span')
  subtitle.append(rangeOf(body, length + 2, body.textContent.length).extractContents())
  title.append(rangeOf(body, 0, length).extractContents())
  const style = getComputedStyle(body)
  const line = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.2
  Object.assign(title.style, { display: 'block' })
  Object.assign(subtitle.style, { display: 'block', marginTop: `${line}px` })
  title.dataset.showPart = 'title'; subtitle.dataset.showPart = 'subtitle'
  body.replaceChildren(title, subtitle)
  return [title, subtitle]
}

// ── The slide menu (right-click on a slide, as in the workspace) ─────────────────────────────────

/** The slides a menu acts on: a song's or a section's first slide stands for all of it, as in the workspace. */
export const menuSlides = (core, rows, row) => core.plannerClickSelection(rows, row)

/** Copies right after the slides; the result names the copy to select. */
export const duplicateSlides = (core, project, ids) => core.changePlannerSelection(project, ids, 'duplicate')

/** The slides moved to start at slide `number`. */
export const moveSlidesTo = (core, project, ids, number) => core.changePlannerSelection(project, ids, 'move', number)

/** Whether a slide starts or stops translation now, and which cue it would get. */
export const translationCue = (core, rows, row) => ({ current: row.cue?.translationAction || null, next: core.translationActionForSlide(rows, row) })

/** Starts translation at a slide (with its settings), stops it there, or takes the cue off. */
export const setTranslationCue = (core, project, row, action, settings) => core.setSlideTranslationCue(project, row, action, settings)

/** A Bible passage whose words were changed for this service, on this screen. */
export const passageEdited = (project, row, screen) => row.kind === 'bible' && project.items[row.itemId]?.passagesByChannel?.[screen]?.displayText !== undefined

/** The edition's own words again (the Russian screen's change was the stage screen's too). */
export function restorePassage(core, project, row, screen) {
  const next = copy(project), item = next.items[row.itemId]
  for (const output of screen === 'russian' && item.passagesByChannel.media ? ['russian', 'media'] : [screen]) {
    delete item.passagesByChannel[output].displayText
    delete item.passagesByChannel[output].displaySpans
  }
  return core.normalizeServiceProject(next)
}

// ── The bar under the slide: what can be set for the slide shown ─────────────────────────────────

/** Which parts of a slide can be aligned, by the part typed in: text, heading or source. */
export const ALIGN_ROLES = { body: 'bodyAlign', row: 'bodyAlign', heading: 'titleAlign', credit: 'creditAlign' }

/** Kinds of slide whose words have an alignment and a size (a free-form slide sets them per object). */
export const hasTextLayout = (project, row) => ['song', 'bible', 'sermon', 'notice'].includes(project.items[row?.itemId]?.kind) && project.items[row.itemId].sermonTemplate !== 'other'

/** A slide's alignment for each part and its text size, as the screens draw them; `parts` are the roles it has. */
export function textLayout(core, project, row, screen) {
  const item = project.items[row.itemId], preset = core.textPreset(row.cue.presetId), style = item.textStyle || {}
  const align = role => style[role] || preset[role] || (role === 'creditAlign' && !core.isSongTitleSlide(row) ? 'right' : 'center')
  const roles = new Set((row.cue.channels?.[screen]?.blocks || []).map(block => block.role))
  const parts = ['bodyAlign', ...(roles.has('title') ? ['titleAlign'] : []), ...(roles.has('credit') ? ['creditAlign'] : [])]
  return { parts, bodyAlign: align('bodyAlign'), titleAlign: align('titleAlign'), creditAlign: align('creditAlign'),
    size: Math.round(style.bodySize || row.cue.textStyle?.bodySize || preset.bodySize), sized: !core.isSongTitleSlide(row) }
}

/** One part aligned left, center or right (on every page of a Bible passage). */
export function withAlignment(core, project, itemId, role, align) {
  const next = copy(project)
  for (const id of core.typographyItemIds(next, itemId)) next.items[id].textStyle = { ...next.items[id].textStyle, [role]: align }
  return core.normalizeServiceProject(next)
}

export const TEXT_SIZES = { min: 32, max: 160, step: 4 }

/**
 * The text size. A song has one size for all its slides; a Bible passage's pages are laid out
 * again at it, whole verses moving between pages and both languages keeping the same breaks.
 * Returns the service, and for a passage the page to show and whether edited pages kept theirs.
 */
export function withTextSize(core, project, itemId, size) {
  const bodySize = Math.min(TEXT_SIZES.max, Math.max(TEXT_SIZES.min, Math.round(size)))
  if (project.items[itemId]?.kind === 'bible') return core.reflowScripture(project, itemId, bodySize)
  const next = copy(project)
  next.items[itemId].textStyle = { ...next.items[itemId].textStyle, bodySize }
  return { project: core.normalizeServiceProject(next) }
}

/** The heading a main point or quote shows: automatic (the latest point or the title), the title, or a point. */
export function headingChoice(core, project, itemId, screen) {
  const options = core.resolveSermonContext(project)[itemId]?.headingOptions || []
  if (!options.length) return null
  const chosen = project.items[itemId].sermonHeading
  const value = chosen ? chosen.source === 'title' ? 'title' : `point:${chosen.key}` : 'auto'
  const text = option => option.textByChannel[screen] || Object.values(option.textByChannel).find(Boolean) || ''
  return { value: value === 'auto' || options.some(option => option.value === value) ? value : 'auto',
    options: [{ value: 'auto', label: 'Automatic · the latest point' }, ...options.map(option => ({ value: option.value, label: option.value === 'title' ? `Sermon title · ${text(option)}` : text(option) }))] }
}

export function withHeadingChoice(core, project, itemId, value) {
  const next = copy(project), item = next.items[itemId]
  if (value === 'auto') delete item.sermonHeading
  else item.sermonHeading = value === 'title' ? { source: 'title' } : { source: 'point', key: value.slice('point:'.length) }
  item.updatedAt = new Date().toISOString()
  return core.normalizeServiceProject(next)
}

/** A song's languages: the whole song in both or one, the first language of this slide, the title's translation. */
export function songLanguages(core, project, row) {
  const item = project.items[row.itemId], show = item?.songPresentation
  if (item?.kind !== 'song' || !show) return null
  const content = ['english', 'russian'].filter(id => item.variants?.[id]?.mode === 'content')
  const audience = show.audienceLanguage || (show.stackedTranslation ? 'both' : content[0] || 'both')
  const key = row.cue?.sourceLeafKey
  return { audience, can: { both: Boolean(show.secondaryChannelId), english: content.includes('english'), russian: content.includes('russian') },
    first: audience === 'both' && content.length > 1 && key ? { value: show.slidePrimaryChannelIds?.[key] || '', song: show.primaryChannelId, options: content } : null,
    titleTranslation: core.isSongTitleSlide(row) && audience === 'both' ? { on: show.showTitleTranslation ?? show.stackedTranslation ?? false, can: Boolean(show.secondaryChannelId) } : null }
}

export const withSongAudience = (core, project, itemId, language) => core.setSongAudienceLanguage(project, itemId, language)

/** Which language sings first on this slide of a two-language song ('' follows the song). */
export function withSlideLanguage(core, project, row, channel) {
  const next = copy(project), show = next.items[row.itemId].songPresentation
  const choices = { ...show.slidePrimaryChannelIds }
  if (channel) choices[row.cue.sourceLeafKey] = channel
  else delete choices[row.cue.sourceLeafKey]
  show.slidePrimaryChannelIds = choices
  return core.normalizeServiceProject(next)
}

export function withTitleTranslation(core, project, itemId, on) {
  const next = copy(project)
  next.items[itemId].songPresentation = { ...next.items[itemId].songPresentation, showTitleTranslation: Boolean(on) }
  return core.normalizeServiceProject(next)
}

/** The song in the church's library and the layout to remember for it, or null when it isn't from there. */
export function songLayout(project, rows, itemId) {
  const item = project.items[itemId]
  const resourceId = Object.values(item?.variants || {}).find(value => value.mode === 'content')?.resourceId
  const syncId = project.resources[resourceId]?.origin?.itemId
  if (!syncId) return null
  const lyric = rows.find(row => row.itemId === itemId && (row.cue?.presetId?.includes('lyrics') || row.cue?.presetId === 'wotbc-song-stacked'))
  return { syncId, style: { ...item.textStyle, ...(lyric?.cue?.textStyle?.bodySize ? { bodySize: lyric.cue.textStyle.bodySize } : {}) } }
}

/** Saves a song's size and alignment in the church's library, for the next services it is added to. */
export async function rememberSongLayout({ syncId, style }) {
  try { return await churchApi(`community/service-documents/library/songs/${encodeURIComponent(syncId)}/layout`, { method: 'POST', body: style }) } catch (reason) {
    if (reason?.status === 404) throw new Error('This song isn’t in the church’s song library (it may have come with an imported service), so its size can’t be remembered there.')
    throw reason
  }
}

/** The Bible translation a passage shows on one screen ('' when its pages differ). */
export function passageTranslation(core, project, itemId, screen) {
  const scope = core.scriptureTranslationScope(project, itemId)
  if (!scope) return null
  const ids = [...new Set(scope.itemIds.map(id => project.items[id].passagesByChannel?.[screen]?.translationId))]
  return { value: ids.length === 1 ? ids[0] || '' : '', edited: core.hasScriptureEdits(project, scope, screen === 'russian' ? 'russian' : 'english') }
}

/**
 * The passage in another translation on one screen (the stage-facing screen follows Russian):
 * the same verses and page breaks, fetched from the church's Bible list.
 */
export async function withTranslation(core, project, itemId, screen, translationId, translationName) {
  const scope = core.scriptureTranslationScope(project, itemId)
  const { passage } = await churchApi('community/service-documents/library/bible-passage', { method: 'POST', body: core.scriptureTranslationRequest(project, scope, translationId) })
  return core.replaceScriptureTranslation(project, scope, { channel: screen === 'russian' ? 'russian' : 'english', translationId, translationName: translationName || translationId,
    passage: passage.passagesByChannel.english, sourceUrl: passage.sources?.english || '' })
}

/** A whole-screen picture: how it fills the screen, its description, or a new picture on every screen. */
export function withPictureSlide(core, project, itemId, change, asset = null) {
  const next = copy(project), item = next.items[itemId]
  if (asset) {
    next.assets[asset.id] = asset
    item.assetIdsByChannel = Object.fromEntries(next.channelIds.map(id => [id, asset.id]))
    delete item.assetId
  }
  Object.assign(item, change)
  item.updatedAt = new Date().toISOString()
  return core.normalizeServiceProject(next)
}

/** The screens a blank slide makes black. */
export function withBlankScreens(core, project, itemId, channelIds) {
  const next = copy(project)
  next.items[itemId].channelIds = next.channelIds.filter(id => channelIds.includes(id))
  next.items[itemId].updatedAt = new Date().toISOString()
  return core.normalizeServiceProject(next)
}

/** A reading's title slide: the words centered, or the pre-sermon layout (passage, edition and topic placed on the slide). */
export const readingLook = (project, itemId) => project.items[itemId]?.presetId === 'wotbc-reading-title' ? project.items[itemId].sermonTemplate === 'other' ? 'pre-sermon' : 'centered' : null
export const withReadingLook = (core, project, itemId, look) => core.setReadingTemplate(project, itemId, look)

/** A free-form slide laid out on every screen as on this one. */
export function withCanvasEverywhere(core, project, itemId, screen) {
  const objects = canvasObjects(project, itemId, screen)
  return project.channelIds.filter(id => id !== screen).reduce((next, id) => core.editCanvasObjects(next, itemId, id, objects), project)
}

// ── The slide list: parts that open and close, several slides chosen, dragging ───────────────────

/**
 * The list as parts: each row, the heads it sits under (a song's title, a reading, a sermon, a
 * section), and for a head how many slides it holds. Rows deeper than the row before belong to it.
 */
export function listParts(rows) {
  const stack = [], parts = []
  rows.forEach((row, index) => {
    while (stack.length && stack.at(-1).depth >= row.depth) stack.pop()
    const head = index + 1 < rows.length && rows[index + 1].depth > row.depth
    parts.push({ row, within: stack.map(item => item.id), head })
    if (head) stack.push(row)
  })
  const counts = new Map()
  for (const part of parts) if (part.row.cue) for (const id of [...part.within, ...(part.head ? [part.row.id] : [])]) counts.set(id, (counts.get(id) || 0) + 1)
  return parts.map(part => ({ ...part, count: part.head ? counts.get(part.row.id) || 0 : 0 }))
}

/**
 * Where dragged slides land, as the slide number they start at: before or after the row dropped
 * on (after a song's or section's title means after all of it), as in the workspace.
 */
export function dropDestination(core, rows, ids, target, after) {
  const chosen = new Set(core.selectedPlannerSlides(rows, ids).map(row => row.id))
  if (chosen.has(target.id) || ids.includes(target.id)) return null
  const slides = rows.filter(row => row.cue)
  const children = core.selectedPlannerSlides(rows, core.plannerClickSelection(rows, target))
  const boundary = children.length ? (after ? children.at(-1).number : children[0].number - 1) : rows.slice(0, rows.indexOf(target)).filter(row => row.cue).length
  return slides.slice(0, boundary).filter(row => !chosen.has(row.id)).length + 1
}

/** Sermon sections follow the slide order, as in the workspace: a title starts one; a song, reading or section divider ends it. */
export function regroupSermons(core, project) {
  const next = copy(project)
  return core.groupSermonSections(next) ? core.normalizeServiceProject(next) : project
}

// ── Section dividers: headings in the slide list, made by hand (never shown on a screen) ─────────

/** A section divider: a section made by hand (not a song's, reading's or sermon's own group). */
export const isDivider = (project, item) => item?.kind === 'group' && item.groupKind === 'section' && item.id.startsWith('group-')

/** A new section after the selected slide (after its song, reading or sermon), as the workspace's "Section divider". */
export function addSection(core, project, name, selectedId) {
  const id = `group-${uuid()}`, now = new Date().toISOString()
  const next = copy(project)
  // Chosen in the list, a section is followed by the new one, not filled with it.
  const after = isDivider(project, project.items[selectedId]) && sectionPlace(project, selectedId, false)
  const { parentId, index } = after ? { parentId: after.parentId, index: after.index + 1 } : core.insertionPoint(next, selectedId, false, true)
  next.items[id] = { id, kind: 'group', groupKind: 'section', title: name.trim() || 'Section', operatorNotes: '', createdAt: now, updatedAt: now, childIds: [] }
  ;(parentId ? next.items[parentId].childIds : next.rootItemIds).splice(index, 0, id)
  return { id, project: core.normalizeServiceProject(next) }
}

/** A section's name in the slide list. */
export function withSectionName(core, project, id, name) {
  const next = copy(project)
  next.items[id].title = name.trim() || 'Section'
  next.items[id].updatedAt = new Date().toISOString()
  return core.normalizeServiceProject(next)
}

/** The divider goes; its slides stay where they are. */
export function withoutSection(core, project, id) {
  const next = copy(project)
  const list = Object.values(next.items).find(item => item.kind === 'group' && item.childIds.includes(id))?.childIds || next.rootItemIds
  list.splice(list.indexOf(id), 1, ...next.items[id].childIds)
  delete next.items[id]
  return core.normalizeServiceProject(next)
}

/**
 * Slides moved to a place in the service's outline (the end of a section, just before one), with the
 * workspace's own Move: a blank marks the place, the slides move to it, and the blank goes again.
 */
export function moveToPlace(core, project, ids, place) {
  const holder = `blank-${uuid()}`
  const marked = core.addProjectItem(project, { id: holder, kind: 'blank', title: 'Blank', channelIds: [...project.channelIds], presetId: 'blank-black', operatorNotes: '' },
    { ...place, now: new Date().toISOString() })
  const rows = core.plannerSlides(marked)
  const chosen = new Set(core.selectedPlannerSlides(rows, ids).map(row => row.id))
  const destination = rows.filter(row => row.cue && !chosen.has(row.id)).findIndex(row => row.itemId === holder) + 1
  const result = core.changePlannerSelection(marked, ids, 'move', destination)
  const next = copy(result.project)
  const list = Object.values(next.items).find(item => item.kind === 'group' && item.childIds.includes(holder))?.childIds || next.rootItemIds
  list.splice(list.indexOf(holder), 1)
  delete next.items[holder]
  const gone = new Set(core.plannerSlides(result.project).filter(row => row.itemId === holder).map(row => row.id))
  return { project: core.normalizeServiceProject(next), selectedIds: result.selectedIds.filter(id => !gone.has(id)), activeId: gone.has(result.activeId) ? null : result.activeId }
}

/** Where a section is: inside it at the end, or just before it. */
export function sectionPlace(project, id, into) {
  if (into) return { parentId: id, index: project.items[id].childIds.length }
  const parent = Object.values(project.items).find(item => item.kind === 'group' && item.childIds.includes(id))
  return { parentId: parent?.id || null, index: (parent?.childIds || project.rootItemIds).indexOf(id) }
}

/** Sections a deletion left empty go too (an empty section made on purpose stays). */
export function withoutEmptiedGroups(core, before, after) {
  const had = new Set(Object.values(before.items).filter(item => item.kind === 'group' && item.childIds.length).map(item => item.id))
  const next = copy(after)
  let changed = false
  const keep = ids => ids.filter(id => {
    const item = next.items[id]
    if (item?.kind !== 'group') return true
    item.childIds = keep(item.childIds)
    if (item.childIds.length || !had.has(id)) return true
    delete next.items[id]; changed = true
    return false
  })
  next.rootItemIds = keep(next.rootItemIds)
  return changed ? core.normalizeServiceProject(next) : after
}

// ── Slide settings: a slide's name and notes for the operator, and what its kind or its sermon adds ──

/** The sermon a slide is part of: its title slide, and whether it follows the preacher's own slides. */
function sermonAround(project, itemId) {
  const parentOf = id => Object.values(project.items).find(item => item.kind === 'group' && item.childIds.includes(id))
  for (let id = itemId; id; id = parentOf(id)?.id) {
    const group = project.items[id]
    if (group?.kind !== 'group' || group.groupKind !== 'sermon') continue
    const title = project.items[group.childIds[0]]
    const origin = project.resources[group.sermonResourceId]?.origin
    return { titleId: title?.kind === 'sermon' ? title.id : null, hints: title?.sermonPresentation?.showNextSlideHints ?? true,
      following: origin?.provider === LINKED_SERMON ? { resourceId: group.sermonResourceId, sermonSyncId: origin.itemId } : null }
  }
  return null
}

/** What a slide's settings offer, as the workspace's Slide settings do. */
export function slideSettings(project, row) {
  const item = project.items[row.itemId]
  const sermon = sermonAround(project, row.itemId)
  const presentation = item.kind === 'song' ? item.songPresentation : null
  const stageMode = item.variants?.media?.mode
  // Notes the workspace wrote itself start empty here; they stay unless notes are typed.
  return { name: item.title || '', notes: notesForOperator(item.operatorNotes),
    hints: sermon?.titleId ? sermon.hints : null, following: sermon?.following ? true : null,
    credits: presentation ? presentation.credits || '' : null,
    main: presentation ? presentation.primaryChannelId : null,
    languages: presentation ? project.channelIds.filter(id => item.variants?.[id]?.mode === 'content') : [],
    stage: item.kind === 'song' && project.channelIds.includes('media') && stageMode && stageMode !== 'content'
      ? stageMode === 'derive-next-text' || stageMode === 'derive' ? 'next' : stageMode : null,
    credit: item.kind === 'picture' ? item.attribution || '' : null }
}

/** A slide's settings changed (only the values given), as one change. */
export function withSlideSettings(core, project, row, values) {
  let next = copy(project)
  const item = next.items[row.itemId], now = new Date().toISOString()
  if (values.name !== undefined) item.title = values.name.trim().slice(0, 200) || item.title
  if (values.notes !== undefined) item.operatorNotes = values.notes.trim()
  if (values.credit !== undefined) item.attribution = values.credit.trim()
  const sermon = sermonAround(next, row.itemId)
  if (values.hints !== undefined && sermon?.titleId) {
    const title = next.items[sermon.titleId]
    title.sermonPresentation = { showText: true, darkenBackground: true, ...title.sermonPresentation, showNextSlideHints: Boolean(values.hints) }
    title.updatedAt = now
  }
  // No longer following: the section stays as it is, like a sermon copied without following.
  if (values.following === false && sermon?.following) next.resources[sermon.following.resourceId].origin = { provider: 'local-sermon-library', itemId: sermon.following.sermonSyncId }
  if (values.credits !== undefined) item.songPresentation = { ...item.songPresentation, credits: values.credits.trim() }
  if (values.main && values.main !== item.songPresentation?.primaryChannelId)
    item.songPresentation = { ...item.songPresentation, primaryChannelId: values.main, secondaryChannelId: core.presentationSecondaryChannelId(item, values.main) }
  item.updatedAt = now
  next = core.normalizeServiceProject(next)
  if (values.stage) next = core.setSongChannelTreatment(next, { itemId: row.itemId, channelId: 'media', mode: values.stage === 'next' ? 'derive-next-text' : values.stage,
    sourceChannelId: values.stage === 'hidden' ? null : next.items[row.itemId].songPresentation?.primaryChannelId || next.items[row.itemId].primaryChannelId || null, now })
  return next
}

