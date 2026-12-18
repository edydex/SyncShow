'use strict';

// The services libre.show keeps on this computer, for one church (or for this computer alone).
//
// Each service has the last copy the church's server confirmed (`base`) and, when there are
// changes the server has not taken yet, this computer's newer copy (`local`). Pictures and videos
// are kept once each, by their SHA-256, for every service of the church. Everything is written
// atomically, so a crash or a pulled plug never leaves half a service behind.
//
//   <root>/index.json                 the list: { version, documents: { [syncId]: summary } }
//   <root>/documents/<key>/base.json  the server's copy: { serviceDocument, access, savedAt }
//   <root>/documents/<key>/local.json this computer's newer copy (see writeLocal)
//   <root>/assets/<sha256 hex>        a picture or video; <hex>.json holds its details

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { atomicWriteFile } = require('../project/StorageSafety');

const SYNC_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const ASSET_ID = /^sha256:([a-f0-9]{64})$/;
const MAX_DOCUMENT_BYTES = 24 * 1024 * 1024;
const MAX_ASSET_BYTES = 1024 * 1024 * 1024;

const sha256 = value => crypto.createHash('sha256').update(value).digest('hex');
const documentKey = syncId => sha256(`service:${syncId}`).slice(0, 40);

function requireSyncId(syncId) {
  if (typeof syncId !== 'string' || !SYNC_ID.test(syncId) || ['__proto__', 'prototype', 'constructor'].includes(syncId)) {
    const error = new Error('That service name is not valid.');
    error.status = 400;
    throw error;
  }
  return syncId;
}

function assetHex(assetId) {
  const match = ASSET_ID.exec(String(assetId || ''));
  if (!match) {
    const error = new Error('That picture or video name is not valid.');
    error.status = 400;
    throw error;
  }
  return match[1];
}

