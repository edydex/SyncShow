// Typing on the slide with formatting. Words are kept as plain text plus "spans": ranges with
// bold, italic, underline, a text color or a highlight, exactly as the church workspace saves
// them. While a place is being edited it shows those spans; selecting words offers the format bar.

/** The workspace's slide colors, so both editors offer the same ones. */
export const TEXT_COLORS = [['#ffffff', 'White'], ['#111827', 'Black'], ['#808080', 'Gray'], ['#ef4444', 'Red'], ['#f97316', 'Orange'],
  ['#eab308', 'Yellow'], ['#16a34a', 'Green'], ['#0d9488', 'Teal'], ['#2563eb', 'Blue'], ['#9333ea', 'Purple']]

/** Draws words with their spans into a place on the slide. */
export function paintText(node, text, spans = []) {
  node.replaceChildren()
  let offset = 0
  for (const span of [...spans].sort((a, b) => a.start - b.start)) {
    if (span.end <= offset) continue
    if (span.start > offset) node.append(text.slice(offset, span.start))
    const part = document.createElement('span')
    part.textContent = text.slice(Math.max(offset, span.start), span.end)
    if (span.foreground) part.style.color = span.foreground
    if (span.background) part.style.backgroundColor = span.background
    if (span.weight) part.style.fontWeight = span.weight
    if (span.fontScale) part.style.fontSize = `${span.fontScale}em`
    if (span.italic !== undefined) part.style.fontStyle = span.italic ? 'italic' : 'normal'
    if (span.underline !== undefined) part.style.textDecoration = span.underline ? 'underline' : 'none'
    node.append(part)
    offset = span.end
  }
  if (offset < text.length) node.append(text.slice(offset))
}

/** The words as typed: line breaks a browser may have added as elements become new lines. */
function readText(node) {
  for (const br of node.querySelectorAll('br')) br.replaceWith('\n')
  return node.textContent
}

/** Where the selection starts and ends inside a place, counted in characters. */
function selectionIn(node) {
  const selection = window.getSelection()
  if (!selection?.rangeCount) return null
  const range = selection.getRangeAt(0)
  if (!node.contains(range.startContainer) || !node.contains(range.endContainer)) return null
  const before = range.cloneRange()
  before.selectNodeContents(node)
  before.setEnd(range.startContainer, range.startOffset)
  const start = before.toString().length
  return { start, end: start + range.toString().length, rect: range.getBoundingClientRect() }
}

function select(node, start, end) {
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  let offset = 0, found = false, part
  while ((part = walker.nextNode())) {
    const length = part.textContent.length
    if (!found && start <= offset + length) { range.setStart(part, start - offset); found = true }
    if (found && end <= offset + length) { range.setEnd(part, end - offset); break }
    offset += length
  }
  if (!found) { range.selectNodeContents(node); range.collapse(false) }
  const selection = window.getSelection()
  selection.removeAllRanges(); selection.addRange(range)
}

function insertAtCaret(node, value) {
  const selection = window.getSelection()
  if (!selection?.rangeCount) return
  const range = selection.getRangeAt(0)
  if (!node.contains(range.commonAncestorContainer)) return
  range.deleteContents()
  const text = document.createTextNode(value)
  range.insertNode(text)
  range.setStartAfter(text); range.collapse(true)
  selection.removeAllRanges(); selection.addRange(range)
}

/** Whether every part of the chosen words already has a style (bold counts from weight 600). */
function styled(spans, start, end, key, fallback) {
  const cuts = [...new Set([start, end, ...spans.flatMap(span => [span.start, span.end]).filter(at => at > start && at < end)])].sort((a, b) => a - b)
  for (let index = 0; index < cuts.length - 1; index++) {
    const value = spans.find(span => span.start <= cuts[index] && span.end >= cuts[index + 1])?.[key] ?? fallback
    if (key === 'weight' ? Number(value) < 600 : value !== true) return false
  }
  return true
}

function colorOf(spans, start, end, key) {
  const cuts = [...new Set([start, end, ...spans.flatMap(span => [span.start, span.end]).filter(at => at > start && at < end)])].sort((a, b) => a - b)
  const found = new Set(cuts.slice(0, -1).map((at, index) => spans.find(span => span.start <= at && span.end >= cuts[index + 1])?.[key] || ''))
  return found.size === 1 ? [...found][0] : null
}

/**
 * Turns a place into an editor holding `text` with its `spans`. Leaving it calls `onCommit` with
 * the new words and spans (or `onCancel` when nothing changed or Escape was pressed). `onFormat`
 * gets what the format bar shows while words are selected, and `null` when it should go away.
 * An empty place shows `placeholder` in grey; Enter in a one-line place also calls `onAdvance`.
 */
