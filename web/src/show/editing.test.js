import { beforeAll, describe, expect, test } from 'vitest'
import { addPictureSlide, addSlide, canvasObjects, deckFor, documentSourceFor, duplicateSlides, GUIDES, guidedProject, headingChoice, menuSlides, moveSlidesTo, newCanvasObject, passageEdited, passageTranslation, prepareLoaded, readingLook, restorePassage, rowsFor, setTranslationCue, slideFields, slidePlaces, textLayout, titlePicture, translationCue,
  withAlignment, withBlankScreens, withCanvas, withCanvasEverywhere, withHeadingChoice, withPictureSlide, withTextSize, withTitleLook, withTitlePicture, withTitleText,
  dropDestination, listParts, regroupSermons, withoutEmptiedGroups, addSection, withSectionName, withoutSection, moveToPlace, sectionPlace, passageChoices, passageName,
  addVideoSlide, withVideo, insertTemplate, templateItems, templateVerses, templateDraft, slideSettings, withSlideSettings, notesForOperator, VIDEO_NOTE,
  addMediaSlide, mediaFor, withMediaPair, picturesAlike, screensFollowing, withPictureOn } from './editing.js'

let core
const blank = () => ({ schemaVersion: 1, kind: 'syncshow-service-project', id: 'service-test', title: 'Sunday', serviceDate: '2027-01-03',
  createdAt: '2027-01-01T00:00:00.000Z', updatedAt: '2027-01-01T00:00:00.000Z', revision: 1, preferredProfileId: 'main-sanctuary',
  channelIds: ['english', 'russian', 'media'], channels: { english: { id: 'english', label: 'English', language: 'en' },
    russian: { id: 'russian', label: 'Russian', language: 'ru' }, media: { id: 'media', label: 'Media', language: 'und' } },
  rootItemIds: [], items: {}, resources: {}, assets: {}, presetPack: { id: 'main-sanctuary', version: 1, sha256: null } })

beforeAll(async () => { core = (await import('../../vendor/show-core/show-core.js')).default })

describe('the Show editor builds services with the planner’s own steps', () => {
  test('an empty service opens', () => {
    const project = prepareLoaded(core, blank())
    expect(rowsFor(core, project, 'english')).toEqual([])
    expect(deckFor(core, project, 'service-test').slides).toEqual([])
  })

  test('a sermon title shows its words and subtitle, in each language, over a darkened picture', () => {
    let { id, project } = addSlide(core, blank(), 'title', null)
    expect(project.items[id].sermonPresentation).toEqual({ showText: true, darkenBackground: true })
    const row = () => rowsFor(core, project, 'english').find(item => item.itemId === id)
    const fields = () => slideFields(core, project, row(), 'english').fields
    expect(fields().map(field => [field.label, field.value, field.placeholder])).toEqual([['Sermon title', '', GUIDES.title], ['Subtitle', '', GUIDES.subtitle]])
    project = fields()[0].apply(project, 'Strong in the Lord')
    project = fields()[1].apply(project, 'Ephesians 6')
    project = slideFields(core, project, row(), 'russian').fields[0].apply(project, 'Укрепляйтесь Господом')
    expect(project.items[id].titlesByChannel).toMatchObject({ english: 'Strong in the Lord', russian: 'Укрепляйтесь Господом' })
    expect(project.items[id].textByChannel.english).toBe('Ephesians 6')
    // Shown only as its picture, the title is still typed (the points after it use it), but not drawn.
    project = withTitleText(project, id, false)
    expect(project.items[id].sermonPresentation).toEqual({ showText: false, darkenBackground: true })
    expect(fields()).toMatchObject([{ label: 'Sermon title', value: 'Strong in the Lord', hidden: true }])
    expect(withTitleLook(project, id, { darkenBackground: false }).items[id].sermonPresentation).toEqual({ showText: false, darkenBackground: false })
  })

  test('a main point is typed row by row, with rows for the next point and sub-point', () => {
    let { id, project } = addSlide(core, blank(), 'point', null)
    const row = () => rowsFor(core, project, 'english').find(item => item.itemId === id)
    const rows = () => slideFields(core, project, row(), 'english').fields.filter(field => field.part === 'row')
    expect(rows().map(field => [field.label, field.value, field.placeholder])).toEqual([['Point I.', '', GUIDES.point]])
    project = rows()[0].apply(project, 'Trials are certain')
    expect(project.items[id].textByChannel.english).toBe('I. Trials are certain')
    expect(project.items[id].pendingPointChannels).not.toContain('english')
    expect(rows().map(field => [field.label, field.value])).toEqual([['Point I.', 'Trials are certain'], ['Sub-point A.', ''], ['Point II.', '']])
    project = rows()[1].apply(project, 'They test our faith')
    expect(project.items[id].textByChannel.english).toBe('I. Trials are certain\n\u00a0\u00a0\u00a0\u00a0A. They test our faith')
    // Emptying a row takes it out of the outline.
    project = rows()[1].apply(project, '')
    expect(project.items[id].textByChannel.english).toBe('I. Trials are certain')
  })

  test('the next main point carries the outline so far, and an earlier point gets "+ A."', () => {
    let first = addSlide(core, blank(), 'point', null)
    let project = slideFields(core, first.project, rowsFor(core, first.project, 'english')[0], 'english').fields.find(field => field.part === 'row').apply(first.project, 'Remember')
    const second = addSlide(core, project, 'point', first.id)
    project = second.project
    const row = () => rowsFor(core, project, 'english').find(item => item.itemId === second.id)
    const rows = expanded => slideFields(core, project, row(), 'english', { expanded }).fields.filter(field => field.part === 'row')
    expect(rows().map(field => [field.label, field.value])).toEqual([['Point I.', 'Remember'], ['Sub-point A.', ''], ['Point II.', '']])
    project = rows()[2].apply(project, 'Gird yourselves')
    expect(project.items[second.id].textByChannel.english).toBe('I. Remember\nII. Gird yourselves')
    // The first point's unused sub-point row becomes a "+ A." beside it, and opens when asked.
    const [point] = rows()
    expect(point.addSubpoint).toMatchObject({ marker: 'A.' })
    expect(rows(point.addSubpoint.id).map(field => field.label)).toEqual(['Point I.', 'Sub-point A.', 'Point II.', 'Sub-point A.', 'Point III.'])
    // The first slide still has only its own point.
    expect(project.items[first.id].textByChannel.english).toBe('I. Remember')
  })

  test('the editor draws empty parts with their grey words, never the saved service', () => {
    const { id, project } = addSlide(core, blank(), 'quote', null)
    const row = rowsFor(core, project, 'english').find(item => item.itemId === id)
    const { fields } = slideFields(core, project, row, 'english')
    const drawn = deckFor(core, guidedProject(project, row, 'english', fields), 'service-test').slides[0].cue.channels.english.blocks
    // A quote's source is drawn only once asked for ("+ Source" under the slide): most quotes have none.
    expect(drawn.filter(block => block.type === 'text').map(block => block.text)).toEqual([GUIDES.heading, GUIDES.text])
    const saved = deckFor(core, project, 'service-test').slides[0].cue.channels.english.blocks
    expect(saved.filter(block => block.type === 'text')).toEqual([])
    expect(guidedProject(project, row, 'english', fields).items[id]).not.toBe(project.items[id])
    expect(project.items[id].titlesByChannel?.english).toBeUndefined()
  })

  test('a quote and a blank go after the selected slide, and the result saves canonically', () => {
    let first = addSlide(core, blank(), 'quote', null)
    let project = slideFields(core, first.project, rowsFor(core, first.project, 'english')[0], 'english').fields.find(field => field.label === 'Text').apply(first.project, 'Be strong.')
    const after = addSlide(core, project, 'blank', first.id)
    expect(rowsFor(core, after.project, 'english').map(row => row.kind)).toEqual(['sermon', 'blank'])
    const source = documentSourceFor(core, after.project, blank())
    const parsed = core.parseHeritageServiceDocumentSource(source).project
    expect(parsed.revision).toBe(2)
    expect(Object.keys(parsed.items)).toHaveLength(2)
  })
})

