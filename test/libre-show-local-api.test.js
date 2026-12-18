'use strict';
// libre.show's window answered on this computer: services read and saved through the church when
// it answers, kept here when it doesn't, and sent later, combined with what others saved meanwhile.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const core = require('../packages/service-core');
const { LocalShowApi } = require('../src/services/libre-show/LocalShowApi');

const sha256 = value => crypto.createHash('sha256').update(value).digest('hex');
const API = 'libreshow://app/api/';

/** A church server that keeps services in memory, as the real one answers them. */
function fakeChurch() {
  const services = new Map();
  const assets = new Map();
  const church = { services, assets, online: true, puts: 0, seenAuthorization: new Set() };
  const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  church.fetch = async (url, options = {}) => {
    if (!church.online) throw new TypeError('fetch failed');
    church.seenAuthorization.add(new Headers(options.headers).get('authorization'));
    const target = new URL(url);
    const route = target.pathname.replace(/^\/api\//, '');
    const method = options.method || 'GET';
    if (route === 'community/service-documents' && method === 'GET') {
      return reply({ schemaVersion: 1, items: [...services.values()].map(entry => ({ syncId: entry.syncId, syncVersion: entry.syncVersion, revision: entry.revision, status: entry.status, title: core.parseHeritageServiceDocumentSource(entry.documentSource, { requireCanonical: false }).project.title, serviceDate: '2026-12-20', changedAt: null })) });
    }
    if (route === 'community/service-documents' && method === 'POST') {
      const body = JSON.parse(options.body);
      if (services.has(body.syncId)) return reply({ error: 'exists' }, 409);
      const blank = new LocalShowApi({ rootPath: os.tmpdir(), getScope: async () => null, core }).blankDocument(body);
      services.set(body.syncId, blank);
      return reply({ schemaVersion: 1, serviceDocument: blank }, 201);
    }
    const asset = /^community\/service-documents\/assets\/(.+)$/.exec(route);
    if (asset && method === 'PUT') {
      const bytes = Buffer.from(options.body);
      assets.set(decodeURIComponent(asset[1]), bytes);
      return reply({ schemaVersion: 1, asset: { mediaType: 'image/png', size: bytes.length } });
    }
    const one = /^community\/service-documents\/([^/]+)$/.exec(route);
    if (one) {
      const syncId = decodeURIComponent(one[1]);
      const current = services.get(syncId);
      if (!current) return reply({ error: 'Service not found.' }, 404);
      if (method === 'GET') return reply({ schemaVersion: 1, serviceDocument: current, access: { role: 'editor', planner: true, canShare: true } });
      if (method === 'PUT') {
        church.puts += 1;
        const body = JSON.parse(options.body);
        if (body.baseRevision !== current.revision) return reply({ error: 'Changed meanwhile.' }, 412);
        const next = { ...current, syncVersion: current.syncVersion + 1, revision: sha256(body.documentSource), documentSource: body.documentSource };
        services.set(syncId, next);
        return reply({ schemaVersion: 1, serviceDocument: next });
      }
    }
    return reply({ error: 'Not found' }, 404);
  };
  return church;
}

function setup({ kind = 'church', member = false } = {}) {
  // Reached through a link, as the temporary folder is on macOS: the stores must still write safely.
  const realRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'libre-show-api-'));
  const rootPath = `${realRoot}-link`;
  fs.symlinkSync(realRoot, rootPath, process.platform === 'win32' ? 'junction' : 'dir');
  const church = fakeChurch();
  const changes = [];
  const connection = member
    ? { kind: 'member', id: 'https://church.example', baseUrl: 'https://church.example/', apiBaseUrl: 'https://church.example/api', accessToken: 'member-token', member: { displayName: 'Pat Example' } }
    : { id: 'connection-1', baseUrl: 'https://church.example/', accessToken: 'secret-token', account: { displayName: 'Pat Example' }, canReadServiceDocuments: true, canWriteServiceDocuments: true };
  const api = new LocalShowApi({
    rootPath,
    getScope: async () => (kind === 'church' ? { kind, connection } : { kind }),
    core,
    loadMerge: () => import(pathToFileURL(path.join(__dirname, '..', 'src', 'services', 'libre-show', 'vendor', 'merge.mjs')).href),
    fetch: church.fetch,
    onChange: change => changes.push(change),
    log: { error() {}, warn() {} }
  });
  const call = async (method, route, body) => {
    const response = await api.handle(new Request(`${API}${route}`, { method, ...(body !== undefined ? { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } } : {}) }));
    return { status: response.status, body: await response.json().catch(() => null) };
  };
  return { api, church, changes, call, rootPath };
}

