// Copied from libre.church src/show/merge.js by scripts/vendor-libre-show-ui.js. Do not edit here.
// Two people's changes to one service, combined. Each started from the same saved version (`base`):
// what only one of them changed keeps that change, detail by detail; where both changed the same
// words (or the same detail of the service) differently, one side is chosen for that slide.

/** JSON with each object's keys in order, so two copies of the same thing compare equal. */
const canonical = value => JSON.stringify(value, (key, inner) => inner && typeof inner === 'object' && !Array.isArray(inner)
  ? Object.fromEntries(Object.keys(inner).sort().map(name => [name, inner[name]])) : inner)
const same = (a, b) => canonical(a) === canonical(b)
const copy = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value))
// A slide's own content, without the order of what is in it (the lists are combined on their own).
const content = item => { if (!item) return item; const { childIds, ...rest } = item; return rest }

/**
 * One list (the service's order, or what a section holds) as both changed it: their removals and
 * additions put into this side's order. Something they added in place of what they removed goes
 * where that was here; anything else they added goes after the slide it follows on their side.
 */
export function mergeList(base = [], mine = [], theirs = []) {
  if (same(mine, base)) return [...theirs]
  if (same(theirs, base) || same(mine, theirs)) return [...mine]
  const removed = new Set(base.filter(id => !theirs.includes(id)))
  const out = [...mine]
  theirs.forEach((id, index) => {
    if (base.includes(id) || out.includes(id)) return
    const previous = theirs.slice(0, index).reverse().find(other => base.includes(other))
    const next = theirs.slice(index + 1).find(other => base.includes(other))
    const replaced = base.slice(previous ? base.indexOf(previous) + 1 : 0, next ? base.indexOf(next) : base.length).find(other => removed.has(other) && out.includes(other))
    const before = theirs.slice(0, index).reverse().find(other => out.includes(other))
    out.splice(replaced ? out.indexOf(replaced) : before ? out.indexOf(before) + 1 : 0, 0, id)
  })
  return out.filter(id => !removed.has(id))
}

const plain = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
// Kept whole: a Bible text with its verses, a picture or video file. Words go with their formatting.
const whole = value => plain(value) && ('verses' in value || 'sha256' in value || 'contentSha256' in value)
const WORDS = ['text', 'spans']
const keyedList = value => Array.isArray(value) && value.every(entry => plain(entry) && typeof entry.id === 'string')
  && new Set(value.map(entry => entry.id)).size === value.length
const later = (a, b) => (String(a || '') > String(b || '') ? a : b)

/** One value as only one side changed it; changed by both differently, `clash` picks. */
function leaf(base, mine, theirs, clash) {
  if (same(mine, base)) return copy(theirs)
  if (same(theirs, base) || same(mine, theirs)) return copy(mine)
  return clash(mine, theirs)
}

/**
 * One value as both changed it, as finely as can be kept apart: each detail of a slide (each
 * screen's words, each text box, its place and size), so two people on one slide rarely clash.
 */
function mergeValue(base, mine, theirs, clash, quiet = clash, top = false) {
  if (same(mine, base)) return copy(theirs)
  if (same(theirs, base) || same(mine, theirs)) return copy(mine)
  if (plain(mine) && plain(theirs) && (base === undefined || plain(base)) && !whole(mine) && !whole(theirs) && !whole(base)) {
    const paired = [base, mine, theirs].some(value => plain(value) && 'text' in value)
    const out = {}
    for (const key of new Set([...Object.keys(base || {}), ...Object.keys(mine), ...Object.keys(theirs)])) {
      if (paired && WORDS.includes(key)) continue
      // A slide's name in the list follows its words: changed by both, it goes with whose words are kept.
      const value = key === 'updatedAt' ? later(mine[key], theirs[key]) : top && key === 'title' ? leaf(base?.[key], mine[key], theirs[key], quiet)
        : mergeValue(base?.[key], mine[key], theirs[key], clash, quiet)
      if (value !== undefined) out[key] = value
    }
    if (paired) {
      const words = value => plain(value) ? { text: value.text, spans: value.spans } : undefined
      const kept = leaf(words(base), words(mine), words(theirs), clash)
      for (const key of WORDS) if (kept?.[key] !== undefined) out[key] = kept[key]
    }
    return out
  }
  if (keyedList(mine) && keyedList(theirs) && (base === undefined || keyedList(base))) {
    const by = list => new Map((list || []).map(entry => [entry.id, entry]))
    const was = by(base), ours = by(mine), others = by(theirs)
    // One side took out what the other changed: the whole list is a clash.
    const conflicted = [...was.keys()].some(id => (!ours.has(id) && others.has(id) && !same(others.get(id), was.get(id)))
      || (!others.has(id) && ours.has(id) && !same(ours.get(id), was.get(id))))
    if (!conflicted) {
      return mergeList((base || []).map(entry => entry.id), mine.map(entry => entry.id), theirs.map(entry => entry.id))
        .map(id => mergeValue(was.get(id), ours.get(id), others.get(id), clash, quiet)).filter(entry => entry !== undefined)
    }
  }
  return clash(mine, theirs)
}