describe('formatting and Bible words', () => {
  const reading = project => {
    const now = '2027-01-01T00:00:00.000Z'
    const passage = { type: 'bible', reference: 'John 3:16-17', translationId: 'BSB', attribution: '(BSB)', spans: [],
      verses: [{ number: 16, text: 'For God so loved the world' }, { number: 17, text: 'For God did not send His Son' }] }
    project.items['bible-1'] = { id: 'bible-1', kind: 'bible', title: 'John 3:16-17', presetId: 'wotbc-sermon-scripture', createdAt: now, updatedAt: now, operatorNotes: '',
      range: { bookId: 'John', start: { chapter: 3, verse: 16 }, end: { chapter: 3, verse: 17 } },
      passagesByChannel: { english: { ...passage }, russian: { ...passage }, media: { ...passage } } }
    project.rootItemIds.push('bible-1')
    return prepareLoaded(core, project)
  }

  test('Bible words can be changed and formatted, for this service only', () => {
    let project = reading(blank())
    const row = rowsFor(core, project, 'english').find(item => item.itemId === 'bible-1' && item.cue)
    const [field] = slideFields(core, project, row, 'english').fields
    expect(field).toMatchObject({ label: 'Bible text', canFormat: true })
    expect(field.value).toContain('¹⁶\u2060For God so loved the world')
    const start = field.value.indexOf('loved'), end = start + 'loved'.length
    const spans = core.applyTextStyle(field.value, field.spans, start, end, { weight: '700', foreground: '#ef4444' })
    project = field.apply(project, field.value.replace('the world', 'the whole world'), core.remapTextSpans(field.value, field.value.replace('the world', 'the whole world'), spans))
    const english = project.items['bible-1'].passagesByChannel.english
    expect(english.displayText).toContain('the whole world')
    expect(english.displaySpans).toContainEqual(expect.objectContaining({ start, end, weight: '700', foreground: '#ef4444' }))
    expect(project.items['bible-1'].passagesByChannel.russian.displayText).toBeUndefined()
    expect(deckFor(core, project, 'service-test').slides.length).toBeGreaterThan(0)
    expect(passageEdited(project, row, 'english')).toBe(true)
    expect(passageEdited(project, row, 'russian')).toBe(false)
    const restored = restorePassage(core, project, row, 'english')
    expect(restored.items['bible-1'].passagesByChannel.english.displayText).toBeUndefined()
  })

  test('typing without formatting keeps the formatting around it', () => {
    let { id, project } = addSlide(core, blank(), 'title', null)
    const row = () => rowsFor(core, project, 'english').find(item => item.itemId === id)
    const title = () => slideFields(core, project, row(), 'english').fields.find(field => field.label === 'Sermon title')
    project = title().apply(project, 'Strong in the Lord', [{ start: 0, end: 6, weight: '700' }])
    expect(title()).toMatchObject({ canFormat: true, spans: [{ start: 0, end: 6, weight: '700' }] })
    project = title().apply(project, 'Strong in the Lord today')
    expect(project.items[id].titleSpansByChannel.english).toEqual([{ start: 0, end: 6, weight: '700' }])
  })

  test('song words cannot be formatted; sermon words can', () => {
    const { id, project } = addSlide(core, blank(), 'quote', null)
    const row = rowsFor(core, project, 'english').find(item => item.itemId === id)
    expect(slideFields(core, project, row, 'english').fields.map(field => field.label)).toEqual(['Heading', 'Text'])
    const fields = slideFields(core, project, row, 'english', { source: true }).fields
    expect(fields.find(field => field.label === 'Text').canFormat).toBe(true)
    expect(fields.find(field => field.label === 'Source').canFormat).toBe(false)
  })
})