const projectOf = serviceDocument => core.parseHeritageServiceDocumentSource(serviceDocument.documentSource, { requireCanonical: false }).project;
function edited(serviceDocument, change) {
  const project = JSON.parse(JSON.stringify(projectOf(serviceDocument)));
  change(project);
  project.revision += 1;
  return core.serializeHeritageServiceDocument(core.createHeritageServiceDocument(project));
}
const save = (call, syncId, from, change) => call('PUT', `community/service-documents/${syncId}`, {
  schemaVersion: 1, requestId: crypto.randomUUID(), syncId, baseSyncVersion: from.syncVersion, baseRevision: from.revision,
  documentSource: edited(from, change), status: 'planning', saveKind: 'automatic'
});

async function churchService(church, syncId, title) {
  const blank = new LocalShowApi({ rootPath: os.tmpdir(), getScope: async () => null, core }).blankDocument({ syncId, title, serviceDate: '2026-12-20' });
  church.services.set(syncId, blank);
  return blank;
}

test('online: reads and saves go to the church, and a copy is kept here', async () => {
  const { church, call } = setup();
  await churchService(church, 'service-a', 'Sunday');
  const list = await call('GET', 'community/service-documents');
  assert.equal(list.status, 200);
  assert.deepEqual(list.body.items.map(item => item.title), ['Sunday']);
  const read = await call('GET', 'community/service-documents/service-a');
  assert.equal(read.status, 200);
  const saved = await save(call, 'service-a', read.body.serviceDocument, project => { project.title = 'Sunday morning'; });
  assert.equal(saved.status, 200);
  assert.equal(projectOf(church.services.get('service-a')).title, 'Sunday morning');
  assert.ok(church.seenAuthorization.has('SyncShow secret-token'), 'the church sees this computer’s sign-in');
  // A clash with someone else's save comes back to the page, which combines them itself.
  const stale = await save(call, 'service-a', read.body.serviceDocument, project => { project.title = 'Other'; });
  assert.equal(stale.status, 412);
  church.online = false;
  const offline = await call('GET', 'community/service-documents/service-a');
  assert.equal(offline.status, 200);
  assert.equal(projectOf(offline.body.serviceDocument).title, 'Sunday morning');
  const offlineList = await call('GET', 'community/service-documents');
  assert.deepEqual(offlineList.body.items.map(item => item.title), ['Sunday morning']);
  assert.equal(offlineList.body.offline, true);
});

test('offline: saves are kept here, chained, and sent when the church answers again', async () => {
  const { api, church, call } = setup();
  await churchService(church, 'service-b', 'Sunday');
  const first = (await call('GET', 'community/service-documents/service-b')).body.serviceDocument;
  church.online = false;
  const one = await save(call, 'service-b', first, project => { project.title = 'Kept here once'; });
  assert.equal(one.status, 200);
  assert.equal(one.body.savedHere, true);
  const two = await save(call, 'service-b', one.body.serviceDocument, project => { project.title = 'Kept here twice'; });
  assert.equal(two.status, 200);
  assert.equal(church.puts, 0);
  const view = await call('GET', 'community/service-documents/service-b');
  assert.equal(projectOf(view.body.serviceDocument).title, 'Kept here twice');
  church.online = true;
  const space = await api.currentSpace();
  space.offlineUntil = 0;
  await api.pushPending(space);
  assert.equal(projectOf(church.services.get('service-b')).title, 'Kept here twice');
  assert.deepEqual(await space.store.pending(), []);
});

test('offline changes and someone else’s save meanwhile are combined when sent', async () => {
  const { api, church, call } = setup();
  await churchService(church, 'service-c', 'Sunday');
  const first = (await call('GET', 'community/service-documents/service-c')).body.serviceDocument;
  church.online = false;
  await save(call, 'service-c', first, project => { project.title = 'Title from this computer'; });
  // Meanwhile someone changes the date on the web.
  const theirs = church.services.get('service-c');
  const theirSource = edited(theirs, project => { project.serviceDate = '2026-12-27'; });
  church.services.set('service-c', { ...theirs, syncVersion: theirs.syncVersion + 1, revision: sha256(theirSource), documentSource: theirSource });
  church.online = true;
  const space = await api.currentSpace();
  space.offlineUntil = 0;
  await api.pushPending(space);
  const result = projectOf(church.services.get('service-c'));
  assert.equal(result.title, 'Title from this computer');
  assert.equal(result.serviceDate, '2026-12-27');
  assert.deepEqual(await space.store.pending(), []);
});

