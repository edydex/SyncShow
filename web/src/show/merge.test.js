import { beforeAll, describe, expect, test } from 'vitest'
import { addSlide, regroupSermons, rowsFor, slideFields } from './editing.js'
import { mergeList, mergeServices } from './merge.js'

let core
beforeAll(async () => { core = (await import('../../vendor/show-core/show-core.js')).default })
const blank = () => ({ schemaVersion: 1, kind: 'syncshow-service-project', id: 'service-test', title: 'Sunday', serviceDate: '2027-01-03',
  createdAt: '2027-01-01T00:00:00.000Z', updatedAt: '2027-01-01T00:00:00.000Z', revision: 1, preferredProfileId: 'main-sanctuary',
  channelIds: ['english', 'russian', 'media'], channels: { english: { id: 'english', label: 'English', language: 'en' },
    russian: { id: 'russian', label: 'Russian', language: 'ru' }, media: { id: 'media', label: 'Media', language: 'und' } },
  rootItemIds: [], items: {}, resources: {}, assets: {}, presetPack: { id: 'main-sanctuary', version: 1, sha256: null } })
const field = (project, itemId, label) => slideFields(core, project, rowsFor(core, project, 'english').find(row => row.itemId === itemId), 'english').fields.find(found => found.label === label)
const typed = (project, itemId, text) => field(project, itemId, 'Text').apply(project, text)
const words = (project, itemId) => project.items[itemId]?.textByChannel?.english
const order = project => rowsFor(core, project, 'english').filter(row => row.cue).map(row => words(project, row.itemId) ?? row.title)
// Three quotes: One, Two, Three.
function service() {
  let project = blank(); const ids = []
  for (const text of ['One', 'Two', 'Three']) {
    const made = addSlide(core, project, 'quote', ids.at(-1) || null)
    project = typed(made.project, made.id, text); ids.push(made.id)
  }
  return { project, ids }
}
// A slide deleted, as the list's Delete does.
const without = (project, id) => {
  const next = structuredClone(project)
  delete next.items[id]
  next.rootItemIds = next.rootItemIds.filter(other => other !== id)
  for (const item of Object.values(next.items)) if (item.childIds) item.childIds = item.childIds.filter(other => other !== id)
  return core.normalizeServiceProject(next)
}