describe('free-form slides and pictures', () => {
  const picture = { id: `sha256:${'a'.repeat(64)}`, kind: 'image', mediaType: 'image/png', fileName: 'cross.png', storedName: `${'a'.repeat(64)}.png`, size: 140,
    sha256: 'a'.repeat(64), createdAt: '2027-01-01T00:00:00.000Z', width: 64, height: 36, orientation: 1, altText: 'cross', attribution: '' }

  test('a free-form slide is edited on the slide, each language on its own', () => {
    let { id, project } = addSlide(core, blank(), 'other', null)
    const row = rowsFor(core, project, 'english').find(item => item.itemId === id)
    expect(slideFields(core, project, row, 'english')).toMatchObject({ fields: [], canvas: true })
    const text = newCanvasObject('text', { text: 'Be strong' })
    project = withCanvas(core, project, id, 'english', [text, newCanvasObject('circle', { filled: true })])
    expect(canvasObjects(project, id, 'english').map(object => object.type)).toEqual(['text', 'circle'])
    expect(canvasObjects(project, id, 'russian')).toEqual([])
    expect(canvasObjects(project, 'gone', 'english')).toBe(canvasObjects(project, 'gone', 'russian'))
    const moved = { ...text, frame: { ...text.frame, x: 0.5, rotation: 30 } }
    project = withCanvas(core, project, id, 'english', [moved])
    expect(canvasObjects(project, id, 'english')).toMatchObject([{ text: 'Be strong', frame: { x: 0.5, rotation: 30 } }])
    expect(deckFor(core, project, 'service-test').slides.length).toBeGreaterThan(0)
  })

  test('a picture is added to the service with its object, or as its own slide', () => {
    let { id, project } = addSlide(core, blank(), 'other', null)
    project = withCanvas(core, project, id, 'english', [newCanvasObject('image', { assetId: picture.id, altText: 'cross' })], picture)
    expect(project.assets[picture.id]).toMatchObject({ kind: 'image', width: 64 })
    expect(canvasObjects(project, id, 'english')[0]).toMatchObject({ type: 'image', assetId: picture.id })
    const slide = addPictureSlide(core, project, picture, id)
    expect(slide.project.items[slide.id]).toMatchObject({ kind: 'picture', assetIdsByChannel: { english: picture.id, russian: picture.id } })
    expect(slide.project.rootItemIds).toEqual([id, slide.id])
    expect(() => documentSourceFor(core, slide.project)).not.toThrow()
  })

  test('a sermon title’s picture goes on every screen that shared it, and comes off again', () => {
    const other = { ...picture, id: `sha256:${'b'.repeat(64)}`, sha256: 'b'.repeat(64), storedName: `${'b'.repeat(64)}.png` }
    let { id, project } = addSlide(core, blank(), 'title', null)
    project = withTitlePicture(core, project, id, 'english', picture)
    expect(project.items[id].backgroundAssetIdsByChannel).toEqual({ english: picture.id, russian: picture.id, media: picture.id })
    project = withTitlePicture(core, project, id, 'russian', other)
    expect(project.items[id].backgroundAssetIdsByChannel).toEqual({ english: other.id, russian: other.id, media: other.id })
    // A screen with a picture of its own keeps it.
    project = JSON.parse(JSON.stringify(project))
    project.items[id].backgroundAssetIdsByChannel.russian = picture.id
    project = withTitlePicture(core, project, id, 'english', null)
    expect(titlePicture(project.items[id], 'english')).toBeNull()
    expect(project.items[id].backgroundAssetIdsByChannel).toEqual({ russian: picture.id })
    expect(deckFor(core, project, 'service-test').slides[0].cue.channels.russian.blocks[0]).toMatchObject({ role: 'background', dimOpacity: 0.55 })
    expect(() => documentSourceFor(core, project)).not.toThrow()
  })
})

describe('typing on the slide finds each field’s words where the slide draws them', () => {
  test('by the words themselves, whatever the layout and line breaks', async () => {
    const { matchRegions } = await import('./editing.js')
    const surface = document.createElement('div')
    surface.innerHTML = `<div class="native-scene-title">Strong in the Lord</div>
      <div class="native-scene-body"><div class="native-song-primary">Славен Господь\nнаш</div><div class="native-song-secondary">Glory to God</div></div>
      <div class="native-scene-credit">— Paul</div>`
    const field = (key, value, extra = {}) => ({ key, value, label: key, ...extra })
    const fields = [field('heading', 'Strong in the Lord'), field('ru', 'Славен Господь наш'), field('en', 'Glory\nto God'), field('credit', '— Paul'),
      field('empty', ''), field('x|next', 'New point'), field('show', true, { toggle: true }), field('missing', 'Not on this slide')]
    const matched = matchRegions(surface, fields)
    const where = Object.fromEntries([...matched].map(([item, place]) => [item.key, place.className]))
    expect(where).toEqual({ heading: 'native-scene-title', ru: 'native-song-primary', en: 'native-song-secondary', credit: 'native-scene-credit' })
  })

  test('a sermon title and its subtitle, drawn as one text, become two parts; outline rows go in order', () => {
    const surface = document.createElement('div')
    surface.innerHTML = `<div class="native-scene-body"><span class="show-word">Strong</span> in the Lord\n\n<span style="font-size:.65em">Subtitle (optional)</span></div>
      <div class="native-outline-row"><div class="native-outline-marker">I. </div><div class="native-outline-text">Remember</div></div>
      <div class="native-outline-row"><div class="native-outline-marker">II. </div><div class="native-outline-text">Add point…</div></div>`
    const fields = [{ key: 't', joined: 'title', value: 'Strong in the Lord', placeholder: GUIDES.title }, { key: 's', joined: 'subtitle', value: '', placeholder: GUIDES.subtitle },
      { key: 'r1', part: 'row', index: 0, value: 'Remember' }, { key: 'r2', part: 'row', index: 1, value: '', placeholder: GUIDES.point }]
    const places = slidePlaces(surface, fields)
    expect([...places].map(([field, place]) => [field.key, place.textContent])).toEqual([['t', 'Strong in the Lord'], ['s', 'Subtitle (optional)'], ['r1', 'Remember'], ['r2', 'Add point…']])
    expect(surface.querySelector('.native-scene-body').textContent).toBe('Strong in the LordSubtitle (optional)')
    // Drawn again on the same slide, the parts are found as they are.
    expect(slidePlaces(surface, fields).get(fields[1]).dataset.showPart).toBe('subtitle')
  })
})

describe('the slide menu, with the workspace’s own steps', () => {
  const three = () => {
    let made = addSlide(core, blank(), 'quote', null)
    made = addSlide(core, made.project, 'point', made.id)
    return addSlide(core, made.project, 'blank', made.id).project
  }

  test('slides are the same in every language, so the menu acts on the right ones', () => {
    const project = three()
    expect(rowsFor(core, project, 'russian').map(row => row.id)).toEqual(core.plannerSlides(project).map(row => row.id))
  })

  test('duplicate puts a copy right after, and move puts a slide at a number', () => {
    const project = three()
    const rows = rowsFor(core, project, 'english')
    const copied = duplicateSlides(core, project, menuSlides(core, rows, rows[0]))
    const after = rowsFor(core, copied.project, 'english')
    expect(after.map(row => row.kind)).toEqual(['sermon', 'sermon', 'sermon', 'blank'])
    expect(after[1].id).toBe(copied.activeId)
    const moved = moveSlidesTo(core, project, [rows[2].id], 1)
    expect(rowsFor(core, moved.project, 'english').map(row => row.kind)).toEqual(['blank', 'sermon', 'sermon'])
  })

  test('translation starts at one slide and stops at a later one', () => {
    let project = three()
    let rows = rowsFor(core, project, 'english')
    expect(translationCue(core, rows, rows[0])).toEqual({ current: null, next: 'start' })
    project = setTranslationCue(core, project, rows[0], 'start', core.normalizeTranslationCueSettings({ captionStyle: 'ticker', captionChannel: 'english' }))
    rows = rowsFor(core, project, 'english')
    expect(translationCue(core, rows, rows[0]).current).toBe('start')
    expect(rows[0].cue.translationSettings.captionStyle).toBe('ticker')
    expect(translationCue(core, rows, rows[2]).next).toBe('stop')
    project = setTranslationCue(core, project, rows[2], 'stop')
    rows = rowsFor(core, project, 'english')
    expect(rows.map(row => row.cue?.translationAction || '')).toEqual(['start', '', 'stop'])
    expect(core.translationCueReservation(rows[0].cue.translationSettings, 'english')).toBeCloseTo(0.12)
    project = setTranslationCue(core, project, rows[0], null)
    expect(rowsFor(core, project, 'english')[0].cue.translationAction).toBeUndefined()
  })
})

