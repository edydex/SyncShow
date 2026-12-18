'use strict';

// Signing libre.show's window in the same way as libre.show on the web: "Continue with
// libre.church". The browser opens libre.church's /handoff page; once the person confirms there,
// libre.church sends their church and sign-in back to this app at a port of its own on this
// computer (http://127.0.0.1:<port>/handoff), in the address's #fragment. A small page there hands
// the fragment to this app and closes. The sign-in is kept encrypted, like the church connection.

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { atomicWriteFile, ensurePrivateDirectory } = require('../project/StorageSafety');

const WAIT_MS = 15 * 60 * 1000;
const MANIFEST_PATH = '/.well-known/heritage-community.json';
const STATE = /^[A-Za-z0-9_-]{22,64}$/;

const base64Url = buffer => Buffer.from(buffer).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromBase64Url = text => Buffer.from(String(text).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');

/** The page libre.church sends the person to: it passes the #fragment to this app, never anywhere else. */
function landingPage(nonce) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>libre.show</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1.25rem;color:#1d2a26;background:#f8f7f2}h1{font-size:1.5rem}</style></head>
<body><h1 id="title">Signing in…</h1><p id="note">One moment.</p>
<script nonce="${nonce}">
const hash = location.hash.slice(1);
history.replaceState(null, '', location.pathname);
fetch('/handoff/finish', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: hash })
  .then(response => response.json())
  .then(result => {
    document.getElementById('title').textContent = result.ok ? 'Signed in to libre.show' : 'Could not sign in';
    document.getElementById('note').textContent = result.ok ? 'Go back to the libre.show app. You can close this tab.' : (result.error || 'Try again from the libre.show app.');
  }, () => { document.getElementById('title').textContent = 'Could not sign in'; document.getElementById('note').textContent = 'Try again from the libre.show app.'; });
