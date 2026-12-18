// The parts of a service on the Show page (a song, a reading, a sermon, a section) and the words
// that label them and their slides.

/**
 * Each item's named groups, outermost first, as ids: the same groups, in the same order, whose
 * names a compiled slide carries in its groupPath.
 */
export function groupsOf(project) {
  const parent = new Map()
  for (const item of Object.values(project.items || {})) if (item.kind === 'group') for (const child of item.childIds || []) parent.set(child, item.id)
  return itemId => {
    const ids = [], seen = new Set()
    for (let id = parent.get(itemId); id && !seen.has(id); id = parent.get(id)) {
      seen.add(id)
      if (project.items[id]?.title) ids.unshift(id)
    }
    return ids
  }
}

const oneLine = text => String(text || '').split('\n').map(line => line.trim()).filter(Boolean).join(' ')
const isSermonTitle = item => item?.kind === 'sermon' && (item.sermonTemplate === 'title' || item.presetId === 'wotbc-sermon-title')
/** The words on a sermon's title slide for one screen, or another screen's when it has none. */
const typedTitle = (project, item, screen) => [screen, ...(project.channelIds || [])].map(id => oneLine(item.titlesByChannel?.[id])).find(Boolean) || ''

/**
 * A part's name, in one screen's language. A sermon is named by the words on its title slide: its
 * group is made the moment the title slide is added, so it keeps the slide's name then, "Sermon
 * title", and never learns the words typed afterwards.
 */
export function partName(project, groupId, screen) {
  const group = project.items?.[groupId]
  if (!group) return ''
  const first = group.groupKind === 'sermon' ? project.items[group.childIds?.[0]] : null
  if (isSermonTitle(first)) {
    const typed = typedTitle(project, first, screen)
    if (typed) return typed
    if (group.title === 'Sermon title') return 'Sermon'
  }
  return group.title || ''
}

/** The first words of a slide, for slides whose title says only which song or section it is in. */
function firstLine(cue) {
  for (const channel of Object.values(cue.channels || {})) for (const block of channel.blocks || []) {
    const text = block.type === 'text' ? block.text : block.type === 'bible' ? block.verses?.map(verse => verse.text).join(' ') : ''
    const line = String(text || '').split('\n').map(part => part.trim()).find(Boolean)
    if (line) return line.length > 60 ? `${line.slice(0, 58)}…` : line
  }
  return ''
}

/**
 * A slide's label under its picture and in "Next". A sermon's title slide is labeled by its words for
 * the chosen screen; its own title is whichever language was typed last.
 */
export function slideLabel(item, deck, screen) {
  const source = deck?.project.items?.[item.cue.itemId]
  if (isSermonTitle(source) && typedTitle(deck.project, source, screen)) return typedTitle(deck.project, source, screen)
  const group = item.group[0] || ''
  const title = item.title.startsWith(`${group} — `) ? item.title.slice(group.length + 3) : item.title
  if (!title || title === group || /^slide-\d+$/.test(title)) return firstLine(item.cue) || title || item.kind
  return title
}

/** The service in parts (a song, a reading, the sermon), as the desktop Show lists them. */
export function sectionsOf(deck, screen) {
  const sections = []
  for (const slide of deck.slides) {
    // Two parts in a row can share a name (two sermons not yet titled), so a part is its group.
    const groupId = slide.groupIds?.[0]
    const key = groupId ? `group:${groupId}` : `item:${slide.cue.itemId || slide.id}`
    const last = sections.at(-1)
    if (last?.key === key) { last.slides.push(slide); continue }
    const item = deck.project.items?.[slide.cue.itemId]
    sections.push({ key, start: slide.index, slides: [slide],
      title: (groupId && partName(deck.project, groupId, screen)) || (item?.kind !== 'blank' && item?.title) || slideLabel(slide, deck, screen) })
  }
  return sections
}

/** The innermost part a slide is in, for the bar at the top ("3 of 20 · Strong in the Lord"). */
export function slidePart(deck, slide, screen) {
  const groupId = slide.groupIds?.at(-1)
  return groupId ? partName(deck.project, groupId, screen) : ''
}
