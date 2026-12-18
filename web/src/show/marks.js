// Marks belong to words, not to pixels: a highlight, underline, circle or arrow names the words it
// covers, so every screen (phone, tablet, projector) draws it on those same words at its own size.
// Only the pen draws free lines, in the slide's own 1920×1080 units.

// The eraser makes no mark: it takes off the marks it touches.
export const TOOLS = ['highlight', 'underline', 'circle', 'pen', 'eraser']
export const COLORS = { yellow: '#ffd24a', blue: '#5fb8ff', red: '#ff6a55' }
const SVG = 'http://www.w3.org/2000/svg'
const SKIP = '.native-scene-attribution, .native-singer-next, .native-song-title-credit, .show-layer'

/**
 * Wraps every word of a rendered slide in a span, numbered in reading order. Both the controller
 * and the screen render the same scene, so word 12 is the same word everywhere. Runs once per slide.
 */
export function indexWords(surface) {
  if (surface.dataset.words) return [...surface.querySelectorAll('.show-word')]
  const walker = document.createTreeWalker(surface, NodeFilter.SHOW_TEXT, {
    acceptNode: node => node.parentElement?.closest(SKIP) || !node.nodeValue.trim() ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  })
  const nodes = []
  while (walker.nextNode()) nodes.push(walker.currentNode)
  let index = 0
  for (const node of nodes) {
    const fragment = document.createDocumentFragment()
    for (const part of node.nodeValue.split(/(\s+)/)) {
      if (!part) continue
      if (/^\s+$/.test(part)) { fragment.appendChild(document.createTextNode(part)); continue }
      const word = document.createElement('span')
      word.className = 'show-word'
      word.dataset.w = String(index++)
      word.textContent = part
      fragment.appendChild(word)
    }
    node.replaceWith(fragment)
  }
  surface.dataset.words = String(index)
  return [...surface.querySelectorAll('.show-word')]
}

/** Each word's box in slide units. */
export function wordBoxes(surface, words, canvas) {
  const frame = surface.getBoundingClientRect()
  const scale = frame.width / canvas.width || 1
  return words.map(word => {
    const rects = [...word.getClientRects()]
    if (!rects.length) return null
    const left = Math.min(...rects.map(rect => rect.left)), right = Math.max(...rects.map(rect => rect.right))
    const top = Math.min(...rects.map(rect => rect.top)), bottom = Math.max(...rects.map(rect => rect.bottom))
    return { x: (left - frame.left) / scale, y: (top - frame.top) / scale, w: (right - left) / scale, h: (bottom - top) / scale }
  })
}

/** The word under a point (slide units), or the nearest one within reach. */
export function wordAt(boxes, point, reach = 60) {
  let best = -1, bestDistance = Infinity
  boxes.forEach((box, index) => {
    if (!box) return
    const dx = Math.max(box.x - point.x, 0, point.x - (box.x + box.w))
    const dy = Math.max(box.y - point.y, 0, point.y - (box.y + box.h))
    const distance = Math.hypot(dx, dy * 1.4)
    if (distance < bestDistance) { best = index; bestDistance = distance }
  })
  return bestDistance <= reach ? best : -1
}

/** How far a point is from a pen line (in slide units). */
function fromLine(points, { x, y }) {
  let best = Infinity
  for (let index = 0; index < points.length; index++) {
    const [ax, ay] = points[index], [bx, by] = points[index + 1] || points[index]
    const length = (bx - ax) ** 2 + (by - ay) ** 2
    const along = length ? Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / length)) : 0
    best = Math.min(best, Math.hypot(x - (ax + along * (bx - ax)), y - (ay + along * (by - ay))))
  }
  return best
}

/** The marks under a point, for the eraser: a pen line near it, and every mark on the word there. */
export function marksAt(boxes, marks, point, reach = 24) {
  const word = wordAt(boxes, point, 20)
  return marks.filter(mark => {
    if (mark.tool === 'pen') return mark.points?.length > 0 && fromLine(mark.points, point) <= reach
    if (word < 0 || mark.from === undefined) return false
    if (mark.tool === 'arrow') return word === mark.from || word === mark.to
    return Math.min(mark.from, mark.to) <= word && word <= Math.max(mark.from, mark.to)
  }).map(mark => mark.id)
}

/** Words from..to split into lines, each with its own box. */
export function lineRuns(boxes, from, to) {
  const runs = []
  for (let index = Math.min(from, to); index <= Math.max(from, to); index++) {
    const box = boxes[index]
    if (!box) continue
    const last = runs.at(-1)
    if (last && Math.abs(last.y + last.h / 2 - (box.y + box.h / 2)) < box.h * 0.5) {
      const right = Math.max(last.x + last.w, box.x + box.w)
      last.x = Math.min(last.x, box.x); last.w = right - last.x
      const bottom = Math.max(last.y + last.h, box.y + box.h)
      last.y = Math.min(last.y, box.y); last.h = bottom - last.y
    } else runs.push({ ...box })
  }
  return runs
}

const element = (name, attributes) => {
  const node = document.createElementNS(SVG, name)
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value))
  return node
}

/** A layer of the slide for marks: under the words (highlights) or over them (everything else). */
export function markLayer(surface, canvas, under) {
  const layer = element('svg', { viewBox: `0 0 ${canvas.width} ${canvas.height}`, class: `show-layer show-layer--${under ? 'under' : 'over'}`, 'aria-hidden': 'true' })
  if (under) {
    // Above a background picture, below the words.
    const background = surface.querySelector(':scope > .native-scene-background')
    background ? background.after(layer) : surface.prepend(layer)
  } else surface.appendChild(layer)
  return layer
}