</script></body></html>`;
}

/** As libre.church checks a church: its own description, with addresses only on its own site. */
function validateManifest(value, fetchedFrom) {
  if (!value || value.kind !== 'heritage-community' || value.schemaVersion !== 1) throw new Error('That address is not a Heritage Community church.');
  if (!/^[a-z0-9][a-z0-9._-]{0,95}$/.test(String(value.id || '')) || !value.name) throw new Error('That church’s server is not set up yet.');
  const apiBaseUrl = String(value.apiBaseUrl || '').replace(/\/+$/, '');
  if (!/^https?:\/\//.test(apiBaseUrl)) throw new Error('That church’s server is not set up yet.');
  const origin = new URL(apiBaseUrl).origin;
  if (new URL(fetchedFrom).origin !== origin) throw new Error('That church’s server sent addresses for another site.');
  return { id: String(value.id), name: String(value.name).slice(0, 200), origin, apiBaseUrl };
}

class MemberSignIn {
  /**
   * @param {object} options
   * @param {string} options.rootPath where the encrypted sign-in is kept
   * @param {object} options.storage encryptStringAsync / decryptStringAsync (the app's credential key)
   * @param {(url: string) => Promise<void>} options.openExternal opens the browser
   * @param {string} [options.libreChurchUrl]
   */
  constructor({ rootPath, storage, openExternal, libreChurchUrl = 'https://libre.church', fetch: fetchImpl = globalThis.fetch, now = () => Date.now() }) {
    this.filePath = path.join(rootPath, 'member-sign-in.json');
    this.rootPath = rootPath;
    this.storage = storage;
    this.openExternal = openExternal;
    this.libreChurchUrl = libreChurchUrl.replace(/\/+$/, '');
    this.fetch = fetchImpl;
    this.now = now;
    this.pending = null;
    this.memory = undefined;
  }

  /** { church: { id, name, origin, apiBaseUrl }, session: { token, expiresAt, member } } or null. */
  async current() {
    if (this.memory !== undefined) return this.memory;
    try {
      const saved = JSON.parse(await fs.readFile(this.filePath, 'utf8'));
      this.memory = JSON.parse(await this.storage.decryptStringAsync(saved.secret));
    } catch { this.memory = null; }
    return this.memory;
  }

  expired(value) {
    return !value?.session || !(Date.parse(value.session.expiresAt) > this.now());
  }

  async keep(value) {
    const secret = await this.storage.encryptStringAsync(JSON.stringify(value));
    // Written under the folder's real path: the safe write refuses one spelled another way
    // (a link on macOS, a short or differently cased name on Windows).
    const root = await ensurePrivateDirectory(this.rootPath);
    await atomicWriteFile(path.join(root, 'member-sign-in.json'), `${JSON.stringify({ version: 1, secret })}\n`, { rootPath: root, maximumBytes: 64 * 1024 });
    this.memory = value;
  }

  /** Signs out here only (as libre.show on the web does): libre.church stays signed in. */
  async forget() {
    await fs.rm(this.filePath, { force: true });
    this.memory = null;
  }

  cancel() {
    this.pending?.finish(new Error('Signing in was cancelled.'));
  }

  /**
   * Opens libre.church in the browser and waits (up to 15 minutes) for the sign-in to come back.
   * Resolves with the kept sign-in; rejects when cancelled, refused or out of time.
   */
  async start() {
    this.cancel();
    const state = base64Url(crypto.randomBytes(24));
    const server = http.createServer();
    let settle;
    const done = new Promise((resolve, reject) => { settle = { resolve, reject }; });
    const pending = { state, server, finish: null };
    let timer;
    pending.finish = (error, value) => {
      if (this.pending === pending) this.pending = null;
      clearTimeout(timer);
      // Closed at once when it failed; a moment later when it worked (the page is still told).
      if (error) { server.close(); server.closeAllConnections?.(); } else setTimeout(() => server.close(), 200).unref?.();
      if (error) settle.reject(error); else settle.resolve(value);
    };
    this.pending = pending;
    server.on('request', (request, response) => {
      const url = new URL(request.url, 'http://127.0.0.1');
      const send = (status, type, body, headers = {}) => { response.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', ...headers }); response.end(body); };
      if (request.method === 'GET' && url.pathname === '/handoff') {
        const nonce = base64Url(crypto.randomBytes(16));
        return send(200, 'text/html; charset=utf-8', landingPage(nonce), { 'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; connect-src 'self'` });
      }
      if (request.method === 'POST' && url.pathname === '/handoff/finish') {
        let body = '';
        request.setEncoding('utf8');
        request.on('data', chunk => { body += chunk; if (body.length > 64 * 1024) request.destroy(); });
        request.on('end', async () => {
          try {
            const value = await this.receive(body, state);
            send(200, 'application/json', JSON.stringify({ ok: true }));
            pending.finish(null, value);
          } catch (error) {
            send(400, 'application/json', JSON.stringify({ ok: false, error: error.message }));
          }
        });
        return undefined;
      }
      return send(404, 'text/plain; charset=utf-8', 'Not found');
    });
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    const { port } = server.address();
    timer = setTimeout(() => pending.finish(new Error('Signing in took too long. Try again.')), WAIT_MS);
    timer.unref?.();
    const url = `${this.libreChurchUrl}/handoff?${new URLSearchParams({ to: `http://127.0.0.1:${port}/handoff`, state })}`;
    await this.openExternal(url);
    return { url, done };
  }

  /** Checks what libre.church sent (it must answer this request) and keeps it. */
  async receive(fragment, state) {
    let value;
    try { value = JSON.parse(fromBase64Url(String(fragment || '').trim())); } catch { throw new Error('libre.church did not send a sign-in. Try again.'); }
    if (!value || typeof value.state !== 'string' || !STATE.test(value.state) || value.state !== state) throw new Error('This sign-in was not asked for here. Try again from the app.');
    const session = value.session;
    if (!session || typeof session.token !== 'string' || session.token.length < 16 || session.token.length > 4096 || !(Date.parse(session.expiresAt) > this.now())) {
      throw new Error('This sign-in has run out. Try again.');
    }
    // The church is looked up again from its own server rather than trusted as sent.
    const origin = new URL(String(value.church?.origin || '')).origin;
    if (!/^https:\/\//.test(origin) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) throw new Error('That church’s address is not secure.');
    const response = await this.fetch(`${origin}${MANIFEST_PATH}`, { cache: 'no-store', redirect: 'error' });
    if (!response.ok) throw new Error('That church’s server could not be reached. Try again.');
    const church = validateManifest(await response.json().catch(() => null), `${origin}${MANIFEST_PATH}`);
    if (church.origin !== origin) throw new Error('That church’s server sent addresses for another site.');
    const member = session.member && typeof session.member === 'object' ? {
      id: session.member.id ?? null, displayName: String(session.member.displayName || '').slice(0, 200), email: String(session.member.email || '').slice(0, 320)
    } : null;
    const kept = { church, session: { token: session.token, expiresAt: session.expiresAt, member }, signedInAt: new Date(this.now()).toISOString() };
    await this.keep(kept);
    return kept;
  }
}

module.exports = { MemberSignIn, validateManifest };
