'use strict';

// The church server's answers that libre.show has read (song lists, the Bible's books, templates,
// Media), kept on this computer so the same pages open with no internet. Each answer is kept under
// a hash of what was asked; the newest answer replaces the one before.

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { atomicWriteFile } = require('../project/StorageSafety');

const MAX_BODY_BYTES = 64 * 1024 * 1024;

class ResponseCache {
  constructor({ rootPath }) {
    this.rootPath = rootPath;
  }

  key(method, pathAndQuery, body = '') {
    return crypto.createHash('sha256').update(`${method}\n${pathAndQuery}\n${body}`).digest('hex');
  }

  async get(key) {
    try {
      const meta = JSON.parse(await fs.readFile(path.join(this.rootPath, `${key}.json`), 'utf8'));
      const body = await fs.readFile(path.join(this.rootPath, `${key}.body`));
      return { ...meta, body };
    } catch (error) {
      if (error.code === 'ENOENT' || error instanceof SyntaxError) return null;
      throw error;
    }
  }

  async put(key, { status = 200, contentType = 'application/json', body }) {
    const buffer = Buffer.from(body);
    if (buffer.length > MAX_BODY_BYTES) return;
    await atomicWriteFile(path.join(this.rootPath, `${key}.body`), buffer, { rootPath: this.rootPath, maximumBytes: MAX_BODY_BYTES });
    await atomicWriteFile(path.join(this.rootPath, `${key}.json`), `${JSON.stringify({ status, contentType, savedAt: new Date().toISOString() })}\n`, { rootPath: this.rootPath, maximumBytes: 4096 });
  }
}

module.exports = { ResponseCache };