const smooth = points => {
  if (points.length < 2) return points.length ? `M${points[0][0]} ${points[0][1]} l0.1 0` : ''
  let path = `M${points[0][0]} ${points[0][1]}`
  for (let index = 1; index < points.length - 1; index++) {
    const [x, y] = points[index], [nx, ny] = points[index + 1]
    path += ` Q${x} ${y} ${(x + nx) / 2} ${(y + ny) / 2}`
  }
  const [lx, ly] = points.at(-1)
  return `${path} L${lx} ${ly}`
}

/** Draws one mark; `fresh` marks draw themselves in, the way a pen would. */
function drawMark(mark, boxes, under, over, words, dark, fresh) {
  const color = COLORS[mark.color] || mark.color || COLORS.yellow
  const animate = node => { if (fresh) node.classList.add('show-draw') ; return node }
  if (mark.tool === 'pen') {
    if (!mark.points?.length) return
    over.appendChild(animate(element('path', { d: smooth(mark.points), fill: 'none', stroke: color, 'stroke-width': 9, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', pathLength: 1 })))
    return
  }
  if (!boxes[mark.from] || !boxes[mark.to]) return
  if (mark.tool === 'arrow') {
    const a = boxes[mark.from], b = boxes[mark.to]
    const start = { x: a.x + a.w / 2, y: a.y + a.h * 0.92 }, end = { x: b.x + b.w / 2, y: b.y + b.h * 0.92 }
    // Words on the same line: a curve under the line. Otherwise a gentle bow between them.
    const sameLine = Math.abs(start.y - end.y) < a.h * 0.5
    const bow = sameLine ? Math.min(160, 40 + Math.abs(end.x - start.x) * 0.18) : 0
    const mid = sameLine ? { x: (start.x + end.x) / 2, y: Math.max(start.y, end.y) + bow }
      : { x: (start.x + end.x) / 2 + (end.y - start.y) * 0.25, y: (start.y + end.y) / 2 - (end.x - start.x) * 0.25 }
    if (!sameLine) { start.y = a.y + a.h / 2; end.y = b.y + b.h / 2; start.x = a.x + (b.x > a.x ? a.w : 0); end.x = b.x + (b.x > a.x ? 0 : b.w) }
    const angle = Math.atan2(end.y - mid.y, end.x - mid.x), size = 30
    const head = [[end.x, end.y], [end.x - size * Math.cos(angle - 0.45), end.y - size * Math.sin(angle - 0.45)], [end.x - size * Math.cos(angle + 0.45), end.y - size * Math.sin(angle + 0.45)]]
    const group = animate(element('g', {}))
    group.appendChild(element('path', { d: `M${start.x} ${start.y} Q${mid.x} ${mid.y} ${end.x} ${end.y}`, fill: 'none', stroke: color, 'stroke-width': 7, 'stroke-linecap': 'round', pathLength: 1 }))
    group.appendChild(element('path', { d: `M${head[1][0]} ${head[1][1]} L${head[0][0]} ${head[0][1]} L${head[2][0]} ${head[2][1]}`, fill: 'none', stroke: color, 'stroke-width': 7, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', pathLength: 1 }))
    over.appendChild(group)
    return
  }
  const runs = lineRuns(boxes, mark.from, mark.to)
  if (mark.tool === 'highlight') {
    // On a dark slide the words take the color, over a soft band; on a light one, a highlighter band.
    for (let index = Math.min(mark.from, mark.to); index <= Math.max(mark.from, mark.to); index++) if (dark && words[index]) words[index].style.color = color
    for (const run of runs) under.appendChild(animate(element('rect', { x: run.x - 8, y: run.y + run.h * 0.08, width: run.w + 16, height: run.h * 0.9, rx: 10,
      fill: color, 'fill-opacity': dark ? 0.2 : 0.45, class: 'show-band' })))
  } else if (mark.tool === 'underline') {
    for (const run of runs) over.appendChild(animate(element('path', { d: `M${run.x} ${run.y + run.h * 0.97} L${run.x + run.w} ${run.y + run.h * 0.97}`,
      stroke: color, 'stroke-width': 8, 'stroke-linecap': 'round', fill: 'none', pathLength: 1 })))
  } else if (mark.tool === 'circle') {
    for (const run of runs) over.appendChild(animate(element('ellipse', { cx: run.x + run.w / 2, cy: run.y + run.h / 2, rx: run.w / 2 + 22, ry: run.h / 2 + 12,
      stroke: color, 'stroke-width': 7, fill: 'none', pathLength: 1, transform: `rotate(-2 ${run.x + run.w / 2} ${run.y + run.h / 2})` })))
  }
}

/** Redraws every mark of a slide. Marks whose ids are new since last time draw themselves in. */
export function paintMarks(view, marks, seen = new Set()) {
  const { under, over, words, boxes, dark } = view
  under.replaceChildren(); over.replaceChildren()
  for (const word of words) word.style.color = ''
  for (const mark of marks) {
    drawMark(mark, boxes, under, over, words, dark, mark.id && !seen.has(mark.id))
    if (mark.id) seen.add(mark.id)
  }
  return seen
}

/** Whether a color is dark (so marks color the words instead of banding them). */
export function isDark(color) {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color || '#000000')
  if (!match) return true
  const [r, g, b] = match.slice(1).map(value => parseInt(value, 16) / 255)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.5
}

let counter = 0
export const markId = () => `${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`
