// Taking a service out of libre.show (a .libreshow file, pictures, PowerPoint) and bringing one in
// (a .libreshow file from the desktop app or another church).
import { churchApi } from '../lib/church.js'
import { writeStoredZip } from '../lib/storedZip.js'
import { deckFromDocument, loadShowCore, readAssetBytes, screenName } from './core.js'
import { documentSourceFor, uploadPictureBytes, uuid } from './editing.js'
import { fileNameFor, libreshowFile, readLibreshowFile } from './exchange.js'
import { bytesToBase64, slidePictureMaker } from './slidePictures.js'

export const EXPORTS = [
  { kind: 'libreshow', label: 'libre.show file', note: 'The whole service, to open in libre.show on a computer or bring into another church' },
  { kind: 'pictures', label: 'Pictures (JPG)', note: 'Every slide as a picture, a folder for each screen' },
  { kind: 'powerpoint', label: 'PowerPoint', note: 'A PowerPoint for each screen, each slide a picture' },
]

/** The browser's download of a file made here. */
export function saveFile(blob, name) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

const stopped = () => new DOMException('Stopped', 'AbortError')
const POWERPOINT = 'application/vnd.openxmlformats-officedocument.presentationml.presentation'

/**
 * Exports a saved service (or a sermon's slides, `slides-…`). `onProgress({ done, total, step })`
 * reports how far it is; `signal` stops it. Returns the name of the file saved.
 */
export async function exportService(syncId, kind, { onProgress = () => {}, signal } = {}) {
  onProgress({ done: 0, total: 0, step: 'Opening the service…' })
  const [{ core, renderer }, result] = await Promise.all([loadShowCore(), churchApi(`community/service-documents/${encodeURIComponent(syncId)}`)])
  const deck = deckFromDocument(core, result.serviceDocument)
  const readPicture = id => readAssetBytes(syncId, id)
  if (kind === 'libreshow') {
    onProgress({ done: 0, total: 0, step: 'Packing the service and its pictures…' })
    const file = await libreshowFile(core, deck.project, readPicture)
    if (signal?.aborted) throw stopped()
    saveFile(file.blob, file.name)
    return file.name
  }
  if (!deck.slides.length) throw new Error('This service has no slides yet.')
  const screens = deck.screens.length ? deck.screens : deck.project.channelIds
  const total = deck.slides.length * screens.length
  const made = new Map()
  const maker = await slidePictureMaker({ core, renderer, deck, readPicture })
  try {
    let done = 0
    for (const screen of screens) {
      const pictures = []
      for (let index = 0; index < deck.slides.length; index++) {
        if (signal?.aborted) throw stopped()
        onProgress({ done, total, step: `Drawing slide ${index + 1} of ${deck.slides.length} for ${screenName(screen)}` })
        pictures.push(await maker.picture(index, screen))
        done++
      }
      made.set(screen, pictures)
    }
  } finally { maker.close() }
  const base = fileNameFor(deck.project, '')
  if (kind === 'pictures') {
    const files = []
    for (const [screen, pictures] of made) pictures.forEach((bytes, index) => files.push({ name: `${base}/${screenName(screen)}/${String(index + 1).padStart(3, '0')}.jpg`, bytes }))
    const name = `${base} pictures.zip`
    saveFile(new Blob([writeStoredZip(files)], { type: 'application/zip' }), name)
    return name
  }
  onProgress({ done: total, total, step: 'Making the PowerPoint…' })
  const { default: PptxGenJS } = await import('pptxgenjs')
  const files = []
  for (const [screen, pictures] of made) {
    if (signal?.aborted) throw stopped()
    const deckFile = new PptxGenJS()
    deckFile.layout = 'LAYOUT_WIDE'
    deckFile.title = deck.title
    pictures.forEach((bytes, index) => {
      const slide = deckFile.addSlide()
      slide.background = { color: '000000' }
      slide.addImage({ data: `data:image/jpeg;base64,${bytesToBase64(bytes)}`, x: 0, y: 0, w: 13.333, h: 7.5 })
      if (deck.slides[index].title) slide.addNotes(deck.slides[index].title)
    })
    files.push({ name: `${base} ${screenName(screen)}.pptx`, bytes: new Uint8Array(await deckFile.write({ outputType: 'arraybuffer' })) })
  }
  if (files.length === 1) { saveFile(new Blob([files[0].bytes], { type: POWERPOINT }), files[0].name); return files[0].name }
  const name = `${base} PowerPoint.zip`
  saveFile(new Blob([writeStoredZip(files)], { type: 'application/zip' }), name)
  return name
}

const today = () => new Date().toISOString().slice(0, 10)

/** A .libreshow file brought in as a new service. Returns the new service's syncId. */
export async function importService(file, { onProgress = () => {} } = {}) {
  onProgress({ done: 0, total: 0, step: 'Reading the file…' })
  const { core } = await loadShowCore()
  const { project, pictures } = await readLibreshowFile(core, file)
  let done = 0
  for (const { asset, bytes } of pictures) {
    onProgress({ done, total: pictures.length, step: `Sending picture ${done + 1} of ${pictures.length} to the church server…` })
    await uploadPictureBytes(asset, bytes)
    done++
  }
  onProgress({ done: 0, total: 0, step: 'Making the service…' })
  const serviceDate = /^\d{4}-\d{2}-\d{2}$/.test(project.serviceDate || '') ? project.serviceDate : today()
  const title = String(project.title || 'Service').trim().slice(0, 190) || 'Service'
  const syncId = `service-${serviceDate}-${uuid().slice(0, 8)}`
  const created = await churchApi('community/service-documents', { method: 'POST', body: { schemaVersion: 1, requestId: uuid(), syncId, title, serviceDate } })
  const envelope = created.serviceDocument?.documentSource ? created.serviceDocument
    : (await churchApi(`community/service-documents/${encodeURIComponent(created.serviceDocument?.syncId || syncId)}`)).serviceDocument
  const base = core.parseHeritageServiceDocumentSource(envelope.documentSource, { requireCanonical: false }).project
  const next = { ...JSON.parse(JSON.stringify(project)), id: base.id, revision: base.revision, title, serviceDate }
  await churchApi(`community/service-documents/${encodeURIComponent(envelope.syncId)}`, { method: 'PUT', body: {
    schemaVersion: 1, requestId: uuid(), syncId: envelope.syncId, baseSyncVersion: envelope.syncVersion, baseRevision: envelope.revision,
    documentSource: documentSourceFor(core, next, base), status: 'planning', saveKind: 'manual' } })
  return envelope.syncId
}
