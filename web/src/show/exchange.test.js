import { beforeAll, describe, expect, test } from 'vitest'
import { readStoredZip, writeStoredZip } from '../lib/storedZip.js'
import { addPictureSlide, addSlide } from './editing.js'
import { fileNameFor, libreshowFile, pictureFormat, readLibreshowFile, sha256Hex } from './exchange.js'

let core
const blank = () => ({ schemaVersion: 1, kind: 'syncshow-service-project', id: 'service-test', title: 'Воскресное служение', serviceDate: '2027-01-03',
  createdAt: '2027-01-01T00:00:00.000Z', updatedAt: '2027-01-01T00:00:00.000Z', revision: 1, preferredProfileId: 'main-sanctuary',
  channelIds: ['english', 'russian', 'media'], channels: { english: { id: 'english', label: 'English', language: 'en' },
    russian: { id: 'russian', label: 'Russian', language: 'ru' }, media: { id: 'media', label: 'Media', language: 'und' } },
  rootItemIds: [], items: {}, resources: {}, assets: {}, presetPack: { id: 'main-sanctuary', version: 1, sha256: null } })

beforeAll(async () => { core = (await import('../../vendor/show-core/show-core.js')).default })

// A real 1 × 1 PNG.
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), c => c.charCodeAt(0))

async function withPicture() {
  const sha256 = await sha256Hex(PNG)
  const asset = { id: `sha256:${sha256}`, kind: 'image', mediaType: 'image/png', fileName: 'dot.png', storedName: `${sha256}.png`, size: PNG.length, sha256,
    createdAt: '2027-01-01T00:00:00.000Z', width: 1, height: 1, orientation: 1, altText: 'Dot', attribution: '' }
  let project = core.normalizeServiceProject(blank())
  project = addSlide(core, project, 'title', null).project
  project = addPictureSlide(core, project, asset, null).project
  return { project: core.normalizeServiceProject(project), asset }
}

describe('stored ZIP files', () => {
  test('what is written reads back, names in any language included', () => {
    const files = [{ name: 'manifest.json', bytes: new TextEncoder().encode('{}') }, { name: 'English/001.jpg', bytes: PNG }, { name: 'Русский/001.jpg', bytes: PNG }]
    const read = readStoredZip(writeStoredZip(files))
    expect([...read.keys()]).toEqual(files.map(file => file.name))
    expect([...read.get('Русский/001.jpg')]).toEqual([...PNG])
  })

  test('a damaged file is refused', () => {
    const bytes = writeStoredZip([{ name: 'a.txt', bytes: new TextEncoder().encode('hello') }])
    bytes[36] ^= 1 // inside "hello"
    expect(() => readStoredZip(bytes)).toThrow(/damaged/)
  })
})

describe('.libreshow files', () => {
  test('a service and its picture go out and come back the same', async () => {
    const { project, asset } = await withPicture()
    const file = await libreshowFile(core, project, async id => id === asset.id ? PNG : null)
    expect(file.name).toBe('2027-01-03-service.libreshow')
    const back = await readLibreshowFile(core, new File([file.blob], file.name))
    expect(core.serializeServiceProject(back.project)).toBe(core.serializeServiceProject(project))
    expect(back.pictures).toHaveLength(1)
    expect([...back.pictures[0].bytes]).toEqual([...PNG])
  })

  test('the file lists exactly what the desktop app expects', async () => {
    const { project, asset } = await withPicture()
    const file = await libreshowFile(core, project, async () => PNG, '9.9')
    const files = readStoredZip(new Uint8Array(await file.blob.arrayBuffer()))
    expect([...files.keys()]).toEqual(['manifest.json', 'project.json', `assets/${asset.storedName}`])
    const manifest = JSON.parse(new TextDecoder().decode(files.get('manifest.json')))
    expect(manifest).toMatchObject({ kind: 'syncshow-service-project-bundle', schemaVersion: 1, createdBy: { application: 'libre.show', version: '9.9' },
      project: { path: 'project.json', id: 'service-test' }, assets: [{ id: asset.id, path: `assets/${asset.storedName}`, kind: 'image' }] })
    expect(manifest.project.revisionId).toBe(manifest.project.sha256)
  })

  test('a picture that does not match is refused, on the way out and in', async () => {
    const { project } = await withPicture()
    await expect(libreshowFile(core, project, async () => new Uint8Array([1, 2, 3]))).rejects.toThrow(/could not be read/)
    const file = await libreshowFile(core, project, async () => PNG)
    const bytes = new Uint8Array(await file.blob.arrayBuffer())
    const files = readStoredZip(bytes)
    const changed = writeStoredZip([...files].map(([name, data]) => ({ name, bytes: name.startsWith('assets/') ? Uint8Array.from(data, (value, index) => index === 30 ? value ^ 1 : value) : data })))
    await expect(readLibreshowFile(core, new File([changed], 'x.libreshow'))).rejects.toThrow(/damaged/)
    await expect(readLibreshowFile(core, new File([new Uint8Array(40)], 'x.libreshow'))).rejects.toThrow()
  })

  test('picture kinds and file names', () => {
    expect(pictureFormat(PNG)).toBe('png')
    expect(pictureFormat(new Uint8Array([0xff, 0xd8, 0xff, 0]))).toBe('jpeg')
    expect(pictureFormat(new Uint8Array([1, 2, 3]))).toBe(null)
    expect(fileNameFor({ title: 'Sunday Morning Service', serviceDate: '2026-12-20' })).toBe('2026-12-20-sunday-morning-service.libreshow')
  })
})