test('a service made offline is made on the church when it answers, with its slides', async () => {
  const { api, church, call } = setup();
  church.online = false;
  const made = await call('POST', 'community/service-documents', { schemaVersion: 1, requestId: crypto.randomUUID(), syncId: 'service-2026-12-20-aaaa1111', title: 'Made offline', serviceDate: '2026-12-20' });
  assert.equal(made.status, 201);
  const renamed = await save(call, 'service-2026-12-20-aaaa1111', made.body.serviceDocument, project => { project.title = 'Made offline, renamed'; });
  assert.equal(renamed.status, 200);
  const list = await call('GET', 'community/service-documents');
  assert.deepEqual(list.body.items.map(item => [item.title, item.savedHere]), [['Made offline, renamed', true]]);
  church.online = true;
  const space = await api.currentSpace();
  space.offlineUntil = 0;
  await api.pushPending(space);
  assert.equal(projectOf(church.services.get('service-2026-12-20-aaaa1111')).title, 'Made offline, renamed');
  assert.deepEqual(await space.store.pending(), []);
});

test('pictures added offline are kept here, shown from here, and sent before their service', async () => {
  const { api, church } = setup();
  church.online = false;
  const bytes = Buffer.from('not really a png, but bytes');
  const assetId = `sha256:${sha256(bytes)}`;
  const put = await api.handle(new Request(`${API}community/service-documents/assets/${encodeURIComponent(assetId)}`, { method: 'PUT', body: bytes, headers: { 'Content-Type': 'image/png' } }));
  assert.equal(put.status, 201);
  const shown = await api.handle(new Request(`${API}community/service-documents/service-x/assets/${encodeURIComponent(assetId)}`));
  assert.equal(shown.status, 200);
  assert.deepEqual(Buffer.from(await shown.arrayBuffer()), bytes);
  church.online = true;
  const space = await api.currentSpace();
  space.offlineUntil = 0;
  await api.pushPending(space);
  assert.deepEqual(church.assets.get(assetId), bytes);
  const wrong = await api.handle(new Request(`${API}community/service-documents/assets/${encodeURIComponent(`sha256:${'0'.repeat(64)}`)}`, { method: 'PUT', body: bytes, headers: { 'Content-Type': 'image/png' } }));
  assert.equal(wrong.status, 400, 'a file whose bytes are not its name is refused');
});

test('on this computer alone: services are made, saved and listed here only', async () => {
  const { church, call } = setup({ kind: 'local' });
  const made = await call('POST', 'community/service-documents', { schemaVersion: 1, requestId: crypto.randomUUID(), syncId: 'service-local-1', title: 'Here only', serviceDate: '2026-12-20' });
  assert.equal(made.status, 201);
  const saved = await save(call, 'service-local-1', made.body.serviceDocument, project => { project.title = 'Here only, renamed'; });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.serviceDocument.syncVersion, 2);
  const stale = await save(call, 'service-local-1', made.body.serviceDocument, project => { project.title = 'Old'; });
  assert.equal(stale.status, 412);
  const list = await call('GET', 'community/service-documents');
  assert.deepEqual(list.body.items.map(item => item.title), ['Here only, renamed']);
  const me = await call('POST', 'community/me', {});
  assert.deepEqual(me.body.permissions, ['services', 'songs']);
  const editing = await call('GET', 'community/service-documents/service-local-1/editing?tab=abc');
  assert.equal(editing.status, 404, 'editing together needs a church');
  assert.equal(church.puts, 0);
  assert.equal(church.seenAuthorization.size, 0, 'nothing went to any church');
});