describe('the bar under the slide', () => {
  const outline = (project, id, text) => slideFields(core, project, rowsFor(core, project, 'english').find(row => row.itemId === id), 'english').fields.filter(field => field.part === 'row' && !field.value).at(-1).apply(project, text)

  test('a quote is aligned part by part and sized; the screens draw it so', () => {
    let { id, project } = addSlide(core, blank(), 'quote', null)
    const row = () => rowsFor(core, project, 'english').find(item => item.itemId === id)
    project = slideFields(core, project, row(), 'english', { source: true }).fields.find(field => field.label === 'Source').apply(project, 'Paul')
    // Once it has words, the source is on the slide to change, without asking.
    expect(slideFields(core, project, row(), 'english').fields.map(field => field.label)).toEqual(['Heading', 'Text', 'Source'])
    expect(textLayout(core, project, row(), 'english')).toMatchObject({ parts: ['bodyAlign', 'creditAlign'], creditAlign: 'right', sized: true })
    project = withAlignment(core, project, id, 'creditAlign', 'left')
    project = withTextSize(core, project, id, 999).project
    expect(project.items[id].textStyle).toEqual({ creditAlign: 'left', bodySize: 160 })
    expect(textLayout(core, project, row(), 'english')).toMatchObject({ creditAlign: 'left', size: 160 })
    expect(deckFor(core, project, 'service-test').slides[0].cue.textStyle).toMatchObject({ creditAlign: 'left', bodySize: 160 })
  })

  test('a main point can show the sermon title or an earlier point as its heading', () => {
    let title = addSlide(core, blank(), 'title', null)
    let project = slideFields(core, title.project, rowsFor(core, title.project, 'english')[0], 'english').fields[0].apply(title.project, 'Strong in the Lord')
    const first = addSlide(core, project, 'point', title.id)
    project = outline(first.project, first.id, 'Remember')
    const second = addSlide(core, project, 'point', first.id)
    project = outline(second.project, second.id, 'Gird yourselves')
    const choice = headingChoice(core, project, second.id, 'english')
    expect(choice.value).toBe('auto')
    expect(choice.options.map(option => option.label)).toEqual(['Automatic · the latest point', 'Sermon title · Strong in the Lord', 'I. Remember', 'II. Gird yourselves'])
    project = withHeadingChoice(core, project, second.id, choice.options[2].value)
    expect(project.items[second.id].sermonHeading).toEqual({ source: 'point', key: 'I' })
    const cueId = rowsFor(core, project, 'english').find(row => row.itemId === second.id).id
    const shown = deckFor(core, project, 'service-test').slides.find(slide => slide.id === cueId)
    expect(shown.cue.channels.english.blocks.find(block => block.role === 'title').text).toBe('I. Remember')
    expect(withHeadingChoice(core, project, second.id, 'auto').items[second.id].sermonHeading).toBeUndefined()
  })

  test('a Bible passage gets a size for all its pages, and says which translation it shows', () => {
    const now = '2027-01-01T00:00:00.000Z'
    const verses = Array.from({ length: 12 }, (_, index) => ({ number: index + 1, text: `In the beginning was the Word, and the Word was with God, and the Word was God, verse ${index + 1}.` }))
    const passage = { type: 'bible', reference: 'John 1:1-12', translationId: 'BSB', attribution: '(BSB)', spans: [], verses }
    let project = blank()
    project.items['bible-1'] = { id: 'bible-1', kind: 'bible', title: 'John 1:1-12', presetId: 'wotbc-sermon-scripture', createdAt: now, updatedAt: now, operatorNotes: '',
      range: { bookId: 'John', start: { chapter: 1, verse: 1 }, end: { chapter: 1, verse: 12 } }, passagesByChannel: { english: { ...passage }, russian: { ...passage }, media: { ...passage } } }
    project.rootItemIds.push('bible-1')
    project = prepareLoaded(core, project)
    expect(passageTranslation(core, project, 'bible-1', 'english')).toEqual({ value: 'BSB', edited: false })
    const result = withTextSize(core, project, 'bible-1', 120)
    const pages = rowsFor(core, result.project, 'english').filter(row => row.cue && row.kind === 'bible')
    expect(pages.length).toBeGreaterThan(1)
    expect(pages.every(row => result.project.items[row.itemId].textStyle?.bodySize === 120)).toBe(true)
    expect(result.project.items[result.selectedId]).toBeTruthy()
  })

  test('a picture’s fit and description, a blank’s screens, a free-form layout on every screen', () => {
    const picture = { id: `sha256:${'c'.repeat(64)}`, kind: 'image', mediaType: 'image/png', fileName: 'cross.png', storedName: `${'c'.repeat(64)}.png`, size: 140,
      sha256: 'c'.repeat(64), createdAt: '2027-01-01T00:00:00.000Z', width: 64, height: 36, orientation: 1, altText: 'cross', attribution: '' }
    let slide = addPictureSlide(core, blank(), picture, null)
    let project = withPictureSlide(core, slide.project, slide.id, { fit: 'fill', altText: 'A cross on a hill' })
    expect(project.items[slide.id]).toMatchObject({ fit: 'fill', altText: 'A cross on a hill' })
    const blankSlide = addSlide(core, project, 'blank', slide.id)
    project = withBlankScreens(core, blankSlide.project, blankSlide.id, ['russian', 'english'])
    expect(project.items[blankSlide.id].channelIds).toEqual(['english', 'russian'])
    const free = addSlide(core, project, 'other', blankSlide.id)
    project = withCanvas(core, free.project, free.id, 'english', [newCanvasObject('text', { text: 'Be strong' })])
    project = withCanvasEverywhere(core, project, free.id, 'english')
    expect(canvasObjects(project, free.id, 'russian')).toMatchObject([{ text: 'Be strong' }])
    expect(readingLook(project, free.id)).toBeNull()
    expect(() => documentSourceFor(core, project)).not.toThrow()
  })
})