describe('two people’s changes to one service', () => {
  test('a list as both changed it: their additions and removals in my order', () => {
    expect(mergeList(['a', 'b', 'c'], ['a', 'b', 'c', 'mine'], ['a', 'theirs', 'b', 'c'])).toEqual(['a', 'theirs', 'b', 'c', 'mine'])
    expect(mergeList(['a', 'b', 'c'], ['c', 'a', 'b'], ['a', 'c'])).toEqual(['c', 'a'])
    expect(mergeList(['a', 'b'], ['a', 'b'], ['b', 'a'])).toEqual(['b', 'a'])
  })

  test('different slides changed: both changes kept, nothing to ask', () => {
    const { project: base, ids } = service()
    const mine = typed(base, ids[0], 'One, as I wrote it')
    const theirs = typed(base, ids[2], 'Three, as they wrote it')
    const merged = mergeServices(core, base, mine, theirs)
    expect(merged.clashes).toEqual([])
    expect(order(merged.project)).toEqual(['One, as I wrote it', 'Two', 'Three, as they wrote it'])
  })

  test('slides added and removed on both sides land where each side put them', () => {
    const { project: base, ids } = service()
    const added = addSlide(core, base, 'quote', ids[0])
    const mine = typed(added.project, added.id, 'Mine after One')
    const end = addSlide(core, base, 'quote', ids[2])
    const theirs = without(typed(end.project, end.id, 'Theirs at the end'), ids[1])
    const merged = mergeServices(core, base, mine, theirs)
    expect(merged.clashes).toEqual([])
    expect(order(merged.project)).toEqual(['One', 'Mine after One', 'Three', 'Theirs at the end'])
  })

  test('the same slide changed by both: asked; theirs until mine is chosen', () => {
    const { project: base, ids } = service()
    const mine = typed(base, ids[1], 'Two (mine)'), theirs = typed(base, ids[1], 'Two (theirs)')
    const merged = mergeServices(core, base, mine, theirs)
    expect(merged.clashes).toEqual([{ id: ids[1], kind: 'slide', title: 'Two (mine)', removed: null }])
    expect(words(merged.project, ids[1])).toBe('Two (theirs)')
    expect(words(mergeServices(core, base, mine, theirs, { prefer: 'mine' }).project, ids[1])).toBe('Two (mine)')
    expect(words(mergeServices(core, base, mine, theirs, { prefer: { [ids[1]]: 'mine' } }).project, ids[1])).toBe('Two (mine)')
  })

  test('the same slide, each in another language: both kept, nothing to ask', () => {
    const { project: base, ids } = service()
    const mine = typed(base, ids[1], 'Two in English')
    const theirs = structuredClone(base)
    theirs.items[ids[1]].textByChannel = { ...theirs.items[ids[1]].textByChannel, russian: 'Два по-русски' }
    theirs.items[ids[1]].updatedAt = '2027-01-02T00:00:00.000Z'
    const merged = mergeServices(core, base, mine, core.normalizeServiceProject(theirs))
    expect(merged.clashes).toEqual([])
    expect(merged.project.items[ids[1]].textByChannel.english).toBe('Two in English')
    expect(merged.project.items[ids[1]].textByChannel.russian).toBe('Два по-русски')
  })

  test('one text box moved while another retyped it: both kept; the same words typed by both clash', () => {
    const { project: first, ids } = service()
    const free = addSlide(core, first, 'other', ids[2])
    const base = free.project; ids[0] = free.id
    const box = { id: 'box-1', type: 'text', text: 'Hello', spans: [], align: 'left', color: '#ffffff', fontSize: 80, frame: { x: 0.1, y: 0.1, width: 0.5, height: 0.2, rotation: 0 } }
    const other = { ...box, id: 'box-2', text: 'Second', frame: { ...box.frame, y: 0.5 } }
    const start = structuredClone(base)
    start.items[ids[0]].objectsByChannel = { english: [box, other] }
    const was = core.normalizeServiceProject(start)
    const edit = make => { const next = structuredClone(was); make(next.items[ids[0]].objectsByChannel.english); return core.normalizeServiceProject(next) }
    const moved = edit(list => { list[0].frame.x = 0.3 })
    const retyped = edit(list => { list[0].text = 'Hello, church'; list[0].spans = [{ start: 0, end: 5, weight: '700' }] })
    const merged = mergeServices(core, was, moved, retyped)
    expect(merged.clashes).toEqual([])
    expect(merged.project.items[ids[0]].objectsByChannel.english[0]).toMatchObject({ text: 'Hello, church', frame: { x: 0.3 } })
    const also = edit(list => { list[0].text = 'Hello, all' })
    expect(mergeServices(core, was, also, retyped).clashes.map(clash => clash.id)).toEqual([ids[0]])
    const secondRetyped = edit(list => { list[1].text = 'Second, retyped' })
    const both = mergeServices(core, was, retyped, secondRetyped)
    expect(both.clashes).toEqual([])
    expect(both.project.items[ids[0]].objectsByChannel.english.map(found => found.text)).toEqual(['Hello, church', 'Second, retyped'])
  })

  test('one slide, its words changed by one and its source by the other: both kept, though both renamed it', () => {
    const { project: base, ids } = service()
    const mine = structuredClone(base), theirs = structuredClone(base)
    mine.items[ids[1]].textByChannel = { ...mine.items[ids[1]].textByChannel, english: 'Two, reworded' }
    mine.items[ids[1]].title = 'Two, reworded'
    theirs.items[ids[1]].quoteSourcesByChannel = { ...theirs.items[ids[1]].quoteSourcesByChannel, english: 'John 3' }
    theirs.items[ids[1]].title = 'Two — John 3'
    const merged = mergeServices(core, base, core.normalizeServiceProject(mine), core.normalizeServiceProject(theirs))
    expect(merged.clashes).toEqual([])
    expect(words(merged.project, ids[1])).toBe('Two, reworded')
    expect(merged.project.items[ids[1]].quoteSourcesByChannel.english).toBe('John 3')
  })

  test('theirs kept on the same words; "Use mine instead" puts mine back over it', () => {
    const { project: base, ids } = service()
    const mine = typed(base, ids[1], 'Two (mine)'), theirs = typed(base, ids[1], 'Two (theirs)')
    const kept = mergeServices(core, base, mine, theirs, { prefer: 'theirs' }).project
    const back = mergeServices(core, base, mine, theirs, { prefer: 'mine' }).project
    // Saved and read back, then a change elsewhere meanwhile.
    const now = typed(core.normalizeServiceProject(structuredClone(kept)), ids[0], 'One, later')
    const result = mergeServices(core, kept, now, back, { prefer: 'theirs' })
    expect(result).not.toBeNull()
    expect(words(result.project, ids[1])).toBe('Two (mine)')
    expect(words(result.project, ids[0])).toBe('One, later')
  })

  test('a slide one deleted and the other changed: asked; kept, it goes back where it was', () => {
    const { project: base, ids } = service()
    const mine = without(base, ids[1]), theirs = typed(base, ids[1], 'Two, changed')
    const merged = mergeServices(core, base, mine, theirs)
    expect(merged.clashes).toEqual([{ id: ids[1], kind: 'slide', title: 'Two, changed', removed: 'mine' }])
    expect(order(merged.project)).toEqual(['One', 'Two, changed', 'Three'])
    expect(order(mergeServices(core, base, mine, theirs, { prefer: 'mine' }).project)).toEqual(['One', 'Three'])
  })

  test('the preacher’s sermon updated meanwhile: it is replaced in its place, and my changes elsewhere stay', () => {
    // One, then a sermon (its title).
    let base = blank()
    const one = addSlide(core, base, 'quote', null)
    base = typed(one.project, one.id, 'One')
    const title = addSlide(core, base, 'title', one.id)
    base = regroupSermons(core, field(title.project, title.id, 'Sermon title').apply(title.project, 'Behold'))
    const sermon = Object.values(base.items).find(item => item.groupKind === 'sermon')
    expect(base.rootItemIds).toEqual([one.id, sermon.id])
    // As the church server rebuilds a section that follows the preacher: the section out, a new copy in its place.
    const theirs = structuredClone(base)
    delete theirs.items[sermon.id]; delete theirs.items[title.id]
    theirs.items['sermon-new'] = { ...structuredClone(sermon), id: 'sermon-new', childIds: ['sermon-new-title'] }
    theirs.items['sermon-new-title'] = { ...structuredClone(base.items[title.id]), id: 'sermon-new-title', titlesByChannel: { english: 'Behold, I am coming soon!', russian: 'Се, гряду скоро!', media: 'Се, гряду скоро!' } }
    theirs.rootItemIds = [one.id, 'sermon-new']
    // Meanwhile here: One reworded, and a slide added after it.
    const four = addSlide(core, base, 'quote', one.id)
    const mine = typed(typed(four.project, four.id, 'Four'), one.id, 'One, reworded')
    const merged = mergeServices(core, base, mine, core.normalizeServiceProject(theirs))
    expect(merged.clashes).toEqual([])
    const rows = rowsFor(core, merged.project, 'english').filter(row => row.cue)
    expect(rows.map(row => words(merged.project, row.itemId) || merged.project.items[row.itemId].titlesByChannel?.english))
      .toEqual(['One, reworded', 'Four', 'Behold, I am coming soon!'])
    expect(merged.project.items[title.id]).toBeUndefined()
  })

  test('the service’s name changed by both is asked about too', () => {
    const { project: base } = service()
    const merged = mergeServices(core, base, { ...base, title: 'Christmas Eve' }, { ...base, title: 'Christmas Service' })
    expect(merged.clashes.map(clash => clash.title)).toEqual(['The service’s name'])
    expect(merged.project.title).toBe('Christmas Service')
    expect(mergeServices(core, base, { ...base, title: 'Christmas Eve' }, { ...base, title: 'Christmas Service' }, { prefer: 'mine' }).project.title).toBe('Christmas Eve')
  })
})
