// A ZIP whose files are stored as they are, with no compression: what a .libreshow file is, and all
// pictures need (they are compressed already). Written the way libre.show's desktop app expects:
// regular files only, no folders or comments, dated 1 January 1980.

const TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

export function crc32(bytes) {
  let crc = 0xffffffff
  for (let index = 0; index < bytes.length; index++) crc = TABLE[(crc ^ bytes[index]) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

const DOS_DATE = (0 << 9) | (1 << 5) | 1 // 1980-01-01
const UTF8 = 0x0800
const REGULAR_FILE = (0o100600 << 16) >>> 0 // rw------- on Unix
const encoder = new TextEncoder()

/** `files`: [{ name, bytes }] in order. Returns the ZIP as bytes. */
export function writeStoredZip(files) {
  const parts = [], central = []
  let offset = 0
  for (const { name, bytes } of files) {
    const nameBytes = encoder.encode(name)
    const flags = /^[\x20-\x7e]*$/.test(name) ? 0 : UTF8
    const crc = crc32(bytes)
    const local = new DataView(new ArrayBuffer(30))
    local.setUint32(0, 0x04034b50, true)
    local.setUint16(4, 10, true)
    local.setUint16(6, flags, true)
    local.setUint16(8, 0, true)
    local.setUint16(10, 0, true)
    local.setUint16(12, DOS_DATE, true)
    local.setUint32(14, crc, true)
    local.setUint32(18, bytes.length, true)
    local.setUint32(22, bytes.length, true)
    local.setUint16(26, nameBytes.length, true)
    local.setUint16(28, 0, true)
    parts.push(new Uint8Array(local.buffer), nameBytes, bytes)
    const entry = new DataView(new ArrayBuffer(46))
    entry.setUint32(0, 0x02014b50, true)
    entry.setUint16(4, (3 << 8) | 20, true)
    entry.setUint16(6, 10, true)
    entry.setUint16(8, flags, true)
    entry.setUint16(10, 0, true)
    entry.setUint16(12, 0, true)
    entry.setUint16(14, DOS_DATE, true)
    entry.setUint32(16, crc, true)
    entry.setUint32(20, bytes.length, true)
    entry.setUint32(24, bytes.length, true)
    entry.setUint16(28, nameBytes.length, true)
    entry.setUint32(38, REGULAR_FILE, true)
    entry.setUint32(42, offset, true)
    central.push(new Uint8Array(entry.buffer), nameBytes)
    offset += 30 + nameBytes.length + bytes.length
    if (offset > 0xffffffff) throw new Error('This is too large for one file.')
  }
  const centralSize = central.reduce((sum, part) => sum + part.length, 0)
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true)
  end.setUint16(8, files.length, true)
  end.setUint16(10, files.length, true)
  end.setUint32(12, centralSize, true)
  end.setUint32(16, offset, true)
  const all = [...parts, ...central, new Uint8Array(end.buffer)]
  const out = new Uint8Array(all.reduce((sum, part) => sum + part.length, 0))
  let at = 0
  for (const part of all) { out.set(part, at); at += part.length }
  return out
}

const decoder = new TextDecoder('utf-8', { fatal: true })
const broken = () => new Error('This file is damaged or is not a libre.show file.')

/** The files in a stored ZIP, by name. A compressed file in it is refused. */
export function readStoredZip(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let end = -1
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 22 - 0xffff); at--) {
    if (view.getUint32(at, true) === 0x06054b50) { end = at; break }
  }
  if (end < 0) throw broken()
  const count = view.getUint16(end + 10, true)
  let cursor = view.getUint32(end + 16, true)
  const files = new Map()
  for (let index = 0; index < count; index++) {
    if (cursor + 46 > bytes.length || view.getUint32(cursor, true) !== 0x02014b50) throw broken()
    const method = view.getUint16(cursor + 10, true)
    const size = view.getUint32(cursor + 20, true)
    const nameLength = view.getUint16(cursor + 28, true), extraLength = view.getUint16(cursor + 30, true), commentLength = view.getUint16(cursor + 32, true)
    const localOffset = view.getUint32(cursor + 42, true)
    const name = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLength))
    if (method !== 0 || size !== view.getUint32(cursor + 24, true)) throw broken()
    if (localOffset + 30 > bytes.length || view.getUint32(localOffset, true) !== 0x04034b50) throw broken()
    const start = localOffset + 30 + view.getUint16(localOffset + 26, true) + view.getUint16(localOffset + 28, true)
    if (start + size > bytes.length || files.has(name)) throw broken()
    const data = bytes.subarray(start, start + size)
    if (crc32(data) !== view.getUint32(cursor + 16, true)) throw broken()
    files.set(name, data)
    cursor += 46 + nameLength + extraLength + commentLength
  }
  return files
}