/** Each key of a table (slides, resources) as each side changed it; what both changed differently, decided by `prefer`. */
function mergeTable(base = {}, mine = {}, theirs = {}, view, prefer, clashes, describe) {
  const out = {}
  for (const id of new Set([...Object.keys(base), ...Object.keys(mine), ...Object.keys(theirs)])) {
    const choice = prefer?.[id] || (typeof prefer === 'string' ? prefer : null)
    let clashed = false
    const side = (ours, others) => copy(choice === 'mine' ? ours : others)
    const kept = mergeValue(view(base[id]), view(mine[id]), view(theirs[id]), (ours, others) => { clashed = true; return side(ours, others) }, side, true)
    if (clashed) clashes.push(describe(id, mine[id], theirs[id]))
    if (kept !== undefined) out[id] = kept
  }
  return out
}

/** The same service, whatever order its keys are in, and whenever it was last saved. */
export const sameService = (a, b) => {
  const content = ({ updatedAt, revision, ...rest } = {}) => rest // eslint-disable-line no-unused-vars
  return same(content(a), content(b))
}

/** Where an item is listed: the service's order (null) or a section's id. */
function parentIn(project, id) {
  if (project?.rootItemIds?.includes(id)) return { parentId: null, list: project.rootItemIds }
  const group = Object.values(project?.items || {}).find(item => item?.childIds?.includes(id))
  return group ? { parentId: group.id, list: group.childIds } : null
}

/**
 * The service as both changed it, from the version both started from. Answers `{ project, clashes }`:
 * the combined service, and what both changed differently (`{ id, title, kind }`), which takes
 * `prefer`'s side for it ('mine' or 'theirs', for all or by id; theirs until chosen). Answers null
 * when the two can't be put together slide by slide; then one whole version has to be chosen.
 */
export function mergeServices(core, base, mine, theirs, { prefer = null } = {}) {
  const clashes = []
  const slideTitle = (id, ours, others) => ({ id, kind: 'slide', title: (ours || others)?.title || ((ours || others)?.kind === 'group' ? 'A section' : 'A slide'),
    removed: !ours ? 'mine' : !others ? 'theirs' : null })
  const items = mergeTable(base.items, mine.items, theirs.items, content, prefer, clashes, slideTitle)
  const resources = mergeTable(base.resources, mine.resources, theirs.resources, value => value, prefer, clashes, id => ({ id, kind: 'resource', title: 'A song or Bible text' }))
  // Each section's contents, and the service's order.
  for (const [id, item] of Object.entries(items)) {
    if (item.kind !== 'group') continue
    item.childIds = mergeList(base.items?.[id]?.childIds, mine.items?.[id]?.childIds ?? (base.items?.[id] ? [] : theirs.items?.[id]?.childIds),
      theirs.items?.[id]?.childIds ?? (base.items?.[id] ? [] : mine.items?.[id]?.childIds))
  }
  const project = { ...copy(theirs), items, resources, assets: { ...copy(theirs.assets), ...copy(mine.assets) } }
  project.rootItemIds = mergeList(base.rootItemIds, mine.rootItemIds, theirs.rootItemIds)
  // The service's own details (its title, date, screens and look), each as only one side changed it.
  for (const key of new Set([...Object.keys(base), ...Object.keys(mine), ...Object.keys(theirs)])) {
    if (['items', 'resources', 'assets', 'rootItemIds', 'revision', 'updatedAt'].includes(key)) continue
    const was = base[key], ours = mine[key], others = theirs[key]
    if (same(ours, was) || same(ours, others)) continue
    if (same(others, was)) { project[key] = copy(ours); continue }
    clashes.push({ id: `service:${key}`, kind: 'service', title: key === 'title' ? 'The service’s name' : key === 'serviceDate' ? 'The service’s date' : 'The service’s settings' })
    const choice = prefer?.[`service:${key}`] || (typeof prefer === 'string' ? prefer : null)
    if (choice === 'mine') project[key] = copy(ours)
  }
  // Every slide listed once, in a list that exists; a slide one side kept in a section the other
  // removed goes where that section was.
  const listed = new Map()
  const lists = [[null, project.rootItemIds], ...Object.values(items).filter(item => item.kind === 'group').map(item => [item.id, item.childIds])]
  for (const [parentId, list] of lists) {
    for (let index = list.length - 1; index >= 0; index--) {
      const id = list[index]
      if (!items[id] || listed.has(id)) { list.splice(index, 1); continue }
      listed.set(id, parentId)
    }
  }
  for (const id of Object.keys(items)) {
    if (listed.has(id)) continue
    let from = parentIn(mine, id) || parentIn(theirs, id) || parentIn(base, id)
    let after = from ? from.list[from.list.indexOf(id) - 1] : undefined
    // Up from a section that is gone, to the list it was in.
    for (let guard = 0; from && from.parentId && !items[from.parentId] && guard < 20; guard++) {
      const outer = parentIn(mine, from.parentId) || parentIn(theirs, from.parentId) || parentIn(base, from.parentId)
      after = outer ? outer.list[outer.list.indexOf(from.parentId) - 1] : undefined
      from = outer
    }
    if (!from) return null
    const list = from.parentId ? items[from.parentId].childIds : project.rootItemIds
    const at = after !== undefined ? list.indexOf(after) : -1
    list.splice(at + 1, 0, id)
    listed.set(id, from.parentId)
  }
  try {
    const combined = core.normalizeServiceProject(project)
    core.compileServiceProject(combined, { allowEmpty: true })
    return { project: combined, clashes }
  } catch { return null }
}
