// A .libreshow file: one service with its pictures, the same file libre.show's desktop app saves and
// opens (formerly .syncshow-service). It is a stored ZIP with manifest.json, project.json (the
// service, exactly as SyncShow writes it) and assets/<sha256>.<ext>; see SyncShow
// src/services/project/ServiceProjectExchange.js. Both apps check every checksum on the way in.
import { readStoredZip, writeStoredZip } from '../lib/storedZip.js'

export const LIBRESHOW_KIND = 'syncshow-service-project-bundle'
export const LIBRESHOW_EXTENSIONS = ['.libreshow', '.syncshow-service']
const MAX_FILE_BYTES = 128 * 1024 * 1024
const PICTURE_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpeg', 'image/webp': 'webp' }
const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })

export async function sha256Hex(bytes) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(value => value.toString(16).padStart(2, '0')).join('')
}

const isRecord = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const stable = value => Array.isArray(value) ? value.map(stable)
  : isRecord(value) ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])])) : value
const canonicalJson = value => `${JSON.stringify(stable(value))}\n`

function serializeManifest(manifest) {
  return `${JSON.stringify({
    kind: manifest.kind,
    schemaVersion: manifest.schemaVersion,
    bundleId: manifest.bundleId,
    createdBy: { application: manifest.createdBy.application, version: manifest.createdBy.version },
    project: { path: manifest.project.path, id: manifest.project.id, schemaVersion: manifest.project.schemaVersion,
      revisionId: manifest.project.revisionId, sha256: manifest.project.sha256, size: manifest.project.size },
    assets: manifest.assets.map(asset => ({ id: asset.id, path: asset.path, kind: asset.kind, storedName: asset.storedName,
      mediaType: asset.mediaType, sha256: asset.sha256, size: asset.size })),
  }, null, 2)}\n`
}

/** What kind of picture the bytes are, from their first bytes. */
export function pictureFormat(bytes) {
  if (bytes.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((value, index) => bytes[index] === value)) return 'png'
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg'
  if (bytes.length >= 12 && String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP') return 'webp'
  return null
}

/** A name for the file: its date and title, as the desktop app names it. */
export function fileNameFor(project, extension = '.libreshow') {
  const slug = String(project.title || '').normalize('NFKD').replace(/[^\x00-\x7f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'service'
  return `${project.serviceDate || 'service'}-${slug}${extension}`
}

/**
 * The service as a .libreshow file. `readPicture(assetId)` gives a picture's bytes. Videos and custom
 * preset packs can't travel in the file yet, as in the desktop app.
 */
export async function libreshowFile(core, project, readPicture, version = 'web') {
  if (project.presetPack?.sha256) throw new Error('This service uses a custom preset pack, which a libre.show file can’t carry yet.')
  const projectBytes = encoder.encode(core.serializeServiceProject(project))
  const projectSha = await sha256Hex(projectBytes)
  const assets = [], pictures = new Map()
  for (const id of Object.keys(project.assets || {}).sort()) {
    const asset = project.assets[id]
    if (asset.kind !== 'image') throw new Error('This service has a video, which a libre.show file can’t carry yet.')
    const bytes = await readPicture(id)
    if (!bytes || bytes.length !== asset.size || await sha256Hex(bytes) !== asset.sha256) throw new Error(`A picture in this service (${asset.fileName || id}) could not be read from the church server.`)
    assets.push({ id, path: `assets/${asset.storedName}`, kind: 'image', storedName: asset.storedName, mediaType: asset.mediaType, sha256: asset.sha256, size: asset.size })
    pictures.set(id, bytes)
  }
  const base = { kind: LIBRESHOW_KIND, schemaVersion: 1, createdBy: { application: 'libre.show', version: String(version).slice(0, 120) || 'web' },
    project: { path: 'project.json', id: project.id, schemaVersion: project.schemaVersion, revisionId: projectSha, sha256: projectSha, size: projectBytes.length },
    assets }
  const manifest = { kind: base.kind, schemaVersion: base.schemaVersion, bundleId: await sha256Hex(encoder.encode(canonicalJson(base))),
    createdBy: base.createdBy, project: base.project, assets: base.assets }
  const bytes = writeStoredZip([
    { name: 'manifest.json', bytes: encoder.encode(serializeManifest(manifest)) },
    { name: 'project.json', bytes: projectBytes },
    ...assets.map(asset => ({ name: asset.path, bytes: pictures.get(asset.id) })),
  ])
  return { blob: new Blob([bytes], { type: 'application/octet-stream' }), name: fileNameFor(project), size: bytes.length }
}

const refuse = message => { throw new Error(message) }
const SHA256 = /^[a-f0-9]{64}$/

/**
 * A .libreshow (or older .syncshow-service) file read and checked: its service and its pictures.
 * Anything that doesn't add up (a checksum, a missing or extra picture) is refused.
 */
export async function readLibreshowFile(core, file) {
  if (!file || file.size < 22 || file.size > MAX_FILE_BYTES) refuse('Choose a libre.show file (.libreshow) up to 128 MB.')
  const files = readStoredZip(new Uint8Array(await file.arrayBuffer()))
  const manifestBytes = files.get('manifest.json') || refuse('This is not a libre.show file.')
  let manifest
  try { manifest = JSON.parse(decoder.decode(manifestBytes)) } catch { refuse('This file is damaged or is not a libre.show file.') }
  if (manifest?.kind !== LIBRESHOW_KIND || manifest.schemaVersion !== 1) refuse('This file was made by a newer libre.show, or is not a libre.show file.')
  const { project: entry, assets } = manifest
  if (!isRecord(entry) || entry.path !== 'project.json' || !SHA256.test(entry.sha256) || !Array.isArray(assets)) refuse('This file is damaged.')
  const base = { kind: manifest.kind, schemaVersion: manifest.schemaVersion, createdBy: manifest.createdBy, project: entry, assets }
  if (await sha256Hex(encoder.encode(canonicalJson(base))) !== manifest.bundleId) refuse('This file is damaged (its contents list doesn’t match).')
  const expected = new Set(['manifest.json', 'project.json', ...assets.map(asset => asset.path)])
  if (expected.size !== files.size || [...files.keys()].some(name => !expected.has(name))) refuse('This file is damaged (it has missing or extra parts).')
  const projectBytes = files.get('project.json')
  if (projectBytes.length !== entry.size || await sha256Hex(projectBytes) !== entry.sha256) refuse('This file is damaged (the service doesn’t match its checksum).')
  let project
  try { project = core.normalizeServiceProject(JSON.parse(decoder.decode(projectBytes))) } catch (reason) { refuse(`The service in this file can’t be read: ${reason.message}`) }
  const listed = Object.keys(project.assets || {}).sort(), declared = assets.map(asset => asset.id).sort()
  if (listed.length !== declared.length || listed.some((id, index) => id !== declared[index])) refuse('This file is damaged (its pictures don’t match the service).')
  const pictures = []
  for (const asset of assets) {
    const bytes = files.get(asset.path), stored = project.assets[asset.id]
    if (!bytes || asset.kind !== 'image' || stored.sha256 !== asset.sha256 || stored.size !== asset.size || bytes.length !== asset.size
      || asset.id !== `sha256:${asset.sha256}` || await sha256Hex(bytes) !== asset.sha256 || PICTURE_TYPES[asset.mediaType] !== pictureFormat(bytes)) {
      refuse(`A picture in this file (${stored?.fileName || asset.id}) is damaged.`)
    }
    pictures.push({ asset: stored, bytes })
  }
  return { project, pictures }
}
