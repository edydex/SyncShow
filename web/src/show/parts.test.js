import { beforeAll, describe, expect, test } from 'vitest'
import { addSection, addSlide, regroupSermons, rowsFor, slideFields } from './editing.js'
import { groupsOf, partName, sectionsOf, slideLabel, slidePart } from './parts.js'

let core
const blank = () => ({ schemaVersion: 1, kind: 'syncshow-service-project', id: 'service-test', title: 'Sunday', serviceDate: '2027-01-03',
  createdAt: '2027-01-01T00:00:00.000Z', updatedAt: '2027-01-01T00:00:00.000Z', revision: 1, preferredProfileId: 'main-sanctuary',
  channelIds: ['english', 'russian', 'media'], channels: { english: { id: 'english', label: 'English', language: 'en' },
    russian: { id: 'russian', label: 'Russian', language: 'ru' }, media: { id: 'media', label: 'Media', language: 'und' } },
  rootItemIds: [], items: {}, resources: {}, assets: {}, presetPack: { id: 'main-sanctuary', version: 1, sha256: null } })

beforeAll(async () => { core = (await import('../../vendor/show-core/show-core.js')).default })

// As Edit does it: sermons are regrouped after every change, so a title slide's sermon is made at once.
const added = (project, kind, after) => { const made = addSlide(core, project, kind, after); return { id: made.id, project: regroupSermons(core, made.project) } }
const typed = (project, id, screen, words) => {
  const row = rowsFor(core, project, screen).find(item => item.itemId === id)
  return regroupSermons(core, slideFields(core, project, row, screen).fields[0].apply(project, words))
}
// The Show page's deck, as deckFromDocument makes it.
const deckOf = project => {
  const compiled = core.compileServiceProject(project, { allowEmpty: true }), groups = groupsOf(project)
  return { project, slides: compiled.cueIds.map((id, index) => { const cue = compiled.cues[id]
    return { id, index, cue, kind: cue.kind, title: cue.title || '', group: (cue.groupPath || []).filter(Boolean), groupIds: groups(cue.itemId) } }) }
}

describe('the Show page names a service’s parts', () => {
  test('a sermon is named by the words typed on its title slide, in the chosen screen’s language', () => {
    let { id, project } = added(blank(), 'title', null)
    project = typed(project, id, 'english', 'Strong in the Lord')
    project = typed(project, id, 'russian', 'Укрепляйтесь Господом')
    const point = added(project, 'point', id); project = point.project
    const deck = deckOf(project)
    // The sermon's group was made before anything was typed, so its own name is still the slide's first name.
    expect(deck.slides.map(slide => slide.group)).toEqual([['Sermon title'], ['Sermon title']])
    expect(deck.slides.map(slide => slide.groupIds.length)).toEqual([1, 1])
    expect(sectionsOf(deck, 'english').map(section => [section.title, section.slides.length])).toEqual([['Strong in the Lord', 2]])
    expect(sectionsOf(deck, 'russian').map(section => section.title)).toEqual(['Укрепляйтесь Господом'])
    // The stage-facing screen shows the Russian words; one with none of its own falls back to the first screen's.
    expect(project.items[id].titlesByChannel.media).toBe('Укрепляйтесь Господом')
    expect(sectionsOf(deck, 'media').map(section => section.title)).toEqual(['Укрепляйтесь Господом'])
    const unstaged = structuredClone(project); delete unstaged.items[id].titlesByChannel.media
    expect(partName(unstaged, deck.slides[0].groupIds[0], 'media')).toBe('Strong in the Lord')
    expect(slidePart(deck, deck.slides[1], 'russian')).toBe('Укрепляйтесь Господом')
    // The title slide's own label follows the screen too, not whichever language was typed last.
    expect(deck.slides[0].title).toBe('Укрепляйтесь Господом')
    expect(slideLabel(deck.slides[0], deck, 'english')).toBe('Strong in the Lord')
    expect(slideLabel(deck.slides[0], deck, 'russian')).toBe('Укрепляйтесь Господом')
  })

  test('two sermons in a row stay two parts, and one with no title yet is just “Sermon”', () => {
    let { id, project } = added(blank(), 'title', null)
    project = typed(project, id, 'english', 'Strong in the Lord')
    const second = added(project, 'title', id); project = second.project
    const deck = deckOf(project)
    expect(deck.slides.map(slide => slide.group)).toEqual([['Sermon title'], ['Sermon title']])
    expect(sectionsOf(deck, 'english').map(section => [section.title, section.slides.length])).toEqual([['Strong in the Lord', 1], ['Sermon', 1]])
    // Typed only in English: the Russian screen still gets a name rather than a placeholder.
    expect(sectionsOf(deck, 'russian').map(section => section.title)).toEqual(['Strong in the Lord', 'Sermon'])
    // An empty title slide is still a sermon title slide.
    expect(slideLabel(deck.slides[1], deck, 'english')).toBe('Sermon title')
  })

  test('a title slide’s line breaks become spaces; other parts keep their own names', () => {
    let { id, project } = added(blank(), 'title', null)
    project = typed(project, id, 'english', 'Strong\nin the Lord')
    const sermonId = Object.values(project.items).find(item => item.groupKind === 'sermon').id
    expect(partName(project, sermonId, 'english')).toBe('Strong in the Lord')
    // A prepared sermon's group already has the sermon's name; with no words on its title slide, that name stays.
    project = structuredClone(project)
    project.items[sermonId] = { ...project.items[sermonId], title: 'Ephesians 6' }
    project.items[id] = { ...project.items[id], titlesByChannel: {} }
    expect(partName(project, sermonId, 'english')).toBe('Ephesians 6')
    const section = addSection(core, blank(), 'Announcements', null)
    expect(partName(section.project, section.id, 'english')).toBe('Announcements')
    expect(partName(project, 'missing', 'english')).toBe('')
  })
})