async function readJson(filePath) {
  try {
    return JSON.parse(await fs.readFile(filePath, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

class ServiceDocumentStore {
  constructor({ rootPath }) {
    if (!rootPath) throw new Error('ServiceDocumentStore needs a folder.');
    this.rootPath = rootPath;
    this.queue = Promise.resolve();
    this.index = null;
  }

  /** One change at a time, so two saves never interleave their files. */
  serialize(operation) {
    const run = this.queue.then(operation, operation);
    this.queue = run.catch(() => {});
    return run;
  }

  async write(filePath, value) {
    const text = typeof value === 'string' || Buffer.isBuffer(value) ? value : `${JSON.stringify(value)}\n`;
    await atomicWriteFile(filePath, text, { rootPath: this.rootPath, maximumBytes: Buffer.isBuffer(text) ? MAX_ASSET_BYTES : MAX_DOCUMENT_BYTES });
  }

  async loadIndex() {
    if (this.index) return this.index;
    const saved = await readJson(path.join(this.rootPath, 'index.json'));
    this.index = saved?.version === 1 && saved.documents && typeof saved.documents === 'object'
      ? { version: 1, documents: saved.documents, listedAt: saved.listedAt || null }
      : { version: 1, documents: {}, listedAt: null };
    return this.index;
  }

  async saveIndex() {
    await this.write(path.join(this.rootPath, 'index.json'), this.index);
  }

  folder(syncId) {
    return path.join(this.rootPath, 'documents', documentKey(requireSyncId(syncId)));
  }

  /** Every service kept here, newest date first: { syncId, title, serviceDate, status, pending, ... }. */
  async list() {
    const index = await this.loadIndex();
    return Object.values(index.documents)
      .filter(entry => !entry.removed)
      .sort((a, b) => String(b.serviceDate || '').localeCompare(String(a.serviceDate || '')) || String(a.title || '').localeCompare(String(b.title || '')));
  }

  async summary(syncId) {
    return (await this.loadIndex()).documents[requireSyncId(syncId)] || null;
  }

  /** The church's list as it last came: services this computer has not seen are listed too. */
  async rememberList(items, listedAt = new Date().toISOString()) {
    return this.serialize(async () => {
      const index = await this.loadIndex();
      const seen = new Set();
      for (const item of items) {
        if (!item || typeof item.syncId !== 'string' || !SYNC_ID.test(item.syncId)) continue;
        seen.add(item.syncId);
        const before = index.documents[item.syncId] || {};
        // A service with changes waiting here keeps the title and date it has here.
        const own = before.pending ? { title: before.title, serviceDate: before.serviceDate } : {};
        index.documents[item.syncId] = { ...before, ...item, ...own, syncId: item.syncId, listed: true, removed: false };
      }
      // Gone from the church's list: forgotten, unless this computer still has changes for it.
      for (const [syncId, entry] of Object.entries(index.documents)) {
        if (!seen.has(syncId) && entry.listed && !entry.pending && !entry.createdHere) entry.removed = true;
      }
      index.listedAt = listedAt;
      await this.saveIndex();
    });
  }

  async read(syncId) {
    const folder = this.folder(syncId);
    const [base, local] = await Promise.all([
      readJson(path.join(folder, 'base.json')),
      readJson(path.join(folder, 'local.json'))
    ]);
    return { base, local };
  }

  /** The server's confirmed copy of a service (after reading or saving it). */
  async writeBase(serviceDocument, { access = null, summary = {} } = {}) {
    const syncId = requireSyncId(serviceDocument?.syncId);
    return this.serialize(async () => {
      const folder = this.folder(syncId);
      await this.write(path.join(folder, 'base.json'), { serviceDocument, access, savedAt: new Date().toISOString() });
      const index = await this.loadIndex();
      const before = index.documents[syncId] || {};
      index.documents[syncId] = {
        ...before,
        syncId,
        status: serviceDocument.status || before.status || 'planning',
        syncVersion: serviceDocument.syncVersion,
        removed: false,
        kept: true
      };
      // With changes waiting here, the pages keep seeing this computer's copy and its title.
      if (!before.pending) Object.assign(index.documents[syncId], summary, { revision: serviceDocument.revision });
      await this.saveIndex();
    });
  }

  /**
   * This computer's newer copy, waiting for the church's server:
   * { serviceDocument (as the pages see it), baseRevision, baseSyncVersion, created, savedAt }.
   */
  async writeLocal(syncId, local, summary = {}) {
    requireSyncId(syncId);
    return this.serialize(async () => {
      await this.write(path.join(this.folder(syncId), 'local.json'), { ...local, savedAt: new Date().toISOString() });
      const index = await this.loadIndex();
      index.documents[syncId] = {
        ...(index.documents[syncId] || {}),
        ...summary,
        syncId,
        pending: true,
        createdHere: Boolean(local.created) || Boolean(index.documents[syncId]?.createdHere),
        revision: local.serviceDocument.revision,
        removed: false,
        kept: true
      };
      await this.saveIndex();
    });
  }

  /** The server took this computer's copy: it is the base now (unless it changed again meanwhile). */
  async settle(syncId, sentRevision, serviceDocument, { access = null, summary = {} } = {}) {
    requireSyncId(syncId);
    return this.serialize(async () => {
      const folder = this.folder(syncId);
      const local = await readJson(path.join(folder, 'local.json'));
      await this.write(path.join(folder, 'base.json'), { serviceDocument, access, savedAt: new Date().toISOString() });
      const index = await this.loadIndex();
      const entry = { ...(index.documents[syncId] || {}), syncId, syncVersion: serviceDocument.syncVersion, removed: false, kept: true };
      if (local && local.serviceDocument?.revision === sentRevision) {
        await fs.rm(path.join(folder, 'local.json'), { force: true });
        Object.assign(entry, summary, { pending: false, createdHere: false, revision: serviceDocument.revision, status: serviceDocument.status || entry.status });
      } else if (local) {
        // Saved again while this went out: that newer copy now builds on what the server took.
        await this.write(path.join(folder, 'local.json'), { ...local, baseRevision: serviceDocument.revision, baseSyncVersion: serviceDocument.syncVersion, created: false });
        entry.createdHere = false;
      } else {
        Object.assign(entry, summary, { pending: false, revision: serviceDocument.revision });
      }
      index.documents[syncId] = entry;
      await this.saveIndex();
      return { stillPending: Boolean(local && local.serviceDocument?.revision !== sentRevision) };
    });
  }

  async pending() {
    return (await this.list()).filter(entry => entry.pending).map(entry => entry.syncId);
  }

  // ── Pictures and videos ──────────────────────────────────────────────────────────────────────

  assetPath(assetId) {
    return path.join(this.rootPath, 'assets', assetHex(assetId));
  }

  async hasAsset(assetId) {
    try { return (await fs.stat(this.assetPath(assetId))).isFile(); } catch { return false; }
  }

  async readAssetMeta(assetId) {
    return readJson(`${this.assetPath(assetId)}.json`);
  }

  /** Keeps a file under its SHA-256, after checking the bytes really are that file. */
  async writeAsset(assetId, bytes, meta = {}) {
    const hex = assetHex(assetId);
    const buffer = Buffer.from(bytes);
    if (sha256(buffer) !== hex) {
      const error = new Error('That file did not arrive whole. Please try again.');
      error.status = 400;
      throw error;
    }
    const filePath = this.assetPath(assetId);
    if (!(await this.hasAsset(assetId))) await this.write(filePath, buffer);
    const before = await this.readAssetMeta(assetId);
    await this.write(`${filePath}.json`, { ...(before || {}), ...meta, assetId });
    return filePath;
  }

  async markAssetUploaded(assetId) {
    const meta = await this.readAssetMeta(assetId);
    if (meta && meta.uploaded !== true) await this.write(`${this.assetPath(assetId)}.json`, { ...meta, uploaded: true });
  }
}

module.exports = { ServiceDocumentStore, documentKey, requireSyncId, assetHex, sha256, SYNC_ID, ASSET_ID };
