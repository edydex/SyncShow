'use strict';

// libre.show's window is the same app as libre.show on the web, built into this app
// (assets/libre-show-ui) and served from libreshow://app/. Its requests to the church's server go to
// libreshow://app/api/…, which LocalShowApi answers on this computer.

const fs = require('node:fs/promises');
const path = require('node:path');

const LIBRE_SHOW_SCHEME = 'libreshow';
const LIBRE_SHOW_HOST = 'app';
const LIBRE_SHOW_ORIGIN = `${LIBRE_SHOW_SCHEME}://${LIBRE_SHOW_HOST}`;
const LIBRE_SHOW_PRIVILEGES = Object.freeze({ standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true });

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json'
};

// The window runs only this app's own code. Pictures and videos come from the app (and from the
// files it was given, as blob: addresses); words on slides use the app's own fonts.
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "font-src 'self' data:",
  "connect-src 'self' blob: data:",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'"
].join('; ');

function isLibreShowUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === `${LIBRE_SHOW_SCHEME}:` && url.host === LIBRE_SHOW_HOST;
  } catch {
    return false;
  }
}

function notFound() {
  return new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}

async function fileResponse(rootPath, relative) {
  const filePath = path.resolve(rootPath, relative);
  const inside = path.relative(rootPath, filePath);
  if (!inside || inside.startsWith('..') || path.isAbsolute(inside)) return null;
  let stats;
  try { stats = await fs.lstat(filePath); } catch { return null; }
  if (!stats.isFile()) return null;
  const extension = path.extname(filePath).toLowerCase();
  const headers = { 'Content-Type': TYPES[extension] || 'application/octet-stream', 'X-Content-Type-Options': 'nosniff' };
  if (extension === '.html') Object.assign(headers, { 'Content-Security-Policy': CONTENT_SECURITY_POLICY, 'Cache-Control': 'no-store' });
  else if (relative.startsWith('assets/')) headers['Cache-Control'] = 'public, max-age=31536000, immutable';
  return new Response(await fs.readFile(filePath), { headers });
}

/** The protocol handler: the app's files, its pages (any other address opens index.html) and its API. */
function createLibreShowHandler({ rootPath, api }) {
  return async request => {
    let url;
    try { url = new URL(request.url); } catch { return notFound(); }
    if (url.host !== LIBRE_SHOW_HOST) return notFound();
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return api(request);
    if (!['GET', 'HEAD'].includes(request.method)) return notFound();
    let relative;
    try { relative = decodeURIComponent(url.pathname).replace(/^\/+/, ''); } catch { return notFound(); }
    if (relative.includes('\0')) return notFound();
    const file = relative ? await fileResponse(rootPath, relative) : null;
    if (file) return file;
    if (relative.startsWith('assets/') || /\.[a-z0-9]{1,12}$/i.test(relative)) return notFound();
    return (await fileResponse(rootPath, 'index.html')) || notFound();
  };
}

module.exports = {
  LIBRE_SHOW_SCHEME,
  LIBRE_SHOW_HOST,
  LIBRE_SHOW_ORIGIN,
  LIBRE_SHOW_PRIVILEGES,
  CONTENT_SECURITY_POLICY,
  createLibreShowHandler,
  isLibreShowUrl
};
