// libre.show without signing in: the services, pictures and videos made here are kept in this
// browser (IndexedDB), and this service worker answers the app's requests for them at
// /__local/api/… exactly as a church's server answers /api/… (the same shapes), so the editor, Show
// and the .libreshow export work unchanged. Nothing here leaves the browser.
'use strict'

const PREFIX = '/__local/api/'
const DB = 'libre-show-this-browser'

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()))
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url)
  if (url.origin !== self.location.origin || !url.pathname.startsWith(PREFIX)) return
  event.respondWith(answer(event.request, url).catch(error => json({ error: error.message || 'Something went wrong in this browser.' }, error.status || 500)))
})

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
const fail = (status, message) => Object.assign(new Error(message), { status })

function open() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore('services', { keyPath: 'syncId' })
      request.result.createObjectStore('assets', { keyPath: 'assetId' })
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}
async function store(name, mode, work) {
  const db = await open()
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(name, mode)
    const result = work(transaction.objectStore(name))
    transaction.oncomplete = () => resolve(result && 'result' in result ? result.result : result)
    transaction.onerror = () => reject(transaction.error)
    transaction.onabort = () => reject(transaction.error || fail(507, 'This browser has no room left for it.'))
  })
}
const get = (name, key) => store(name, 'readonly', objects => objects.get(key))
const all = name => store(name, 'readonly', objects => objects.getAll())
const put = (name, value) => store(name, 'readwrite', objects => { objects.put(value) })

async function sha256(data) {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(byte => byte.toString(16).padStart(2, '0')).join('')
}

const SYNC_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/
const ASSET_ID = /^sha256:([a-f0-9]{64})$/
const projectOf = source => { try { return JSON.parse(source).project || {} } catch { return {} } }

async function blank({ syncId, title, serviceDate }) {
  const now = new Date().toISOString()
  const project = {
    schemaVersion: 1, kind: 'syncshow-service-project', id: syncId, title, serviceDate, createdAt: now, updatedAt: now, revision: 1,
    preferredProfileId: 'main-sanctuary', channelIds: ['english', 'russian', 'media'],
    channels: { english: { id: 'english', label: 'English', language: 'en' }, russian: { id: 'russian', label: 'Russian', language: 'ru' }, media: { id: 'media', label: 'Media', language: 'und' } },
    rootItemIds: [], items: {}, resources: {}, assets: {}, presetPack: { id: 'main-sanctuary', version: 1, sha256: null },
  }
  const documentSource = JSON.stringify({ schemaVersion: 1, kind: 'heritage-service-document', id: syncId, project })
  return { syncId, syncVersion: 1, revision: await sha256(documentSource), documentSource, status: 'planning', changedAt: now }
}

const summary = entry => {
  const project = projectOf(entry.documentSource)
  return { syncId: entry.syncId, syncVersion: entry.syncVersion, revision: entry.revision, status: entry.status, title: project.title || '', serviceDate: project.serviceDate || '', changedAt: entry.changedAt }
}
const envelope = entry => ({ syncId: entry.syncId, syncVersion: entry.syncVersion, revision: entry.revision, documentSource: entry.documentSource, status: entry.status, changedAt: entry.changedAt })

async function readBody(request) {
  try { return await request.json() } catch { throw fail(400, 'That request could not be read.') }
}

async function answer(request, url) {
  const route = url.pathname.slice(PREFIX.length)
  const method = request.method.toUpperCase()
  const parts = route.split('/').map(part => decodeURIComponent(part))

  if (route === 'community/me') return json({ name: '', initials: '', photoUrl: null, permissions: ['services'] })
  if (route === 'community/sermon-presentations') return json({ schemaVersion: 1, items: [], mayChoosePreacher: false, people: [] })
  if (route === 'community/service-sharing/shared-with-me') return json({ schemaVersion: 1, items: [] })

  if (route === 'community/service-documents') {
    if (method === 'GET') {
      const items = (await all('services')).map(summary).sort((a, b) => String(b.serviceDate).localeCompare(String(a.serviceDate)))
      return json({ schemaVersion: 1, items })
    }
    if (method === 'POST') {
      const body = await readBody(request)
      const syncId = String(body.syncId || '')
      const title = String(body.title || '').trim()
      if (!SYNC_ID.test(syncId) || !title || !/^\d{4}-\d{2}-\d{2}$/.test(String(body.serviceDate || ''))) throw fail(400, 'Enter a service title and date.')
      if (await get('services', syncId)) throw fail(409, 'That service already exists.')
      const entry = await blank({ syncId, title: title.slice(0, 200), serviceDate: body.serviceDate })
      await put('services', entry)
      return json({ schemaVersion: 1, serviceDocument: envelope(entry) }, 201)
    }
  }

  if (parts[0] === 'community' && parts[1] === 'service-documents') {
    if (parts[2] === 'library') {
      if (parts[3] === 'songs' || parts[3] === 'slides') return json({ schemaVersion: 1, items: [] })
      if (parts[3] === 'bible-passage') throw fail(503, 'Bible passages come from your church’s server. Sign in, or use the libre.show desktop app, which has Bibles of its own.')
      throw fail(404, 'Not in this browser.')
    }
    if (parts[2] === 'assets' && parts.length === 4 && method === 'PUT') {
      const assetId = parts[3]
      const match = ASSET_ID.exec(assetId)
      if (!match) throw fail(400, 'That picture or video name is not valid.')
      const blob = await request.blob()
      if (await sha256(await blob.arrayBuffer()) !== match[1]) throw fail(400, 'That file did not arrive whole. Please try again.')
      const mediaType = String(request.headers.get('content-type') || blob.type || 'application/octet-stream').split(';')[0]
      let width = null, height = null
      if (/^image\//.test(mediaType)) {
        try { const picture = await createImageBitmap(blob); width = picture.width; height = picture.height; picture.close() } catch { /* measured by the editor */ }
      }
      const asset = { assetId, mediaType, size: blob.size, width, height, orientation: 1 }
      await put('assets', { ...asset, blob: new Blob([blob], { type: mediaType }) })
      return json({ schemaVersion: 1, asset }, 201)
    }
    const syncId = parts[2]
    if (!SYNC_ID.test(syncId || '')) throw fail(400, 'That service name is not valid.')
    if (parts.length === 3) {
      const entry = await get('services', syncId)
      if (!entry) throw fail(404, 'Service not found.')
      if (method === 'GET') return json({ schemaVersion: 1, serviceDocument: envelope(entry), access: { role: 'editor', planner: true, canShare: false } })
      if (method === 'PUT') {
        const body = await readBody(request)
        if (typeof body.documentSource !== 'string') throw fail(400, 'That save is incomplete.')
        if (body.baseRevision !== entry.revision) throw fail(412, 'This service changed meanwhile.')
        const next = { ...entry, syncVersion: entry.syncVersion + 1, revision: await sha256(body.documentSource), documentSource: body.documentSource, status: body.status || entry.status, changedAt: new Date().toISOString() }
        await put('services', next)
        return json({ schemaVersion: 1, serviceDocument: envelope(next) })
      }
    }
    if (parts[3] === 'assets' && parts.length === 5 && method === 'GET') {
      const asset = await get('assets', parts[4])
      if (!asset) throw fail(404, 'This picture isn’t in this browser.')
      return new Response(asset.blob, { headers: { 'Content-Type': asset.mediaType, 'Cache-Control': 'no-store' } })
    }
  }
  throw fail(404, 'Not in this browser.')
}
