'use strict';
// "Continue with libre.church" for libre.show's window: the browser brings the sign-in back to a
// port of the app's own, only for the request the app made, from a real church, and it is kept
// encrypted.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { MemberSignIn, validateManifest } = require('../src/services/libre-show/MemberSignIn');

const fragment = value => Buffer.from(JSON.stringify(value)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fakeStorage = () => ({
  encryptStringAsync: async text => `sealed:${Buffer.from(text).toString('base64')}`,
  decryptStringAsync: async text => Buffer.from(String(text).replace(/^sealed:/, ''), 'base64').toString('utf8')
});
const manifest = origin => ({ kind: 'heritage-community', schemaVersion: 1, id: 'test-church', name: 'Test Church', apiBaseUrl: `${origin}/api`, auth: { method: 'email-magic-link' } });

function setup({ church = 'https://church.example', answer = manifest } = {}) {
  // Reached through a link further up, as the temporary folder is on macOS (/var → /private/var),
  // and spelled differently on Windows (short names): the sign-in must still be written safely.
  const realParent = fs.mkdtempSync(path.join(os.tmpdir(), 'libre-show-sign-in-'));
  const linkedParent = `${realParent}-link`;
  fs.symlinkSync(realParent, linkedParent, process.platform === 'win32' ? 'junction' : 'dir');
  const realRoot = path.join(realParent, 'libre-show');
  const rootPath = path.join(linkedParent, 'libre-show');
  const opened = [];
  const signIn = new MemberSignIn({
    rootPath, storage: fakeStorage(), libreChurchUrl: 'https://libre.church/',
    openExternal: async url => { opened.push(url); },
    fetch: async url => new Response(JSON.stringify(answer(new URL(url).origin)), { headers: { 'Content-Type': 'application/json' } })
  });
  return { signIn, opened, rootPath, realRoot, church };
}

const session = { token: 't'.repeat(43), expiresAt: '2099-01-01T00:00:00.000Z', member: { id: 7, displayName: 'Oles Test', email: 'o@example.com' } };

test('the browser opens libre.church’s hand-off page with a port of the app’s own; the sign-in comes back there', async t => {
  const { signIn, opened, rootPath, realRoot, church } = setup();
  const { url, done } = await signIn.start();
  t.after(() => { signIn.cancel(); done.catch(() => {}); });
  assert.equal(opened[0], url);
  const asked = new URL(url);
  assert.equal(asked.origin + asked.pathname, 'https://libre.church/handoff');
  const to = new URL(asked.searchParams.get('to'));
  assert.equal(to.hostname, '127.0.0.1');
  assert.equal(to.pathname, '/handoff');
  const state = asked.searchParams.get('state');
  // The landing page passes the #fragment on; here the same request is made directly.
  const page = await fetch(to);
  assert.match(page.headers.get('content-security-policy'), /script-src 'nonce-/);
  const wrong = await fetch(new URL('/handoff/finish', to), { method: 'POST', body: fragment({ state: 'x'.repeat(32), church: { origin: church }, session }) });
  assert.equal(wrong.status, 400, 'a sign-in the app did not ask for is refused');
  const right = await fetch(new URL('/handoff/finish', to), { method: 'POST', body: fragment({ state, church: { origin: church }, session }) });
  assert.equal(right.status, 200);
  const kept = await done;
  assert.equal(kept.church.name, 'Test Church');
  assert.equal(kept.church.apiBaseUrl, `${church}/api`);
  assert.equal(kept.session.member.displayName, 'Oles Test');
  const onDisk = fs.readFileSync(path.join(realRoot, 'member-sign-in.json'), 'utf8');
  assert.ok(!onDisk.includes(session.token), 'the sign-in is not kept in plain text');
  const again = new MemberSignIn({ rootPath, storage: fakeStorage(), openExternal: async () => {} });
  assert.equal((await again.current()).session.token, session.token, 'and it is there after a restart');
  await again.forget();
  assert.equal(await again.current(), null);
});

test('a church is checked against its own server, and only secure addresses are taken', async () => {
  const { signIn } = setup({ answer: () => ({ ...manifest('https://elsewhere.example') }) });
  const { url, done } = await signIn.start();
  done.catch(() => {});
  const asked = new URL(url);
  const to = new URL(asked.searchParams.get('to'));
  const state = asked.searchParams.get('state');
  const other = await fetch(new URL('/handoff/finish', to), { method: 'POST', body: fragment({ state, church: { origin: 'https://church.example' }, session }) });
  assert.equal(other.status, 400, 'a church whose server names another site is refused');
  const plain = await fetch(new URL('/handoff/finish', to), { method: 'POST', body: fragment({ state, church: { origin: 'http://church.example' }, session }) });
  assert.equal(plain.status, 400, 'a church without https is refused');
  const old = await fetch(new URL('/handoff/finish', to), { method: 'POST', body: fragment({ state, church: { origin: 'https://church.example' }, session: { ...session, expiresAt: '2001-01-01T00:00:00.000Z' } }) });
  assert.equal(old.status, 400, 'a sign-in that has run out is refused');
  signIn.cancel();
  await assert.rejects(done, /cancelled/);
});

test('the church description must be a Heritage Community church on one site', () => {
  assert.throws(() => validateManifest({ kind: 'other' }, 'https://church.example/.well-known/heritage-community.json'));
  assert.equal(validateManifest(manifest('https://church.example'), 'https://church.example/.well-known/heritage-community.json').origin, 'https://church.example');
  assert.throws(() => validateManifest(manifest('https://evil.example'), 'https://church.example/.well-known/heritage-community.json'));
});