describe('the slide list', () => {
  const quotes = (...words) => words.reduce((made, word) => {
    const next = addSlide(core, made.project, 'quote', made.id)
    const row = rowsFor(core, next.project, 'english').find(item => item.itemId === next.id)
    return { id: next.id, project: slideFields(core, next.project, row, 'english').fields.find(field => field.label === 'Text').apply(next.project, word) }
  }, { id: null, project: blank() }).project
  const titles = project => rowsFor(core, project, 'english').filter(row => row.cue).map(row => row.title)

  test('rows deeper than the one before belong to it; a head counts its slides', () => {
    const rows = [{ id: 'a', depth: 0, cue: {} }, { id: 'b', depth: 1, cue: {} }, { id: 'c', depth: 1, cue: {} }, { id: 'g', depth: 0 }, { id: 'd', depth: 1, cue: {} }, { id: 'e', depth: 0, cue: {} }]
    expect(listParts(rows).map(part => [part.row.id, part.head, part.count, part.within.join()])).toEqual([
      ['a', true, 3, ''], ['b', false, 0, 'a'], ['c', false, 0, 'a'], ['g', true, 1, ''], ['d', false, 0, 'g'], ['e', false, 0, '']])
  })

  test('dragging slides lands them before or after the slide dropped on', () => {
    let project = quotes('One', 'Two', 'Three')
    const rows = rowsFor(core, project, 'english')
    const [one, , three] = rows.filter(row => row.cue)
    expect(dropDestination(core, rows, [three.id], one, false)).toBe(1)
    project = core.changePlannerSelection(project, [three.id], 'move', 1).project
    expect(titles(project)).toEqual(['Three', 'One', 'Two'])
    const again = rowsFor(core, project, 'english')
    expect(dropDestination(core, again, [again[0].id], again[0], true)).toBeNull()
    const both = again.filter(row => row.cue).slice(0, 2).map(row => row.id)
    project = core.changePlannerSelection(project, both, 'move', dropDestination(core, again, both, again.filter(row => row.cue)[2], true)).project
    expect(titles(project)).toEqual(['Two', 'Three', 'One'])
  })

  test('deleting a sermon title takes its whole sermon, leaving no empty heading', () => {
    const title = addSlide(core, blank(), 'title', null)
    let project = regroupSermons(core, slideFields(core, title.project, rowsFor(core, title.project, 'english')[0], 'english').fields[0].apply(title.project, 'Strong'))
    const point = addSlide(core, project, 'point', title.id)
    project = regroupSermons(core, point.project)
    let rows = rowsFor(core, project, 'english')
    expect(rows.filter(row => !row.cue)).toEqual([])
    const ids = core.plannerClickSelection(rows, rows.find(row => row.itemId === title.id))
    expect(ids).toHaveLength(2)
    const after = core.changePlannerSelection(project, ids, 'delete').project
    expect(rowsFor(core, withoutEmptiedGroups(core, project, after), 'english')).toEqual([])
  })

  test('a section emptied by deleting its slides goes; one left empty on purpose stays', () => {
    let project = quotes('One', 'Two')
    const next = JSON.parse(JSON.stringify(project))
    const [first, second] = next.rootItemIds
    next.items.part = { id: 'part', kind: 'group', groupKind: 'section', title: 'Part', operatorNotes: '', createdAt: next.createdAt, updatedAt: next.updatedAt, childIds: [first] }
    next.items.empty = { id: 'empty', kind: 'group', groupKind: 'section', title: 'Later', operatorNotes: '', createdAt: next.createdAt, updatedAt: next.updatedAt, childIds: [] }
    next.rootItemIds = ['part', second, 'empty']
    project = core.normalizeServiceProject(next)
    const rows = rowsFor(core, project, 'english')
    const after = core.changePlannerSelection(project, [rows.find(row => row.itemId === first).id], 'delete').project
    const cleaned = withoutEmptiedGroups(core, project, after)
    expect(cleaned.rootItemIds).toEqual([second, 'empty'])
    expect(cleaned.items.part).toBeUndefined()
  })
})

