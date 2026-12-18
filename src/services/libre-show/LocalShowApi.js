'use strict';

// libre.show's window asks for the church server's addresses (libreshow://app/api/…), and this
// answers them on the computer:
//
// - Connected to a church: services are read from the church when it answers and kept here; when
//   it does not, the copy here answers. Saves go to the church; with no internet they are kept here
//   and sent later, combined with anything others changed meanwhile (the same merge as the web
//   editor's). Everything else the pages read (songs, the Bible, templates, Media) is kept as it
//   last came, so the pages open offline too.
// - On this computer alone: the same addresses, answered only from here.
//
// The church's sign-in never reaches the window: it is added here, to requests to the church only.

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { ServiceDocumentStore, requireSyncId, sha256 } = require('./ServiceDocumentStore');
const { ResponseCache } = require('./ResponseCache');
const { LocalSongs } = require('./LocalSongs');

const REQUEST_TIMEOUT_MS = 8000;
const ASSET_TIMEOUT_MS = 180000;
const OFFLINE_PAUSE_MS = 10000;
const MAX_JSON_BYTES = 32 * 1024 * 1024;
const MAX_UPLOAD_BYTES = 1024 * 1024 * 1024;
const ASSET_IN_PATH = /(?:^|\/)assets\/(sha256(?::|%3A)[a-f0-9]{64})$/i;

class OfflineError extends Error {}

/** The church's web address: from libre.church's sign-in, or from the older approval. */
const churchOrigin = connection => {
  try { return new URL(connection.apiBaseUrl || connection.baseUrl).origin; } catch { return String(connection.id); }
};
/** The church's API ("…/api/"), where libre.show's requests go. */
const apiRoot = connection => (connection.kind === 'member' && connection.apiBaseUrl
  ? `${connection.apiBaseUrl.replace(/\/+$/, '')}/`
  : new URL('/api/', connection.baseUrl).href);

function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers } });
}

function failure(status, message, code = undefined) {
  return json({ error: message, ...(code ? { code } : {}) }, status);
}

async function readJsonBody(request) {
  const text = await request.text();
  if (Buffer.byteLength(text) > MAX_JSON_BYTES) {
    const error = new Error('That is too large to save.');
    error.status = 413;
    throw error;
  }
  if (!text) return {};
  try { return JSON.parse(text); } catch {
    const error = new Error('That request could not be read.');
    error.status = 400;
    throw error;
  }
}

const now = () => new Date().toISOString();
const initialsOf = name => {
  const words = String(name || '').replace(/@.*/, '').trim().split(/[\s._-]+/).filter(Boolean);
  if (!words.length) return '';
  return (words.length === 1 ? [...words[0]].slice(0, 2) : [[...words[0]][0], [...words.at(-1)][0]]).join('').toLocaleUpperCase();
};

class LocalShowApi {
  /**
   * @param {object} options
   * @param {string} options.rootPath where everything is kept (one folder per church, and "local")
   * @param {() => Promise<object|null>} options.getScope { kind: 'church', connection } with its
   *   accessToken, { kind: 'local' }, or null before the person chose
   * @param {object} options.core the desktop's service core (documents and projects)
   * @param {() => Promise<object>} options.loadMerge the web editor's merge module
   * @param {(request: Request) => Promise<Response|null>} [options.offlineAnswer] Bible passages
   * @param {(bytes: Buffer, mediaType: string) => Promise<object>} [options.inspectAsset]
   * @param {(event: object) => void} [options.onChange]
   */
  constructor({ rootPath, getScope, core, loadMerge, fetch: fetchImpl = globalThis.fetch, offlineAnswer = null, inspectAsset = null, onChange = () => {}, log = console, localSongsRoot = null }) {
    // On this computer alone, songs are kept here (with the classic layout's own songs).
    this.localSongs = new LocalSongs({ rootPath: localSongsRoot || path.join(this.rootPath || rootPath, 'local', 'songs') });
    // The folder's real path: the safe writes refuse a path reached through a link (as the
    // temporary folder is on macOS, and some Windows profiles are).
    require('node:fs').mkdirSync(rootPath, { recursive: true, mode: 0o700 });
    this.rootPath = require('node:fs').realpathSync.native(rootPath);
    this.getScope = getScope;
    this.core = core;
    this.loadMerge = loadMerge;
    this.fetch = fetchImpl;
    this.offlineAnswer = offlineAnswer;
    this.inspectAsset = inspectAsset;
    this.onChange = onChange;
    this.log = log;
    this.spaces = new Map();
  }

  // ── Where the answers come from ──────────────────────────────────────────────────────────────

