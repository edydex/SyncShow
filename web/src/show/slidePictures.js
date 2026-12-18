// Each slide as a picture, for exporting pictures or a PowerPoint: drawn by the projector's own
// renderer at full size (1920 × 1080) out of sight, then turned into a JPEG. The browser can't
// photograph a page, so the slide goes in an SVG picture with its styles, fonts and pictures inside
// it, and that is drawn onto a canvas.
import sceneCss from '../../vendor/show-core/native-scene.css?raw'
import { CANVAS, sceneAssets, sceneFor } from './core.js'

const FONTS = import.meta.glob('../../vendor/show-core/fonts/*.ttf', { query: '?url', import: 'default', eager: true })
const EMPTY_PICTURE = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'

export function bytesToBase64(bytes) {
  let text = ''
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000))
  return btoa(text)
}
const dataUrl = (bytes, type) => `data:${type};base64,${bytesToBase64(bytes)}`

let styles = null
/** The slide styles with their fonts inside, as an SVG picture needs them. */
function slideStyles() {
  styles ||= (async () => {
    let css = sceneCss
    for (const [path, url] of Object.entries(FONTS)) {
      const name = path.split('/').pop()
      const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer())
      css = css.replaceAll(`./fonts/${name}`, dataUrl(bytes, 'font/ttf'))
    }
    return css
  })()
  return styles
}

const PICTURE_TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' }

/**
 * Makes JPEGs of slides. `readPicture(assetId)` gives a picture's bytes. Call `picture(index, screen)`
 * for each slide, then `close()`.
 */
export async function slidePictureMaker({ core, renderer, deck, readPicture, quality = 0.92 }) {
  const css = await slideStyles()
  const stage = document.createElement('div')
  stage.setAttribute('aria-hidden', 'true')
  Object.assign(stage.style, { position: 'fixed', left: '-30000px', top: '0', width: `${CANVAS.width}px`, height: `${CANVAS.height}px`, overflow: 'hidden', pointerEvents: 'none' })
  document.body.appendChild(stage)
  const pictures = new Map()
  const pictureUrl = async id => {
    if (!pictures.has(id)) pictures.set(id, (async () => {
      const asset = deck.project.assets?.[id]
      if (!asset || asset.kind !== 'image') return EMPTY_PICTURE
      const bytes = await readPicture(id).catch(() => null)
      return bytes ? dataUrl(bytes, asset.mediaType || PICTURE_TYPES[String(asset.storedName).split('.').pop()] || 'image/png') : EMPTY_PICTURE
    })())
    return pictures.get(id)
  }
  const canvas = document.createElement('canvas')
  canvas.width = CANVAS.width
  canvas.height = CANVAS.height
  const context = canvas.getContext('2d')

  async function picture(index, screen) {
    const scene = sceneFor(core, deck, index, screen)
    const urls = {}
    await Promise.all(sceneAssets(scene).map(async id => { urls[id] = await pictureUrl(id) }))
    let built
    try { built = renderer.buildScene(scene, { resolveAssetUrl: id => urls[id] || EMPTY_PICTURE }) } catch { built = null }
    context.fillStyle = '#000'
    context.fillRect(0, 0, canvas.width, canvas.height)
    if (built) {
      stage.replaceChildren(built.element)
      await built.prepare().catch(() => {})
      await document.fonts?.ready
      try { built.relayout() } catch { /* drawn as it is */ }
      // A video can't be put in a picture: its place stays dark.
      for (const video of built.element.querySelectorAll('video')) video.remove()
      const html = new XMLSerializer().serializeToString(built.element)
      built.destroy?.()
      stage.replaceChildren()
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${CANVAS.width}" height="${CANVAS.height}"><foreignObject x="0" y="0" width="100%" height="100%">`
        + `<div xmlns="http://www.w3.org/1999/xhtml" style="position:relative;width:${CANVAS.width}px;height:${CANVAS.height}px;overflow:hidden;background:#000">`
        + `<style>${css.replaceAll('<', '\\3c ')}</style>${html}</div></foreignObject></svg>`
      // A data: address (not a blob: one): Chrome lets a canvas drawn from it be saved.
      const image = new Image()
      image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
      await image.decode()
      context.drawImage(image, 0, 0, canvas.width, canvas.height)
    }
    const blob = await new Promise((resolve, reject) => canvas.toBlob(made => made ? resolve(made) : reject(new Error('The slide could not be turned into a picture.')), 'image/jpeg', quality))
    return new Uint8Array(await blob.arrayBuffer())
  }

  return { picture, close: () => stage.remove() }
}