describe('adding more: section dividers, verses chosen by hand, videos, slides kept in Media', () => {
  const quotes = (...words) => words.reduce((made, word) => {
    const next = addSlide(core, made.project, 'quote', made.id)
    const row = rowsFor(core, next.project, 'english').find(item => item.itemId === next.id)
    return { id: next.id, project: slideFields(core, next.project, row, 'english').fields.find(field => field.label === 'Text').apply(next.project, word) }
  }, { id: null, project: blank() }).project
  const outline = project => rowsFor(core, project, 'english').map(row => `${'  '.repeat(row.depth)}${row.cue ? row.title : `[${row.title}]`}`)
  const slideIds = (project, ...words) => rowsFor(core, project, 'english').filter(row => row.cue && words.includes(row.title)).map(row => row.id)

  test('a section divider goes after the slide shown; slides move into it, even when it is empty, and out again', () => {
    let project = quotes('One', 'Two', 'Three')
    const one = project.rootItemIds[0]
    const made = addSection(core, project, '  Worship ', one)
    expect(outline(made.project)).toEqual(['One', '[Worship]', 'Two', 'Three'])
    project = moveToPlace(core, made.project, slideIds(made.project, 'Two', 'Three'), sectionPlace(made.project, made.id, true)).project
    expect(outline(project)).toEqual(['One', '[Worship]', '  Two', '  Three'])
    // Just before the section.
    project = moveToPlace(core, project, slideIds(project, 'Three'), sectionPlace(project, made.id, false)).project
    expect(outline(project)).toEqual(['One', 'Three', '[Worship]', '  Two'])
    project = withSectionName(core, project, made.id, 'Praise')
    expect(outline(project)).toEqual(['One', 'Three', '[Praise]', '  Two'])
    expect(outline(withoutSection(core, project, made.id))).toEqual(['One', 'Three', 'Two'])
    // Chosen in the list, a section is followed by the new one, not filled with it.
    const next = addSection(core, project, 'Announcements', made.id)
    expect(outline(next.project)).toEqual(['One', 'Three', '[Praise]', '  Two', '[Announcements]'])
    expect(core.compileServiceProject(next.project, { allowEmpty: true }).cueIds).toHaveLength(3)
  })

  test('a section divider after a sermon ends it, rather than becoming one of its points', () => {
    const title = addSlide(core, blank(), 'title', null)
    let project = regroupSermons(core, slideFields(core, title.project, rowsFor(core, title.project, 'english')[0], 'english').fields[0].apply(title.project, 'Strong'))
    const point = addSlide(core, project, 'point', title.id)
    project = regroupSermons(core, point.project)
    const made = addSection(core, project, 'Announcements', point.id)
    const after = regroupSermons(core, made.project)
    expect(after.rootItemIds).toHaveLength(2)
    expect(after.rootItemIds[1]).toBe(made.id)
    // A blank added in the section stays in it, and the sermon keeps its two slides.
    const blankSlide = addSlide(core, after, 'blank', null)
    const placed = moveToPlace(core, blankSlide.project, slideIds(blankSlide.project, 'Blank'), sectionPlace(blankSlide.project, made.id, true)).project
    const settled = regroupSermons(core, placed)
    expect(settled.items[made.id].childIds).toHaveLength(1)
    expect(settled.items[settled.rootItemIds[0]]).toMatchObject({ groupKind: 'sermon', childIds: [title.id, point.id] })
  })

  test('a passage typed as people write it, with the church’s books; an unclear book offers each', () => {
    const catalog = { books: [{ id: 'JOS', name: 'Joshua' }, { id: 'JOB', name: 'Job' }, { id: 'JOL', name: 'Joel' }, { id: 'JON', name: 'Jonah' }, { id: 'JHN', name: 'John' }], translations: [] }
    const [john] = passageChoices(core, catalog, 'John 3:16-18')
    expect(john).toMatchObject({ bookId: 'JHN', chapter: 3, startVerse: 16, endVerse: 18, invalidReason: '' })
    expect(passageName(john)).toBe('John 3:16–18')
    const [list] = passageChoices(core, catalog, 'Joh 8:31-32,44')
    expect(passageName(list)).toBe('John 8:31,32,44')
    expect(passageChoices(core, catalog, 'Jo 1:1').map(choice => choice.book)).toEqual(['Joshua', 'Job', 'Joel', 'Jonah', 'John'])
    expect(passageChoices(core, catalog, 'Jn 3:16-4:2')[0].invalidReason).toMatch(/one chapter/)
    expect(passageChoices(core, catalog, 'Ruth 1:1')[0].invalidReason).toMatch(/not in this church/)
    expect(passageChoices(core, catalog, '  ')).toEqual([])
  })

  test('a video slide opens paused on every screen; the screen with its sound always shows it', () => {
    const asset = { id: `sha256:${'a'.repeat(64)}`, kind: 'video', mediaType: 'video/webm', fileName: 'clip.webm', storedName: `${'a'.repeat(64)}.webm`, size: 1000, sha256: 'a'.repeat(64),
      createdAt: '2027-01-01T00:00:00.000Z', altText: 'clip', attribution: '' }
    let { id, project } = addVideoSlide(core, quotes('One'), asset, null)
    expect(project.items[id]).toMatchObject({ kind: 'video', channelIds: ['english', 'russian', 'media'], audioChannelId: 'english', fit: 'fit', presetId: 'video-fullscreen' })
    project = withVideo(core, project, id, { channelIds: ['english', 'media'] })
    project = withVideo(core, project, id, { audioChannelId: 'russian', fit: 'fill' })
    expect(project.items[id]).toMatchObject({ channelIds: ['english', 'russian', 'media'], audioChannelId: 'russian', fit: 'fill' })
    expect(core.compileServiceProject(project, { allowEmpty: true }).cueIds).toHaveLength(2)
  })

  test('a template of one slide comes back as a copy in another service', () => {
    const source = quotes('Welcome')
    const documentSource = core.extractReusableSlide(source, source.rootItemIds[0])
    const made = insertTemplate(core, quotes('One', 'Two'), { id: 'slide-1', title: 'Welcome', documentSource }, null)
    expect(rowsFor(core, made.project, 'english').map(row => row.title)).toEqual(['One', 'Two', 'Welcome'])
    expect(made.id).toMatch(/^media-/)
    expect(made.itemIds).toEqual([made.id])
    expect(made.assets).toEqual([])
  })

  test('a quote cleared in every language is named for its kind again, not last week’s words', () => {
    const made = addSlide(core, blank(), 'quote', null)
    const textOf = (project, screen) => slideFields(core, project, rowsFor(core, project, screen).find(row => row.itemId === made.id), screen).fields.find(field => field.label === 'Text')
    let project = textOf(made.project, 'english').apply(made.project, '1. For our church')
    project = textOf(project, 'russian').apply(project, '1. За нашу церковь')
    expect(project.items[made.id].title).toBe('1. За нашу церковь')
    project = textOf(project, 'russian').apply(project, '')
    expect(project.items[made.id].title).toBe('1. For our church')
    project = textOf(project, 'english').apply(project, '')
    expect(project.items[made.id].title).toBe('Quote / text')
  })

  test('a template built from nothing has the service’s screens and look, and no slides yet', () => {
    const draft = templateDraft(core, quotes('One', 'Two'))
    expect(draft.rootItemIds).toEqual([])
    expect(Object.keys(draft.items)).toEqual([])
    expect(draft.channelIds).toEqual(quotes('One').channelIds)
    expect(core.compileServiceProject(draft, { allowEmpty: true }).cueIds).toEqual([])
  })

  test('a verse in a sermon can show the sermon title (or a point) as its heading, as main points and quotes can', () => {
    let { id: titleId, project } = addSlide(core, blank(), 'title', null)
    project = slideFields(core, project, rowsFor(core, project, 'english').find(row => row.itemId === titleId), 'english').fields[0].apply(project, 'Behold, I am coming soon!')
    project = structuredClone(project)
    const now = '2027-01-01T00:00:00.000Z', passage = translationId => ({ type: 'bible', reference: 'Revelation 22:20', translationId, attribution: '', spans: [], verses: [{ number: 20, text: 'Yes, I am coming soon.' }] })
    project.items['verse-1'] = { id: 'verse-1', kind: 'bible', title: 'Revelation 22:20', presetId: 'wotbc-sermon-scripture', createdAt: now, updatedAt: now, operatorNotes: '',
      range: { bookId: 'Revelation', start: { chapter: 22, verse: 20 }, end: { chapter: 22, verse: 20 } }, passagesByChannel: { english: passage('BSB'), russian: passage('SYNO-W'), media: passage('SYNO-W') } }
    project.rootItemIds.push('verse-1')
    project = core.normalizeServiceProject(project)
    const choice = headingChoice(core, project, 'verse-1', 'english')
    expect(choice.options.map(option => option.label)).toEqual(['Automatic · the latest point', 'Sermon title · Behold, I am coming soon!'])
    project = withHeadingChoice(core, project, 'verse-1', 'title')
    expect(project.items['verse-1'].sermonHeading).toEqual({ source: 'title' })
    expect(headingChoice(core, project, 'verse-1', 'english').value).toBe('title')
  })

  test('Prayer of the week: a title, the week\u2019s verse and the prayer, kept with their words or built to start empty', () => {
    // As the church builds it each week: a sermon title, a verse in the sermon, a quote holding the prayer.
    let { id: titleId, project } = addSlide(core, blank(), 'title', null)
    const titleRow = () => rowsFor(core, project, 'english').find(row => row.itemId === titleId)
    project = slideFields(core, project, titleRow(), 'english').fields[0].apply(project, 'Prayer of the Week')
    project = slideFields(core, project, titleRow(), 'russian').fields[0].apply(project, 'Молитва недели')
    project = structuredClone(project)
    const now = '2027-01-01T00:00:00.000Z', passage = translationId => ({ type: 'bible', reference: 'Luke 2:11', translationId, attribution: '', spans: [], verses: [{ number: 11, text: 'For today in the city of David there has been born for you a Savior' }] })
    project.items['verse-1'] = { id: 'verse-1', kind: 'bible', title: 'Luke 2:11', presetId: 'wotbc-sermon-scripture', createdAt: now, updatedAt: now, operatorNotes: '',
      range: { bookId: 'Luke', start: { chapter: 2, verse: 11 }, end: { chapter: 2, verse: 11 } }, passagesByChannel: { english: passage('LSB'), russian: passage('SYNO-W'), media: passage('SYNO-W') } }
    project.rootItemIds.push('verse-1')
    project = core.normalizeServiceProject(project)
    const quote = addSlide(core, project, 'quote', 'verse-1')
    const quoteRow = rowsFor(core, quote.project, 'english').find(row => row.itemId === quote.id)
    project = slideFields(core, quote.project, quoteRow, 'english').fields.find(field => field.label === 'Text').apply(quote.project, '1. For our willingness to share the Gospel')
    const rows = rowsFor(core, project, 'english')
    const ids = templateItems(core, project, rows, rows.filter(row => row.cue).map(row => row.id))
    expect(ids).toEqual([titleId, 'verse-1', quote.id])
    const kept = { id: 'kept', title: 'Prayer of the week', documentSource: core.extractReusableSlides(project, ids) }
    // Built from those slides (as the builder opens them, a sermon of their own), the prayer cleared there.
    let built = regroupSermons(core, templateDraft(core, project, ids))
    expect(Object.values(built.items).filter(item => item.groupKind === 'sermon').map(group => group.childIds)).toEqual([ids])
    const prayer = rowsFor(core, built, 'english').find(row => row.itemId === quote.id)
    built = slideFields(core, built, prayer, 'english').fields.find(field => field.label === 'Text').apply(built, '')
    const builtRows = rowsFor(core, built, 'english')
    const builtIds = templateItems(core, built, builtRows, builtRows.filter(row => row.cue).map(row => row.id))
    expect(builtIds).toEqual(ids)
    const empty = { id: 'empty', title: 'Prayer of the week', documentSource: core.extractReusableSlides(built, builtIds) }
    expect(templateVerses(core, kept)).toEqual([{ index: 1, label: 'Luke 2:11', reference: 'Luke 2:11', editions: { english: 'LSB', russian: 'SYNO-W', media: 'SYNO-W' } }])

    // Starting empty: the title and verse come as they were, the prayer is typed this week (its slide is shown first).
    const target = quotes('Welcome')
    const first = insertTemplate(core, target, empty, target.rootItemIds[0])
    expect(first.itemIds).toHaveLength(3)
    expect(first.empty).toBe(true)
    expect(first.id).toBe(first.itemIds[2])
    expect(first.project.items[first.itemIds[0]].titlesByChannel).toMatchObject({ english: 'Prayer of the Week', russian: 'Молитва недели' })
    expect(first.project.items[first.itemIds[1]].passagesByChannel.english.verses[0].number).toBe(11)
    expect(first.project.items[first.itemIds[2]].textByChannel.english).toBe('')
    // Kept with their words: the same three slides again, after the first copy, as a sermon of their own.
    const second = insertTemplate(core, first.project, kept, first.itemIds[2])
    expect(second.empty).toBe(false)
    expect(second.id).toBe(second.itemIds[0])
    expect(second.project.items[second.itemIds[2]].textByChannel.english).toBe('1. For our willingness to share the Gospel')
    const sermons = Object.values(regroupSermons(core, second.project).items).filter(item => item.groupKind === 'sermon')
    expect(sermons.map(group => group.childIds)).toEqual([first.itemIds, second.itemIds])
  })
})