  space(scope) {
    // One church's copies, however this computer signs in to it (libre.church, or the older approval).
    const key = scope.kind === 'church' ? `church-${sha256(churchOrigin(scope.connection)).slice(0, 24)}` : 'local';
    if (!this.spaces.has(key)) {
      const root = path.join(this.rootPath, key);
      this.spaces.set(key, {
        key,
        root,
        store: new ServiceDocumentStore({ rootPath: path.join(root, 'services') }),
        cache: new ResponseCache({ rootPath: path.join(root, 'responses') }),
        offlineUntil: 0,
        pushing: null
      });
    }
    const space = this.spaces.get(key);
    space.kind = scope.kind;
    space.connection = scope.connection || null;
    return space;
  }

  async currentSpace() {
    const scope = await this.getScope();
    return scope ? this.space(scope) : null;
  }

  /** Whether to ask the church now: not within a short pause after it last failed to answer. */
  online(space) {
    return space.kind === 'church' && Date.now() >= space.offlineUntil;
  }

  /** Whether the church answered the last time it was asked (for the window's "kept here" notes). */
  connected(space) {
    return space.kind === 'church' && !space.offlineSince;
  }

  markOffline(space) {
    const was = !space.offlineSince;
    space.offlineUntil = Date.now() + OFFLINE_PAUSE_MS;
    space.offlineSince ||= now();
    if (was) this.onChange({ type: 'connection', online: false });
  }

  markOnline(space) {
    const was = space.offlineSince;
    space.offlineUntil = 0;
    space.offlineSince = null;
    if (was) {
      this.onChange({ type: 'connection', online: true });
      void this.pushPending(space).then(() => this.warm(space)).catch(() => {});
    }
  }

  /** A request to the church, signed in as this computer. Throws OfflineError when it can't be reached. */
  async forward(space, { method = 'GET', route, search = '', headers = {}, body, timeoutMs = REQUEST_TIMEOUT_MS }) {
    const connection = space.connection;
    const target = new URL(`${route}${search}`, apiRoot(connection));
    const sent = new Headers();
    for (const [name, value] of Object.entries(headers)) if (value != null) sent.set(name, value);
    // Signed in with libre.church: as the member, as on the web. Else this computer's older approval.
    sent.set('Authorization', connection.kind === 'member' ? `Community ${connection.accessToken}` : `SyncShow ${connection.accessToken}`);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response;
    try {
      response = await this.fetch(target, { method, headers: sent, body, signal: controller.signal, redirect: 'error', cache: 'no-store' });
    } catch (error) {
      clearTimeout(timer);
      this.markOffline(space);
      throw new OfflineError(error?.message || 'The church server did not answer.');
    }
    // Waits only for the answer to begin: a stream (editing together) stays open while the page reads it.
    clearTimeout(timer);
    if (response.status >= 500 && response.status !== 501) {
      this.markOffline(space);
      throw new OfflineError(`The church server answered ${response.status}.`);
    }
    this.markOnline(space);
    if (response.status === 401 && connection.kind === 'member') this.onChange({ type: 'signedOut' });
    return response;
  }

  // ── The router ───────────────────────────────────────────────────────────────────────────────

  async handle(request) {
    const url = new URL(request.url);
    const route = url.pathname.replace(/^\/api\/?/, '');
    try {
      const space = await this.currentSpace();
      if (!space) return failure(401, 'Connect libre.show to your church, or choose to use it on this computer only.', 'NOT_SET_UP');
      return await this.route(space, request, route, url);
    } catch (error) {
      if (error instanceof OfflineError) return failure(503, 'The church server can’t be reached. Your work is kept on this computer.', 'OFFLINE');
      const status = Number.isInteger(error?.status) ? error.status : 500;
      if (status >= 500) this.log.error?.('[libre.show] Request failed:', route, error?.code || error?.name, error?.message);
      return failure(status, status >= 500 ? 'Something went wrong on this computer. Please try again.' : error.message, error?.code);
    }
  }

  async route(space, request, route, url) {
    const method = request.method.toUpperCase();
    const parts = route.split('/');
    if (route === 'community/me') return this.me(space);
    if (route === 'community/service-documents') {
      if (method === 'GET') return this.listServices(space);
      if (method === 'POST') return this.createService(space, await readJsonBody(request));
      return failure(405, 'Not allowed.');
    }
    if (parts[0] === 'community' && parts[1] === 'service-documents' && parts.length >= 3) {
      if (parts[2] === 'assets' && parts.length === 4) {
        if (method !== 'PUT') return failure(405, 'Not allowed.');
        return this.uploadAsset(space, decodeURIComponent(parts[3]), request);
      }
      if (parts[2] !== 'library') {
        const syncId = requireSyncId(decodeURIComponent(parts[2]));
        if (parts.length === 3) {
          if (method === 'GET') return this.readService(space, syncId);
          if (method === 'PUT') return this.saveService(space, syncId, await readJsonBody(request));
          return failure(405, 'Not allowed.');
        }
        if (parts[3] === 'assets' && parts.length === 5 && method === 'GET') return this.readAsset(space, syncId, decodeURIComponent(parts[4]), route, url.search);
        return this.passThrough(space, request, route, url);
      }
    }
    return this.resource(space, request, route, url);
  }