export function editInPlace(node, { core, text, spans = [], multiline = true, canFormat = false, commitOnBlur = true, placeholder = '', onCommit, onCancel = () => {}, onFormat = () => {}, onAdvance = null, onDraft = null }) {
  const before = { text, spans: spans || [] }
  let draft = before
  let chosen = null
  let done = false
  paintText(node, draft.text, draft.spans)
  if (placeholder) node.dataset.placeholder = placeholder
  node.style.whiteSpace = 'pre-wrap'
  node.contentEditable = 'plaintext-only'
  if (node.contentEditable !== 'plaintext-only') node.contentEditable = 'true'
  node.focus()
  select(node, draft.text.length, draft.text.length)

  const base = getComputedStyle(node)
  // Enter on a one-line place, or Ctrl/⌘+Enter, finishes typing.
  const submit = (advance = false) => { if (commitOnBlur) node.blur(); else finish(true); if (advance) onAdvance?.() }
  const offer = () => {
    if (!canFormat || done) return
    const found = selectionIn(node)
    if (!found || found.start === found.end) {
      if (document.activeElement?.closest?.('.show-format')) return
      chosen = null; onFormat(null); return
    }
    chosen = { start: found.start, end: found.end }
    const { start, end } = chosen
    onFormat({ rect: found.rect, apply,
      bold: styled(draft.spans, start, end, 'weight', base.fontWeight), italic: styled(draft.spans, start, end, 'italic', base.fontStyle === 'italic'),
      underline: styled(draft.spans, start, end, 'underline', base.textDecorationLine.includes('underline')),
      color: colorOf(draft.spans, start, end, 'foreground'), highlight: colorOf(draft.spans, start, end, 'background'), usual: base.color })
  }
  function apply(patch) {
    if (!chosen) return
    const { start, end } = chosen
    const current = { bold: styled(draft.spans, start, end, 'weight', base.fontWeight), italic: styled(draft.spans, start, end, 'italic', base.fontStyle === 'italic'),
      underline: styled(draft.spans, start, end, 'underline', base.textDecorationLine.includes('underline')) }
    const change = patch === 'bold' ? { weight: current.bold ? '400' : '700' } : patch === 'italic' ? { italic: !current.italic }
      : patch === 'underline' ? { underline: !current.underline } : patch
    draft = { ...draft, spans: core.applyTextStyle(draft.text, draft.spans, start, end, change) }
    onDraft?.(draft)
    paintText(node, draft.text, draft.spans)
    node.focus()
    select(node, start, end)
    offer()
  }
  const input = () => {
    const value = readText(node)
    draft = { text: value, spans: core.remapTextSpans(draft.text, value, draft.spans) }
    onDraft?.(draft)
  }
  const beforeInput = event => {
    if (event.inputType !== 'insertParagraph' && event.inputType !== 'insertLineBreak') return
    event.preventDefault()
    if (!multiline) { submit(true); return }
    insertAtCaret(node, '\n'); input()
  }
  const keys = event => {
    const key = event.key.toLowerCase()
    if (canFormat && (event.metaKey || event.ctrlKey) && ['b', 'i', 'u'].includes(key)) {
      event.preventDefault()
      const found = selectionIn(node)
      if (found && found.start !== found.end) { chosen = { start: found.start, end: found.end }; apply({ b: 'bold', i: 'italic', u: 'underline' }[key]) }
    } else if (event.key === 'Escape') { event.preventDefault(); finish(false) }
    else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey || !multiline)) { event.preventDefault(); submit(!multiline && !event.metaKey && !event.ctrlKey) }
  }
  const paste = event => { event.preventDefault(); insertAtCaret(node, event.clipboardData.getData('text/plain')); input() }
  const leave = event => {
    if (event.relatedTarget?.closest?.('.show-format')) return
    if (commitOnBlur) finish(true)
  }
  node.addEventListener('input', input)
  node.addEventListener('beforeinput', beforeInput)
  node.addEventListener('keydown', keys)
  node.addEventListener('paste', paste)
  node.addEventListener('blur', leave)
  document.addEventListener('selectionchange', offer)

  function finish(keep) {
    if (done) return
    done = true
    node.removeEventListener('input', input)
    node.removeEventListener('beforeinput', beforeInput)
    node.removeEventListener('keydown', keys)
    node.removeEventListener('paste', paste)
    node.removeEventListener('blur', leave)
    document.removeEventListener('selectionchange', offer)
    node.contentEditable = 'false'
    delete node.dataset.placeholder
    onFormat(null)
    if (document.activeElement === node) node.blur()
    const text = draft.text.replace(/\n+$/, '')
    const changed = text !== before.text || JSON.stringify(draft.spans) !== JSON.stringify(before.spans)
    if (keep && changed) onCommit(text, draft.spans.filter(span => span.start < text.length).map(span => ({ ...span, end: Math.min(span.end, text.length) })))
    else onCancel()
  }
  return { finish, read: () => draft }
}