describe('Media: pictures and videos the church has used', () => {
  const file = (letter, altText, kind = 'image') => ({ id: `sha256:${letter.repeat(64)}`, kind, mediaType: kind === 'video' ? 'video/mp4' : 'image/jpeg', fileName: `${altText}.${kind === 'video' ? 'mp4' : 'jpg'}`,
    storedName: `${letter.repeat(64)}.${kind === 'video' ? 'mp4' : 'jpg'}`, size: 1000, sha256: letter.repeat(64), createdAt: '2027-01-01T00:00:00.000Z', altText, attribution: '', ...(kind === 'image' ? { width: 1920, height: 1080, orientation: 1 } : {}) })
  const a = `sha256:${'a'.repeat(64)}`, b = `sha256:${'b'.repeat(64)}`
  const pair = { key: `english=${a}|russian=${b}`, kind: 'image', title: 'Welcome', uses: 22, assets: { english: file('a', 'welcome-en'), russian: file('b', 'welcome-ru'), media: file('b', 'welcome-ru') } }

  test('a pair added from Media is a picture slide that shows each language its own picture', () => {
    const made = addMediaSlide(core, blank(), pair, null)
    expect(made.project.items[made.id]).toMatchObject({ kind: 'picture', title: 'Welcome', altText: 'Welcome', assetIdsByChannel: { english: a, russian: b, media: b } })
    expect(Object.keys(made.project.assets).sort()).toEqual([a, b])
    expect(core.compileServiceProject(made.project, { allowEmpty: true }).cueIds).toHaveLength(1)
  })

  test('one file from Media shows on every screen; a video becomes a video slide', () => {
    const one = addMediaSlide(core, blank(), { key: a, kind: 'image', title: 'Closing', assets: { '*': file('a', 'closing') } }, null)
    expect(one.project.items[one.id].assetIdsByChannel).toEqual({ english: a, russian: a, media: a })
    const clip = addMediaSlide(core, blank(), { key: b, kind: 'video', title: 'Trailer', assets: { '*': file('b', 'trailer', 'video') } }, null)
    expect(clip.project.items[clip.id]).toMatchObject({ kind: 'video', title: 'Trailer', assetId: b })
  })

  test('a picture on one screen only: a title gets each language its own, the singers’ copy following Russian', () => {
    const russianMedia = { ...blank(), channels: { ...blank().channels, media: { id: 'media', label: 'Media', language: 'ru' } } }
    expect(screensFollowing(russianMedia, 'russian')).toEqual(['russian', 'media'])
    expect(screensFollowing(russianMedia, 'english')).toEqual(['english'])
    // Older services name the singers' copy's language "und": it follows Russian.
    expect(screensFollowing(blank(), 'russian')).toEqual(['russian', 'media'])
    const title = addSlide(core, russianMedia, 'title', null)
    expect(picturesAlike(title.project, title.id)).toBe(true)
    let project = withPictureOn(core, title.project, title.id, title.project.channelIds, file('a', 'sermon-en'))
    project = withPictureOn(core, project, title.id, screensFollowing(project, 'russian'), file('b', 'sermon-ru'))
    expect(project.items[title.id].backgroundAssetIdsByChannel).toEqual({ english: a, russian: b, media: b })
    expect(picturesAlike(project, title.id)).toBe(false)
    // A picture slide the same way.
    const slide = addMediaSlide(core, blank(), { key: a, kind: 'image', title: 'Welcome', assets: { '*': file('a', 'welcome') } }, null)
    const own = withPictureOn(core, slide.project, slide.id, ['russian', 'media'], file('b', 'welcome-ru'))
    expect(own.items[slide.id].assetIdsByChannel).toEqual({ english: a, russian: b, media: b })
  })

  test('a pair behind a sermon title gives each screen its own; a screen it has no file for takes one in its language, else the first', () => {
    const title = addSlide(core, blank(), 'title', null)
    const project = withMediaPair(core, title.project, title.id, pair)
    expect([titlePicture(project.items[title.id], 'english'), titlePicture(project.items[title.id], 'russian')]).toEqual([a, b])
    const english = { ...pair, assets: { english: pair.assets.english, russian: pair.assets.russian } }
    expect(mediaFor(blank(), english, 'media').id).toBe(a)
    const sameLanguage = { ...blank(), channels: { ...blank().channels, media: { id: 'media', label: 'Media', language: 'ru' } } }
    expect(mediaFor(sameLanguage, english, 'media').id).toBe(b)
  })
})