test('a copy is kept ready for Sunday: upcoming services and their pictures open with no internet', async () => {
  const { api, church, call } = setup();
  const bytes = Buffer.from('a picture for Sunday');
  const assetId = `sha256:${sha256(bytes)}`;
  church.assets.set(assetId, bytes);
  const blank = await churchService(church, 'service-soon', 'Next Sunday');
  const source = edited(blank, project => { project.assets = { [assetId]: { id: assetId, kind: 'image', mediaType: 'image/png', sha256: sha256(bytes), fileName: 'sunday.png', storedName: `${sha256(bytes)}.png`, size: bytes.length, width: 1, height: 1, orientation: 1, createdAt: '2026-12-17T00:00:00.000Z' } }; });
  church.services.set('service-soon', { ...blank, revision: sha256(source), documentSource: source });
  const realFetch = church.fetch;
  api.fetch = async (url, options = {}) => {
    const route = new URL(url).pathname.replace(/^\/api\//, '');
    const asset = /^community\/service-documents\/[^/]+\/assets\/(.+)$/.exec(route);
    if (asset && church.online) return new Response(church.assets.get(decodeURIComponent(asset[1])), { headers: { 'Content-Type': 'image/png' } });
    return realFetch(url, options);
  };
  const space = await api.currentSpace();
  const result = await api.warm(space, { now: new Date('2026-12-17T12:00:00Z') });
  assert.equal(result.kept, 1);
  church.online = false;
  const view = await call('GET', 'community/service-documents/service-soon');
  assert.equal(view.status, 200);
  assert.equal(await space.store.hasAsset(assetId), true, 'its picture is on this computer');
});

test('on this computer alone: songs are made, listed, found by the editor, changed and kept', async () => {
  const { call } = setup({ kind: 'local' });
  const made = await call('POST', 'songs?depth=0', { title: 'Amazing Grace', russianTitle: 'О благодать', authors: ['John Newton'],
    lyrics: 'Verse 1\nAmazing grace, how sweet the sound\nThat saved a wretch like me\n\nI once was lost\nBut now am found\nChorus\nMy chains are gone', russianLyrics: 'Куплет 1\nО благодать', tags: ['Communal'] });
  assert.equal(made.status, 201);
  const id = made.body.doc.id;
  assert.match(id, /^local-song-/);
  const list = await call('GET', 'songs?depth=0&limit=2000&sort=title');
  assert.deepEqual(list.body.docs.map(song => song.title), ['Amazing Grace']);
  const read = await call('GET', `songs/${id}?depth=0`);
  assert.equal(read.body.lyrics, 'Verse 1\nAmazing grace, how sweet the sound\nThat saved a wretch like me\n\nI once was lost\nBut now am found\n\nChorus\nMy chains are gone');
  assert.equal(read.body.russianLyrics, 'Куплет 1\nО благодать');
  assert.deepEqual(read.body.tags, ['Communal']);
  const library = await call('GET', 'community/service-documents/library/songs');
  assert.deepEqual(library.body.items.map(item => [item.title, item.russianTitle]), [['Amazing Grace', 'О благодать']]);
  const item = await call('GET', `community/service-documents/library/songs/${id}`);
  assert.equal(item.body.item.syncDocuments.length, 2, 'each language is its own song document, as the church keeps them');
  const changed = await call('PATCH', `songs/${id}?depth=0`, { title: 'Amazing Grace (My Chains Are Gone)' });
  assert.equal(changed.body.doc.title, 'Amazing Grace (My Chains Are Gone)');
  assert.equal(changed.body.doc.lyrics, read.body.lyrics, 'words not sent stay as they were');
  const archived = await call('PATCH', `songs/${id}?depth=0`, { status: 'archived' });
  assert.equal(archived.status, 200);
  assert.deepEqual((await call('GET', 'songs?depth=0')).body.docs, []);
});

test('signed in with libre.church: requests go as the member, and the same copies are kept', async () => {
  const { church, call } = setup({ member: true });
  await churchService(church, 'service-m', 'Sunday');
  const list = await call('GET', 'community/service-documents');
  assert.deepEqual(list.body.items.map(item => item.title), ['Sunday']);
  assert.ok(church.seenAuthorization.has('Community member-token'), 'the church sees the member’s own sign-in');
  assert.ok(![...church.seenAuthorization].some(value => String(value).startsWith('SyncShow')));
  const me = await call('POST', 'community/me', {});
  assert.equal(me.body.name, 'Pat Example', 'with no profile from the church, the name from the sign-in');
});

test('the church’s sign-in is only ever sent to the church, never back to the window', async () => {
  const { call } = setup();
  const me = await call('POST', 'community/me', {});
  assert.equal(me.body.name, 'Pat Example');
  assert.equal(me.body.initials, 'PE');
  assert.ok(!JSON.stringify(me.body).includes('secret-token'));
});