  // ── Who is signed in ─────────────────────────────────────────────────────────────────────────

  async me(space) {
    if (space.kind !== 'church') return json({ name: '', initials: '', photoUrl: null, permissions: ['services', 'songs'] });
    if (space.connection.kind === 'member') return this.memberProfile(space);
    const account = space.connection.account || {};
    const name = String(account.displayName || account.name || account.email || '');
    const permissions = [];
    if (space.connection.canWriteServiceDocuments || space.connection.canReadServiceDocuments) permissions.push('services');
    // The song library's own page needs the church's member sign-in, which a paired computer
    // doesn't have; songs are still found and added to services from the editor.

    if (space.connection.canWriteSermons) permissions.push('sermons');
    return json({ name, initials: initialsOf(name), photoUrl: null, permissions });
  }

  /** The member's profile from the church (kept for offline); their photo is fetched through here. */
  async memberProfile(space) {
    const response = await this.resource(space, new Request('libreshow://app/api/community/me', { method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json' } }), 'community/me', new URL('libreshow://app/api/community/me')).catch(() => null);
    let profile = null;
    if (response?.ok) profile = await response.json().catch(() => null);
    if (!profile?.permissions) {
      const member = space.connection.member || {};
      const name = String(member.displayName || member.email || '');
      return json({ name, initials: initialsOf(name), photoUrl: null, permissions: ['services', 'songs', 'sermons'] });
    }
    // A photo on the church's site is shown through libre.show's own address (the window reaches nothing else).
    if (typeof profile.photoUrl === 'string') {
      try {
        const photo = new URL(profile.photoUrl, apiRoot(space.connection));
        const root = new URL(apiRoot(space.connection));
        profile.photoUrl = photo.origin === root.origin && photo.pathname.startsWith(root.pathname)
          ? `libreshow://app/api/${photo.pathname.slice(root.pathname.length)}${photo.search}` : null;
      } catch { profile.photoUrl = null; }
    }
    return json(profile);
  }

  // ── Services ─────────────────────────────────────────────────────────────────────────────────

  summaryOf(serviceDocument) {
    try {
      const { project } = this.core.parseHeritageServiceDocumentSource(serviceDocument.documentSource, { requireCanonical: false });
      return { title: project.title || '', serviceDate: project.serviceDate || '' };
    } catch { return {}; }
  }

  listItem(entry) {
    return {
      syncId: entry.syncId,
      syncVersion: entry.syncVersion || 1,
      revision: entry.revision,
      status: entry.status || 'planning',
      title: entry.title || '',
      serviceDate: entry.serviceDate || '',
      changedAt: entry.changedAt || null,
      ...(entry.pending ? { savedHere: true } : {}),
      ...(entry.kept ? { kept: true } : {})
    };
  }

  async listServices(space) {
    let extra = {};
    if (this.online(space)) {
      try {
        const response = await this.forward(space, { route: 'community/service-documents' });
        if (response.ok) {
          const body = await response.json();
          await space.store.rememberList(Array.isArray(body.items) ? body.items : []);
          const { items: _items, ...rest } = body;
          extra = rest;
        } else if (response.status !== 404) {
          return response;
        }
      } catch (error) { if (!(error instanceof OfflineError)) throw error; }
    }
    const items = (await space.store.list()).filter(entry => entry.revision).map(entry => this.listItem(entry));
    return json({ schemaVersion: 1, ...extra, items, ...(space.kind === 'church' && !this.online(space) ? { offline: true } : {}) });
  }

  blankDocument({ syncId, title, serviceDate }) {
    const stamp = now();
    const project = {
      schemaVersion: 1,
      kind: 'syncshow-service-project',
      id: syncId,
      title,
      serviceDate,
      createdAt: stamp,
      updatedAt: stamp,
      revision: 1,
      preferredProfileId: 'main-sanctuary',
      channelIds: ['english', 'russian', 'media'],
      channels: {
        english: { id: 'english', label: 'English', language: 'en' },
        russian: { id: 'russian', label: 'Russian', language: 'ru' },
        media: { id: 'media', label: 'Media', language: 'und' }
      },
      rootItemIds: [],
      items: {},
      resources: {},
      assets: {},
      presetPack: { id: 'main-sanctuary', version: 1, sha256: null }
    };
    const documentSource = this.core.serializeHeritageServiceDocument(this.core.createHeritageServiceDocument(project));
    return { syncId, syncVersion: 1, revision: sha256(documentSource), documentSource, status: 'planning', changedAt: stamp };
  }

  async createService(space, body) {
    const syncId = requireSyncId(body.syncId);
    const title = String(body.title || '').trim();
    const serviceDate = String(body.serviceDate || '');
    if (!title || title.length > 200 || !/^\d{4}-\d{2}-\d{2}$/.test(serviceDate)) return failure(400, 'Enter a service title and date.', 'INVALID_SERVICE');
    if (this.online(space)) {
      try {
        const response = await this.forward(space, { method: 'POST', route: 'community/service-documents', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        if (!response.ok) return response;
        const result = await response.json();
        await space.store.writeBase(result.serviceDocument, { summary: { title, serviceDate } });
        this.onChange({ type: 'services' });
        return json(result, response.status);
      } catch (error) { if (!(error instanceof OfflineError)) throw error; }
    }
    if (await space.store.summary(syncId)) return failure(409, 'That service already exists.', 'SERVICE_EXISTS');
    const serviceDocument = this.blankDocument({ syncId, title, serviceDate });
    if (space.kind === 'church') await space.store.writeLocal(syncId, { serviceDocument, baseRevision: null, baseSyncVersion: null, created: true }, { title, serviceDate, status: 'planning' });
    else await space.store.writeBase(serviceDocument, { summary: { title, serviceDate } });
    this.onChange({ type: 'services' });
    return json({ schemaVersion: 1, serviceDocument }, 201);
  }

  async localView(space, syncId) {
    const { base, local } = await space.store.read(syncId);
    const serviceDocument = local?.serviceDocument || base?.serviceDocument;
    if (!serviceDocument) return null;
    return { schemaVersion: 1, serviceDocument, access: base?.access || { role: 'editor', planner: true, canShare: false }, ...(local ? { savedHere: true } : {}) };
  }

  async readService(space, syncId) {
    if (this.online(space)) {
      try {
        const response = await this.forward(space, { route: `community/service-documents/${encodeURIComponent(syncId)}` });
        if (response.ok) {
          const body = await response.json();
          if (body?.serviceDocument?.syncId === syncId) {
            await space.store.writeBase(body.serviceDocument, { access: body.access || null, summary: this.summaryOf(body.serviceDocument) });
            const view = await this.localView(space, syncId);
            if (view?.savedHere) { void this.pushPending(space); return json(view); }
          }
          return json(body);
        }
        if (response.status !== 404) return response;
        const view = await this.localView(space, syncId);
        if (view?.savedHere) return json(view);
        return response;
      } catch (error) { if (!(error instanceof OfflineError)) throw error; }
    }
    const view = await this.localView(space, syncId);
    return view ? json(view) : failure(404, 'This service isn’t on this computer yet. Connect to the internet once to keep a copy here.', 'SERVICE_NOT_FOUND');
  }

  /** A save as the pages send it: { baseRevision, baseSyncVersion, documentSource, status, saveKind, requestId }. */
  async saveService(space, syncId, body) {
    if (body.syncId !== undefined && body.syncId !== syncId) return failure(400, 'That save belongs to another service.', 'INVALID_SERVICE');
    if (typeof body.documentSource !== 'string') return failure(400, 'That save is incomplete.', 'INVALID_SERVICE');
    try { this.core.parseHeritageServiceDocumentSource(body.documentSource, { requireCanonical: false }); } catch (error) {
      return failure(400, 'That service could not be read.', error?.code || 'INVALID_DOCUMENT');
    }
    const { base, local } = await space.store.read(syncId);
    const visible = local?.serviceDocument || base?.serviceDocument || null;
    if (!visible) return failure(404, 'Service not found.', 'SERVICE_NOT_FOUND');
    const summary = this.summaryOf({ documentSource: body.documentSource });

    if (space.kind === 'local') {
      if (body.baseRevision !== visible.revision) return failure(412, 'This service changed meanwhile.', 'REVISION_CONFLICT');
      const serviceDocument = { ...visible, syncVersion: (visible.syncVersion || 0) + 1, revision: sha256(body.documentSource), documentSource: body.documentSource, status: body.status || visible.status || 'planning', changedAt: now() };
      await space.store.writeBase(serviceDocument, { access: base?.access || null, summary });
      this.onChange({ type: 'service', syncId, revision: serviceDocument.revision, requestId: body.requestId || null });
      return json({ schemaVersion: 1, serviceDocument });
    }

    // Nothing waiting here and the church answers: the save goes straight to the church, and a
    // clash with someone else's save comes back to the page, which combines them as on the web.
    if (!local && this.online(space)) {
      try {
        const response = await this.forward(space, {
          method: 'PUT', route: `community/service-documents/${encodeURIComponent(syncId)}`,
          headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, syncId })
        });
        if (!response.ok) return response;
        const result = await response.json();
        await space.store.writeBase(result.serviceDocument, { access: base?.access || null, summary });
        this.onChange({ type: 'service', syncId, revision: result.serviceDocument.revision, requestId: body.requestId || null });
        return json(result, response.status);
      } catch (error) { if (!(error instanceof OfflineError)) throw error; }
    }

    // Kept here: the church takes it later, combined with what others saved meanwhile.
    if (body.baseRevision !== visible.revision) return failure(412, 'This service changed meanwhile.', 'REVISION_CONFLICT');
    const serviceDocument = { ...visible, revision: sha256(body.documentSource), documentSource: body.documentSource, status: body.status || visible.status || 'planning', changedAt: now() };
    await space.store.writeLocal(syncId, {
      serviceDocument,
      baseRevision: local ? local.baseRevision : base?.serviceDocument?.revision ?? null,
      baseSyncVersion: local ? local.baseSyncVersion : base?.serviceDocument?.syncVersion ?? null,
      created: Boolean(local?.created)
    }, summary);
    this.onChange({ type: 'service', syncId, revision: serviceDocument.revision, requestId: body.requestId || null, savedHere: true });
    if (this.online(space)) {
      await this.push(space, syncId);
      const view = await this.localView(space, syncId);
      if (view) return json(view);
    }
    return json({ schemaVersion: 1, serviceDocument, savedHere: true });
  }

  // ── Sending what was kept here ───────────────────────────────────────────────────────────────

  /** Sends every service with changes kept here, one at a time. */
  async pushPending(space = null) {
    space ||= await this.currentSpace();
    if (!space || space.kind !== 'church' || !this.online(space)) return;
    if (space.pushing) return space.pushing;
    space.pushing = (async () => {
      try {
        await this.uploadPendingAssets(space);
        for (const syncId of await space.store.pending()) {
          if (!this.online(space)) break;
          await this.push(space, syncId).catch(error => this.log.warn?.('[libre.show] Could not send a service:', error?.code || error?.name, error?.message));
        }
      } finally { space.pushing = null; }
    })();
    return space.pushing;
  }

  projectOf(serviceDocument) {
    return this.core.parseHeritageServiceDocumentSource(serviceDocument.documentSource, { requireCanonical: false }).project;
  }

  sourceFor(project, basis) {
    const next = JSON.parse(JSON.stringify(project));
    next.revision = (basis?.revision ?? project.revision) + 1;
    next.updatedAt = now();
    return this.core.serializeHeritageServiceDocument(this.core.createHeritageServiceDocument(next));
  }

  async push(space, syncId) {
    const store = space.store;
    let { base, local } = await store.read(syncId);
    if (!local) return;
    await this.uploadPendingAssets(space);
    const sentRevision = local.serviceDocument.revision;
    let serverCopy = base?.serviceDocument || null;
    const service = `community/service-documents/${encodeURIComponent(syncId)}`;

    // Made on this computer while offline: the church makes it first, then takes this copy whole.
    if (local.created && !serverCopy) {
      const summary = this.summaryOf(local.serviceDocument);
      const response = await this.forward(space, {
        method: 'POST', route: 'community/service-documents', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ schemaVersion: 1, requestId: crypto.randomUUID(), syncId, title: summary.title || 'Service', serviceDate: summary.serviceDate || now().slice(0, 10) })
      });
      if (!response.ok && response.status !== 409) throw Object.assign(new Error(`The church did not take a new service (${response.status}).`), { status: response.status });
      if (response.ok) serverCopy = (await response.json()).serviceDocument;
      else {
        const latest = await this.forward(space, { route: service });
        if (!latest.ok) throw Object.assign(new Error(`The church did not send a service (${latest.status}).`), { status: latest.status });
        serverCopy = (await latest.json()).serviceDocument;
      }
      local = { ...local, mineWhole: true };
    }

    const ancestor = base?.serviceDocument ? this.projectOf(base.serviceDocument) : null;
    let mine = this.projectOf(local.serviceDocument);
    let source = local.mineWhole ? this.sourceFor(mine, this.projectOf(serverCopy)) : local.serviceDocument.documentSource;
    for (let attempt = 0; attempt < 4; attempt++) {
      const response = await this.forward(space, {
        method: 'PUT', route: service, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ schemaVersion: 1, requestId: crypto.randomUUID(), syncId, baseSyncVersion: serverCopy.syncVersion, baseRevision: serverCopy.revision,
          documentSource: source, status: local.serviceDocument.status || 'planning', saveKind: 'automatic' })
      });
      if (response.ok) {
        const result = await response.json();
        await store.settle(syncId, sentRevision, result.serviceDocument, { access: base?.access || null, summary: this.summaryOf(result.serviceDocument) });
        this.onChange({ type: 'service', syncId, revision: result.serviceDocument.revision, sent: true });
        return;
      }
      if (![409, 412].includes(response.status)) throw Object.assign(new Error(`The church did not take a service (${response.status}).`), { status: response.status });
      // Someone else saved meanwhile: combine, as the web editor does, then send again.
      const latestResponse = await this.forward(space, { route: service });
      if (!latestResponse.ok) throw Object.assign(new Error(`The church did not send a service (${latestResponse.status}).`), { status: latestResponse.status });
      const latest = await latestResponse.json();
      serverCopy = latest.serviceDocument;
      const theirs = this.projectOf(serverCopy);
      const { mergeServices } = await this.loadMerge();
      const merged = ancestor ? mergeServices(this.mergeCore(), ancestor, mine, theirs, { prefer: 'theirs' }) : null;
      if (!merged) {
        // They can't be combined: the church's copy stays, and this computer's is kept beside it.
        await this.keepConflictCopy(space, syncId, local.serviceDocument, 'could-not-combine');
        await store.settle(syncId, sentRevision, serverCopy, { access: latest.access || base?.access || null, summary: this.summaryOf(serverCopy) });
        this.onChange({ type: 'service', syncId, revision: serverCopy.revision, conflict: true });
        return;
      }
      if (merged.clashes.length) await this.keepConflictCopy(space, syncId, local.serviceDocument, 'clashed', merged.clashes);
      mine = merged.project;
      source = this.sourceFor(merged.project, theirs);
    }
  }

  mergeCore() {
    if (!this.mergeCoreValue) {
      const project = require('../../../packages/service-core/node/services/project/ServiceProject');
      this.mergeCoreValue = { normalizeServiceProject: project.normalizeServiceProject, compileServiceProject: project.compileServiceProject };
    }
    return this.mergeCoreValue;
  }

  async keepConflictCopy(space, syncId, serviceDocument, reason, clashes = []) {
    const folder = path.join(space.root, 'conflict-copies');
    await fs.mkdir(folder, { recursive: true, mode: 0o700 });
    const name = `${sha256(syncId).slice(0, 16)}-${Date.now()}.json`;
    await fs.writeFile(path.join(folder, name), `${JSON.stringify({ syncId, reason, clashes, keptAt: now(), serviceDocument })}\n`, { mode: 0o600 });
  }

  // ── Pictures and videos ──────────────────────────────────────────────────────────────────────

  async uploadAsset(space, assetId, request) {
    const mediaType = String(request.headers.get('content-type') || 'application/octet-stream').split(';')[0].trim().toLowerCase();
    const bytes = Buffer.from(await request.arrayBuffer());
    if (!bytes.length || bytes.length > MAX_UPLOAD_BYTES) return failure(413, 'That file is too large.', 'ASSET_TOO_LARGE');
    const details = this.inspectAsset ? await this.inspectAsset(bytes, mediaType).catch(() => ({})) : {};
    await space.store.writeAsset(assetId, bytes, { mediaType, size: bytes.length, ...details, uploaded: false });
    if (this.online(space)) {
      try {
        const response = await this.forward(space, {
          method: 'PUT', route: `community/service-documents/assets/${encodeURIComponent(assetId)}`,
          headers: { 'Content-Type': mediaType, Accept: 'application/json' }, body: bytes, timeoutMs: ASSET_TIMEOUT_MS
        });
        if (response.ok) {
          await space.store.markAssetUploaded(assetId);
          return response;
        }
        if (response.status < 500) return response;
      } catch (error) { if (!(error instanceof OfflineError)) throw error; }
    }
    const meta = await space.store.readAssetMeta(assetId);
    return json({ schemaVersion: 1, asset: { assetId, mediaType: meta.mediaType, size: meta.size, width: meta.width ?? null, height: meta.height ?? null, orientation: meta.orientation ?? null } }, 201);
  }

  async uploadPendingAssets(space) {
    const folder = path.join(space.store.rootPath, 'assets');
    let names = [];
    try { names = await fs.readdir(folder); } catch { return; }
    for (const name of names.filter(entry => /^[a-f0-9]{64}\.json$/.test(entry))) {
      const assetId = `sha256:${name.slice(0, 64)}`;
      const meta = await space.store.readAssetMeta(assetId);
      if (!meta || meta.uploaded !== false) continue;
      const bytes = await fs.readFile(space.store.assetPath(assetId));
      const response = await this.forward(space, {
        method: 'PUT', route: `community/service-documents/assets/${encodeURIComponent(assetId)}`,
        headers: { 'Content-Type': meta.mediaType || 'application/octet-stream', Accept: 'application/json' }, body: bytes, timeoutMs: ASSET_TIMEOUT_MS
      });
      if (response.ok) await space.store.markAssetUploaded(assetId);
    }
  }

  async assetResponse(space, assetId) {
    if (!(await space.store.hasAsset(assetId))) return null;
    const meta = await space.store.readAssetMeta(assetId);
    const bytes = await fs.readFile(space.store.assetPath(assetId));
    return new Response(bytes, { headers: { 'Content-Type': meta?.mediaType || 'application/octet-stream', 'Cache-Control': 'no-store' } });
  }

  /** A picture or video: from here if it is here, else from the church (and kept here). */
  async readAsset(space, _syncId, assetId, route, search = '') {
    const kept = await this.assetResponse(space, assetId);
    if (kept) return kept;
    if (!this.online(space)) return failure(404, 'This picture isn’t on this computer yet.', 'ASSET_NOT_FOUND');
    const response = await this.forward(space, { route, search, timeoutMs: ASSET_TIMEOUT_MS });
    if (!response.ok) return response;
    const bytes = Buffer.from(await response.arrayBuffer());
    const mediaType = String(response.headers.get('content-type') || 'application/octet-stream').split(';')[0].trim();
    try { await space.store.writeAsset(assetId, bytes, { mediaType, size: bytes.length, uploaded: true }); } catch { /* not the file it claims: pass it on, unkept */ }
    return new Response(bytes, { headers: { 'Content-Type': mediaType, 'Cache-Control': 'no-store' } });
  }

  // ── A copy ready for Sunday ──────────────────────────────────────────────────────────────────

  /**
   * Keeps a copy of what Show needs with no internet: the services from a week ago to five weeks
   * ahead with their pictures and videos, and the libraries (songs, the Bible, templates, Media,
   * sermons). Runs quietly when the church answers; stops at the first sign it doesn't.
   */
  async warm(space = null, { now: today = new Date(), songsToo = false } = {}) {
    space ||= await this.currentSpace();
    if (!space || space.kind !== 'church' || !this.online(space)) return { kept: 0 };
    if (space.warming) return space.warming;
    const read = route => this.handle(new Request(`libreshow://app/api/${route}`));
    space.warming = (async () => {
      let kept = 0;
      try {
        const list = await this.listServices(space);
        if (!list.ok || !this.online(space)) return { kept };
        const { items = [] } = await list.json();
        const from = new Date(today.getTime() - 7 * 86400000).toISOString().slice(0, 10);
        const until = new Date(today.getTime() + 35 * 86400000).toISOString().slice(0, 10);
        for (const item of items.filter(entry => entry.serviceDate >= from && entry.serviceDate <= until && entry.status !== 'archived' && entry.status !== 'cancelled')) {
          if (!this.online(space)) break;
          const { base } = await space.store.read(item.syncId);
          if (base?.serviceDocument?.revision !== item.revision) await this.readService(space, item.syncId).catch(() => null);
          const view = await this.localView(space, item.syncId);
          if (!view) continue;
          let project;
          try { project = this.projectOf(view.serviceDocument); } catch { continue; }
          for (const [assetId, asset] of Object.entries(project.assets || {})) {
            if (!this.online(space)) break;
            const keptId = asset?.sha256 ? `sha256:${asset.sha256}` : assetId;
            if (await space.store.hasAsset(keptId)) continue;
            await this.readAsset(space, item.syncId, keptId, `community/service-documents/${encodeURIComponent(item.syncId)}/assets/${encodeURIComponent(assetId)}`).catch(() => null);
          }
          kept += 1;
        }
        for (const route of ['community/service-documents/library/bible-passage', 'community/service-documents/library/media', 'community/sermon-presentations']) {
          if (!this.online(space)) break;
          await read(route).catch(() => null);
        }
        // Templates, and the pictures they hold.
        const slides = this.online(space) ? await read('community/service-documents/library/slides').catch(() => null) : null;
        if (slides?.ok) {
          const { items: templates = [] } = await slides.json().catch(() => ({}));
          for (const template of templates) {
            if (!this.online(space)) break;
            let project;
            try { project = this.core.parseHeritageServiceDocumentSource(template.documentSource, { requireCanonical: false }).project; } catch { continue; }
            for (const [assetId, asset] of Object.entries(project.assets || {})) {
              const keptId = asset?.sha256 ? `sha256:${asset.sha256}` : assetId;
              if (await space.store.hasAsset(keptId)) continue;
              await this.readAsset(space, null, keptId, `community/service-documents/library/slides/${encodeURIComponent(template.id)}/assets/${encodeURIComponent(assetId)}`).catch(() => null);
            }
          }
        }
        // Songs: the list always; each song's words now and then (there can be hundreds).
        const songs = this.online(space) ? await read('community/service-documents/library/songs').catch(() => null) : null;
        if (songs?.ok && songsToo) {
          const { items: library = [] } = await songs.json().catch(() => ({}));
          for (const song of library.slice(0, 3000)) {
            if (!this.online(space)) break;
            await read(`community/service-documents/library/songs/${encodeURIComponent(song.syncId)}`).catch(() => null);
          }
        }
        return { kept };
      } finally { space.warming = null; }
    })();
    return space.warming;
  }

  // ── Everything else ──────────────────────────────────────────────────────────────────────────

  /** Live connections (editing together, the live link) and sharing: only with the church there. */
  async passThrough(space, request, route, url) {
    if (space.kind !== 'church') return failure(404, 'Not on this computer.', 'LOCAL_ONLY');
    if (!this.online(space)) return failure(503, 'This needs the internet.', 'OFFLINE');
    const method = request.method.toUpperCase();
    const body = ['GET', 'HEAD'].includes(method) ? undefined : Buffer.from(await request.arrayBuffer());
    const response = await this.forward(space, {
      method, route, search: url.search, body,
      headers: { 'Content-Type': request.headers.get('content-type'), Accept: request.headers.get('accept') }
    });
    return new Response(response.body, { status: response.status, headers: { 'Content-Type': response.headers.get('content-type') || 'application/json', 'Cache-Control': 'no-store' } });
  }

  /** The library and the rest the pages read: the church's answer when it gives one, else the last one kept. */
  async resource(space, request, route, url) {
    const method = request.method.toUpperCase();
    const assetMatch = method === 'GET' && !url.searchParams.has('size') ? ASSET_IN_PATH.exec(route) : null;
    if (assetMatch) return this.readAsset(space, null, decodeURIComponent(assetMatch[1]), route, url.search);
    // Asked by POST but only read: a Bible passage, the member's profile. Kept like any read.
    const readLike = method === 'GET' || (method === 'POST' && ['community/service-documents/library/bible-passage', 'community/me'].includes(route));
    const bodyText = method === 'GET' ? '' : await request.text();
    if (space.kind !== 'church') return this.localResource(space, method, route, url, bodyText);
    if (!readLike) {
      if (!this.online(space)) return failure(503, 'This change needs the church server. Try again when this computer is online.', 'OFFLINE');
      const response = await this.forward(space, { method, route, search: url.search, headers: { 'Content-Type': request.headers.get('content-type') || 'application/json' }, body: bodyText });
      return new Response(await response.arrayBuffer(), { status: response.status, headers: { 'Content-Type': response.headers.get('content-type') || 'application/json' } });
    }
    const key = space.cache.key(method, `${route}${url.search}`, bodyText);
    if (this.online(space)) {
      try {
        const response = await this.forward(space, { method, route, search: url.search, headers: method === 'GET' ? {} : { 'Content-Type': 'application/json' }, body: method === 'GET' ? undefined : bodyText });
        const buffer = Buffer.from(await response.arrayBuffer());
        const contentType = response.headers.get('content-type') || 'application/json';
        if (response.ok) await space.cache.put(key, { status: response.status, contentType, body: buffer }).catch(() => {});
        return new Response(buffer, { status: response.status, headers: { 'Content-Type': contentType, 'Cache-Control': 'no-store' } });
      } catch (error) { if (!(error instanceof OfflineError)) throw error; }
    }
    const saved = await space.cache.get(key);
    if (saved) return new Response(saved.body, { status: saved.status, headers: { 'Content-Type': saved.contentType, 'Cache-Control': 'no-store' } });
    const offline = await this.answerOffline(method, route, url, bodyText);
    if (offline) return offline;
    return failure(503, 'This needs the church server once. Connect to the internet and it will be kept on this computer.', 'OFFLINE');
  }

  async answerOffline(method, route, url, bodyText) {
    if (!this.offlineAnswer) return null;
    const request = new Request(`https://libre-show.local/api/${route}${url.search}`, { method, ...(method === 'GET' ? {} : { body: bodyText, headers: { 'Content-Type': 'application/json' } }) });
    return this.offlineAnswer(request);
  }

  /** On this computer alone: the songs kept here, the Bibles on this computer, and empty lists. */
  async localResource(space, method, route, url, bodyText) {
    const songs = this.localSongs;
    const parse = () => { try { return JSON.parse(bodyText || '{}'); } catch { throw Object.assign(new Error('That request could not be read.'), { status: 400 }); } };
    if (method === 'GET' && route === 'community/service-documents/library/songs') return json({ schemaVersion: 1, items: await songs.libraryList() });
    const librarySong = /^community\/service-documents\/library\/songs\/([^/]+)(\/layout)?$/.exec(route);
    if (librarySong && method === 'GET' && !librarySong[2]) return json({ schemaVersion: 1, item: await songs.read(decodeURIComponent(librarySong[1])) });
    if (librarySong && method === 'POST' && librarySong[2]) return json({ schemaVersion: 1, saved: false });
    if (route === 'songs') {
      if (method === 'GET') { const docs = (await songs.all()).map(item => songs.record(item)); return json({ docs, totalDocs: docs.length }); }
      if (method === 'POST') return json({ doc: songs.record(await songs.create(parse())) }, 201);
    }
    const song = /^songs\/([^/]+)$/.exec(route);
    if (song && method === 'GET') return json(songs.record(await songs.read(decodeURIComponent(song[1]))));
    if (song && method === 'PATCH') return json({ doc: songs.record(await songs.update(decodeURIComponent(song[1]), parse())) });
    const offline = await this.answerOffline(method, route, url, bodyText);
    if (offline) return offline;
    if (method === 'GET' && route === 'community/service-documents/library/slides') return json({ schemaVersion: 1, items: [] });
    if (method === 'GET' && route === 'community/sermon-presentations') return json({ schemaVersion: 1, items: [], mayChoosePreacher: false, people: [] });
    if (method === 'GET' && route === 'community/service-sharing/shared-with-me') return json({ schemaVersion: 1, items: [] });
    return failure(404, 'Not on this computer.', 'LOCAL_ONLY');
  }
}

module.exports = { LocalShowApi, OfflineError };