describe('slide settings', () => {
  const rowOf = (project, itemId) => rowsFor(core, project, 'english').find(row => row.cue && row.itemId === itemId)

  test('a slide’s name and notes for the operator, written as one change', () => {
    const made = addSlide(core, blank(), 'quote', null)
    const row = rowOf(made.project, made.id)
    expect(slideSettings(made.project, row)).toMatchObject({ notes: '', hints: null, following: null, credits: null, credit: null, stage: null })
    const project = withSlideSettings(core, made.project, row, { name: 'Welcome', notes: '  Wait for the band  ' })
    expect(project.items[made.id]).toMatchObject({ title: 'Welcome', operatorNotes: 'Wait for the band' })
    expect(core.compileServiceProject(project, { allowEmpty: true }).cues[row.id].operatorNotes).toBe('Wait for the band')
    // An empty name keeps the old one.
    expect(withSlideSettings(core, project, row, { name: '  ' }).items[made.id].title).toBe('Welcome')
  })

  test('next-slide hints are set once for the whole sermon, from any of its slides', () => {
    const title = addSlide(core, blank(), 'title', null)
    let project = regroupSermons(core, title.project)
    const point = addSlide(core, project, 'point', title.id)
    project = regroupSermons(core, point.project)
    const row = rowOf(project, point.id)
    expect(slideSettings(project, row).hints).toBe(true)
    project = withSlideSettings(core, project, row, { hints: false })
    expect(project.items[title.id].sermonPresentation).toEqual({ showText: true, darkenBackground: true, showNextSlideHints: false })
    expect(slideSettings(project, rowOf(project, title.id)).hints).toBe(false)
    expect(core.compileServiceProject(project, { allowEmpty: true }).cues[row.id].showNextSlideHints).toBe(false)
  })

  test('a picture’s credit', () => {
    const asset = { id: `sha256:${'b'.repeat(64)}`, kind: 'image', mediaType: 'image/png', fileName: 'sky.png', storedName: `${'b'.repeat(64)}.png`, size: 10, sha256: 'b'.repeat(64),
      createdAt: '2027-01-01T00:00:00.000Z', width: 1920, height: 1080, orientation: 1, altText: 'sky', attribution: '' }
    const made = addPictureSlide(core, blank(), asset, null)
    const row = rowOf(made.project, made.id)
    expect(slideSettings(made.project, row).credit).toBe('')
    expect(withSlideSettings(core, made.project, row, { credit: 'Photo: J. Doe ' }).items[made.id].attribution).toBe('Photo: J. Doe')
  })

  test('the Show page shows notes people wrote, not the ones the workspace writes itself', () => {
    expect(notesForOperator('  Pause for prayer ')).toBe('Pause for prayer')
    const made = addSlide(core, blank(), 'quote', null)
    const marked = JSON.parse(JSON.stringify(made.project)); marked.items[made.id].operatorNotes = 'From Community song song-abc v3.'
    expect(slideSettings(core.normalizeServiceProject(marked), rowOf(made.project, made.id)).notes).toBe('')
    for (const made of ['From Community song song-abc v3.', 'Exact Bible text and attribution pinned from the selected editions.\nEnglish source: x', 'Arrangement item 2', VIDEO_NOTE, '', undefined])
      expect(notesForOperator(made)).toBe('')
  })
})

