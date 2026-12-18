import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { SHOW_HOME, servicePath } from './paths.js'
import SlideView from './SlideView.jsx'
import CanvasEditor from './CanvasEditor.jsx'
import FormatBar from './FormatBar.jsx'
import { editInPlace } from './richText.js'
import { borrowAssets, loadShowCore, rememberAssetUrl, screenName, shareAssets } from './core.js'
import { isPair, keepUpload, listMedia, mediaPath, rememberPreview, uploadedItem } from './media.js'
import { MediaPicker } from './MediaLibrary.jsx'
import { mergeServices, sameService } from './merge.js'
import { initials, openEditing, personColor } from './together.js'
import { ALIGN_ROLES, canvasObjects, deckFor, documentSourceFor, dropDestination, duplicateSlides, guidedProject, hasTextLayout, headingChoice, listParts, moveSlidesTo,
  moveToPlace, regroupSermons, withoutEmptiedGroups, newCanvasObject, passageEdited, passageTranslation, prepareAdded, prepareLoaded, readingLook, rememberSongLayout, restorePassage, rowsFor, sectionPlace, setTranslationCue,
  slideFields, slidePlaces, songLanguages, songLayout, TEXT_SIZES, textLayout, titlePicture, translationCue, uploadPicture, uploadVideo, uuid, withAlignment, withBlankScreens, withCanvas, withCanvasEverywhere,
  withHeadingChoice, withPictureSlide, withReadingLook, withSectionName, withSlideLanguage, withSongAudience, withTextSize, withTitleLook, withTitlePicture, withTitleTranslation, withTranslation, templateItems, withVideo,
  withoutSection, slideSettings, withSlideSettings, listTemplates, saveTemplate, templateDraft, templateProject, addMediaSlide, mediaFor, withMediaPair, picturesAlike, screensFollowing, withPictureOn } from './editing.js'
import AddSheet from './AddSheet.jsx'
import { churchApi } from '../lib/church.js'
import { failureText } from '../lib/toast.js'
import Comments from './Comments.jsx'
import RowMenu, { ContextMenu } from './RowMenu.jsx'
import ShareDialog from './ShareDialog.jsx'
import { readComments } from './sharing.js'
import { ExportItems, useTransfer } from './Transfer.jsx'

// Language names short enough for a phone's header, as on the Show page.
const SHORT_NAMES = { english: 'Eng', russian: 'Рус' }
const draftKey = syncId => `libre-show:draft:${syncId}`
const readDraft = syncId => { try { return JSON.parse(localStorage.getItem(draftKey(syncId))) } catch { return null } }
const writeDraft = (syncId, value) => { try { value ? localStorage.setItem(draftKey(syncId), JSON.stringify(value)) : localStorage.removeItem(draftKey(syncId)) } catch { /* storage full or off */ } }

/** A service as its editor last left it on this device (its unsaved changes, while still current), else as saved. */
async function serviceAsEdited(core, syncId) {
  const document = (await churchApi(`community/service-documents/${encodeURIComponent(syncId)}`)).serviceDocument
  const local = readDraft(syncId)
  if (local?.baseRevision === document.revision && local.project) return local.project
  return prepareLoaded(core, core.parseHeritageServiceDocumentSource(document.documentSource, { requireCanonical: false }).project)
}

/**
 * Change a service: add songs, passages and sermon slides, type on slides, reorder, delete, save.
 * With `building`, the same editor builds one of the church's templates: its slides alone, in no service.
 */
export default function ShowEditPage({ building = false }) {
  const params = useParams()
  const [search, setSearch] = useSearchParams()
  // A template keeps its id; a new one gets its id now. Its pictures are kept apart from any service's.
  const [templateId] = useState(() => building ? params.templateId || `slide-${uuid()}` : null)
  const syncId = building ? `template:${templateId}` : params.syncId
  // The service a template is built from, to go back to (with Templates open, at the same slide).
  const from = building ? search.get('from') : null
  const back = building ? from ? `${servicePath(from, 'edit')}?add=templates${search.get('at') ? `&at=${encodeURIComponent(search.get('at'))}` : ''}` : SHOW_HOME : null
  // A template's name and whether every new service starts with it, as typed and as saved (null: not in Templates yet).
  const [meta, setMeta] = useState({ title: '', autoStart: false })
  const [savedMeta, setSavedMeta] = useState(null)
  // Coming back from building a template: Templates opens again, after the same slide.
  const arrival = useRef(building ? null : { add: search.get('add'), at: search.get('at') })
  // A sermon's own slides (prepared under Sermons) open here too.
  const sermon = !building && syncId.startsWith('slides-')
  const [show, setShow] = useState(null)
  const [envelope, setEnvelope] = useState(null)
  const [saved, setSaved] = useState(null)
  const [project, setProject] = useState(null)
  // Undo and Redo: each change as the service was before and after it, and the changes undone.
  // Undone after someone else's changes came in, only this change is taken back.
  const [history, setHistory] = useState([])
  const [future, setFuture] = useState([])
  const [selected, setSelected] = useState(null)
  // A section heading chosen in the list: its name can be changed, and new slides go at its end.
  const [place, setPlace] = useState(null)
  const fresh = useRef(null)
  // The slides chosen in the list (several with Shift or Ctrl/⌘) and where a Shift range starts.
  const [chosen, setChosen] = useState([])
  const anchor = useRef(null)
  // Parts of the list closed or opened by hand; a long service opens only the part being edited.
  const [closed, setClosed] = useState(() => new Set())
  const [opened, setOpened] = useState(() => new Set())
  const frame = useRef(null)
  const [screen, setScreen] = useState('english')
  const [adding, setAdding] = useState(null)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [conflict, setConflict] = useState(false)
  // Someone else's saved version, and what both changed differently, to choose whose to keep:
  // when saving (`document`), or for unsaved changes from this device opened after (`kind: 'load'`).
  const [merge, setMerge] = useState(null)
  // Editing together: the others with this service open (where each is, typing what), whether the
  // church server tells of them, their save that won over this one on the same words, and saves
  // that failed in a row (to try again more slowly).
  const [people, setPeople] = useState([])
  const [together, setTogether] = useState('connecting')
  const [overridden, setOverridden] = useState(null)
  const [saveFailed, setSaveFailed] = useState(0)
  // Words being typed on the slide here ({ key, text, spans } so far), and the slide and screen this
  // page is on: told to the others as they change.
  const typing = useRef(null)
  const here = useRef({})
  const room = useRef(null)
  const tellWhere = () => {
    const { row: at, screen: on } = here.current
    const words = typing.current
    room.current?.say(at ? { rowId: at.id, itemId: at.itemId, index: Number.isInteger(at.index) ? at.index : null, screen: on,
      field: words?.key || null, typing: Boolean(words), draft: words } : null)
  }
  const setTypingIn = words => { typing.current = words; tellWhere() }
  const [loadError, setLoadError] = useState('')
  // The drawn slide, the fields typed straight on it, and a redraw after typing that changed nothing.
  const [slideView, setSlideView] = useState(null)
  // Which fields are typed on the drawn slide, and for which fields that was worked out: until the
  // slide just chosen is drawn, nothing shows below it (its fields would flash there and go).
  const [onSlide, setOnSlide] = useState(() => ({ fields: null, keys: new Set() }))
  const [redraw, setRedraw] = useState(0)
  const commit = useRef(null)
  // A sub-point opened under an earlier point, and the part to type in once the slide is drawn
  // again (the next row after Enter, a sub-point just opened).
  const [expanded, setExpanded] = useState(null)
  const follow = useRef(null)
  // The bar under the slide: the part last typed in (what alignment applies to), the church's Bible
  // list, a size being changed step by step, and work that waits on the church server.
  const [part, setPart] = useState('body')
  const [catalog, setCatalog] = useState(null)
  const sizing = useRef(null)
  const [busy, setBusy] = useState(false)
  // On a phone the slide's words are too small to type on, so a tap opens them in a sheet instead.
  const [sheet, setSheet] = useState(null)
  // Pictures: for a free-form slide's object, or a whole-screen picture slide.
  const picker = useRef(null)
  const pictureFor = useRef(null)
  const videoPicker = useRef(null)
  const videoFor = useRef(null)
  const [uploading, setUploading] = useState(false)
  // Media: whether the church server has it (null until asked), a count that makes it look again after
  // an upload, and the picture or video being chosen from it for a slide.
  const [mediaReady, setMediaReady] = useState(null)
  const [mediaVersion, setMediaVersion] = useState(0)
  const [picking, setPicking] = useState(null)
  const [canvasTools, setCanvasTools] = useState(null)
  // The bar over selected words (bold, color, highlight…) while typing on the slide.
  const [formatBar, setFormatBar] = useState(null)
  // Sharing, and the comments and suggested changes people it is shared with leave.
  const [access, setAccess] = useState(null)
  const [comments, setComments] = useState([])
  const [commentsOpen, setCommentsOpen] = useState(false)
  const [sharing, setSharing] = useState(false)
  // The slide menu (right-click a slide, or ⋯ under it), and the dialogs it opens.
  const [menu, setMenu] = useState(null)
  const [cueFor, setCueFor] = useState(null)
  const [moveFor, setMoveFor] = useState(null)
  const [settingsFor, setSettingsFor] = useState(null)
  // A quote asked to show its (empty) source on the slide, to type one.
  const [sourceFor, setSourceFor] = useState(null)
  const closeMenu = useCallback(() => setMenu(null), [])
  const navigate = useNavigate()
  const transfer = useTransfer()

  /** A template: as saved in Templates, or new (from slides chosen in a service, or from nothing yet). */
  const loadTemplate = useCallback(async () => {
    const [{ core, renderer }, templates] = await Promise.all([loadShowCore(), listTemplates()])
    const found = params.templateId ? templates.find(template => template.id === params.templateId) : null
    if (params.templateId && !found) throw new Error('This template isn’t in Templates any more.')
    let made
    if (found) {
      made = templateProject(core, found)
      borrowAssets(syncId, Object.keys(made.assets), id => `community/service-documents/library/slides/${encodeURIComponent(found.id)}/assets/${encodeURIComponent(id)}`)
      setMeta({ title: found.title, autoStart: Boolean(found.autoStart) }); setSavedMeta({ title: found.title, autoStart: Boolean(found.autoStart) })
    } else {
      const base = from ? await serviceAsEdited(core, from) : templates[0] ? templateProject(core, templates[0]) : null
      if (!base) throw new Error('Open a service first, then build a template from + Add slide › Templates.')
      const ids = (search.get('slides') || '').split(',').filter(id => core.isReusableItem(base.items[id]))
      made = templateDraft(core, base, ids)
      if (from) shareAssets(from, syncId, Object.keys(made.assets))
      const first = ids.length && core.plannerSlides(made, made.channelIds[0]).find(row => row.cue)
      setMeta({ title: first?.title && first.title !== 'Quote / text' ? first.title : '', autoStart: false })
      if (ids.length) setMessage('These are copies of the chosen slides. Clear the words that change each week, such as the prayer: whatever is left empty starts empty each time the template is added.')
    }
    const project = prepareLoaded(core, regroupSermons(core, made))
    setShow({ core, renderer }); setSaved(project); setProject(project); setHistory([]); setFuture([])
    setAccess({ role: 'editor', planner: true, canShare: false })
  }, [params.templateId, from, syncId]) // eslint-disable-line react-hooks/exhaustive-deps

  const load = useCallback(async ({ keepDraft = true } = {}) => {
    if (building) return loadTemplate()
    const [{ core, renderer }, result] = await Promise.all([loadShowCore(), churchApi(`community/service-documents/${encodeURIComponent(syncId)}`)])
    const document = result.serviceDocument
    // Shared to look at or comment on, not to change: the view page is the place for that.
    if (result.access && result.access.role !== 'editor') { navigate(`/${encodeURIComponent(syncId)}/view`, { replace: true }); return }
    // A church server before sharing says nothing about access: planners edit, and nothing is shared.
    setAccess(result.access || { role: 'editor', planner: true, canShare: false })
    // A church server without comments answers "not found"; there are none to show then.
    readComments(syncId).then(found => setComments(found.comments), () => setComments([]))
    const server = prepareLoaded(core, core.parseHeritageServiceDocumentSource(document.documentSource, { requireCanonical: false }).project)
    const local = keepDraft ? readDraft(syncId) : null
    setShow({ core, renderer }); setEnvelope(document); setSaved(server); setConflict(false); setMerge(null); setHistory([]); setFuture([])
    if (local?.baseRevision === document.revision && local.project) { setProject(local.project); setMessage('Your unsaved changes on this device are back.') }
    else {
      // Changed elsewhere since: this device's unsaved changes are combined with it, slide by slide.
      const merged = local?.project && local.base ? mergeServices(core, local.base, local.project, server) : null
      if (merged) {
        setProject(merged.project)
        setMessage(merged.clashes.length ? '' : 'Your unsaved changes on this device are back, together with what was saved elsewhere since. Save to keep them.')
        if (merged.clashes.length) setMerge({ kind: 'load', base: local.base, mine: local.project, theirs: server, clashes: merged.clashes })
        return
      }
      if (local) setMessage('This service was changed elsewhere since your unsaved changes here, so it opens as saved.')
      writeDraft(syncId, null); setProject(server)
    }
  }, [syncId, navigate, building, loadTemplate])

  useEffect(() => { load().catch(reason => setLoadError(failureText(reason))) }, [load])
  useEffect(() => { if (show && mediaReady === null) listMedia().then(found => setMediaReady(Boolean(found)), () => setMediaReady(false)) }, [show, mediaReady])

  const core = show?.core
  const dirty = Boolean(project && saved && (project !== saved
    || (building && (!savedMeta || meta.title !== savedMeta.title || meta.autoStart !== savedMeta.autoStart))))
  // Saved on its own: what the header says about it.
  const saveState = conflict ? 'Not saved' : saveFailed ? 'Not saved yet: trying again' : saving || dirty ? 'Saving…' : 'Saved'
  // Unsaved changes stay on this device, with the version they started from (to combine them with changes saved elsewhere).
  useEffect(() => { if (!building && project && envelope && dirty) writeDraft(syncId, { baseRevision: envelope.revision, base: saved, project }) }, [building, project, envelope, dirty, syncId, saved])
  useEffect(() => {
    // Words still being typed are saved once the typing is left: closing first would lose them.
    const warn = event => { if (dirty || typing.current) { event.preventDefault(); event.returnValue = '' } }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  const rows = useMemo(() => core && project ? rowsFor(core, project, screen) : [], [core, project, screen])
  const slides = rows.filter(row => row.cue)
  const row = slides.find(item => item.id === selected) || slides[0] || null
  const section = place && project.items[place]?.kind === 'group' ? project.items[place] : null
  // The others editing: each person once (their latest window), where each is in this list, and the
  // slide each is on, marked in the list with their initials.
  const slideOf = person => {
    const at = person.place
    if (!at) return null
    return slides.find(item => item.id === at.rowId) || slides.find(item => item.itemId === at.itemId && (at.index == null || item.index === at.index))
      || slides.find(item => item.itemId === at.itemId) || null
  }
  const others = Object.values(people.reduce((found, person) => {
    if (!found[person.person] || found[person.person].at < person.at) found[person.person] = person
    return found
  }, {}))
  const nameOf = person => person.me ? 'You, in another window' : person.name || 'Someone'
  const whereIs = person => {
    const at = slideOf(person)
    return `${nameOf(person)}${at ? `, on slide ${at.number}` : ''}${person.place?.typing ? ', typing' : ''}`
  }
  const marks = new Map()
  for (const person of people) {
    const at = slideOf(person)
    if (!at) continue
    marks.set(at.id, [...(marks.get(at.id) || []), { tab: person.tab, name: nameOf(person), initials: initials(person.name), color: personColor(person.person),
      typing: Boolean(person.place?.typing), label: whereIs(person) }])
  }
  const goTo = person => { const at = slideOf(person); if (!at) return; if (person.place?.screen && project.channelIds.includes(person.place.screen)) setScreen(person.place.screen); setSelected(at.id); setPlace(null) }
  // Undo (or deleting it) can take the chosen section away.
  useEffect(() => { if (place && !section) setPlace(null) }, [place, section])
  // Back from building a template: the same slide is chosen, and Templates opens again.
  useEffect(() => {
    if (!project || !arrival.current) return
    const { add, at } = arrival.current
    arrival.current = null
    if (!add && !at) return
    if (at && project.items[at]?.kind === 'group') setPlace(at); else if (at) setSelected(at)
    if (add === 'templates') { setAdding('templates'); setMessage('') }
    setSearch({}, { replace: true })
  }, [project, setSearch])
  useEffect(() => { setExpanded(null); follow.current = null; setPart('body') }, [row?.id, screen])
  const bible = row && project.items[row.itemId]?.kind === 'bible'
  useEffect(() => {
    if (!bible || catalog) return
    churchApi('community/service-documents/library/bible-passage').then(setCatalog, () => setCatalog({ translations: [], books: [] }))
  }, [bible, catalog])
  const { fields, note, canvas } = useMemo(() => core && project && row ? slideFields(core, project, row, screen, { expanded, source: sourceFor === row.itemId }) : { fields: [], note: '' }, [core, project, row, screen, expanded, sourceFor])
  // Someone else typing on this slide: their words show as they type them, and a moment after, until
  // their save comes in. Not while words are typed here: drawing the slide again would end that.
  const drafts = useRef(new Map())
  const shownDraft = useRef(null)
  if (!typing.current) {
    const now = Date.now()
    for (const person of people) if (person.place?.draft) drafts.current.set(person.tab, { draft: person.place.draft, project, at: now })
    let found = null
    for (const [tab, kept] of drafts.current) {
      const still = people.some(person => person.tab === tab && person.place?.draft)
      if (!still && (kept.project !== project || now - kept.at > 3000)) { drafts.current.delete(tab); continue }
      if (!found && fields.some(field => field.key === kept.draft.key)) found = kept.draft
    }
    shownDraft.current = found
  }
  const theirWords = shownDraft.current
  // The slide's places are found by their words: where someone else's words show, by those.
  const placeFields = useMemo(() => theirWords ? fields.map(field => field.key === theirWords.key ? { ...field, value: theirWords.text, spans: theirWords.spans || [] } : field) : fields, [fields, theirWords])
  const theirKey = theirWords ? `${theirWords.key}\u0000${theirWords.text}\u0000${JSON.stringify(theirWords.spans || [])}` : ''
  // The slide as it is edited: its empty parts show their grey words, which never reach the screens.
  const deck = useMemo(() => {
    if (!core || !project) return null
    let shown = project
    if (theirWords) { try { shown = fields.find(field => field.key === theirWords.key).apply(project, theirWords.text, theirWords.spans || undefined) } catch { shown = project } }
    try { return deckFor(core, guidedProject(shown, row, screen, placeFields), syncId) } catch { return deckFor(core, project, syncId) }
  }, [core, project, row, screen, fields, placeFields, syncId, theirKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const deckIndex = row && deck ? deck.slides.findIndex(slide => slide.id === row.id) : -1
  const titleItem = row && project.items[row.itemId]?.sermonTemplate === 'title' ? project.items[row.itemId] : null
  const picture = titleItem ? titlePicture(titleItem, screen) : null

  // Typing on the slide: a click on a part of it turns that place into an editor holding the words
  // as written, with their formatting (an empty part starts empty, its grey words behind the caret);
  // leaving it writes them, Escape puts them back.
  useEffect(() => {
    if (!slideView?.surface?.isConnected) { setOnSlide(current => current.fields ? { fields: null, keys: current.keys } : current); return undefined }
    const matched = slidePlaces(slideView.surface, placeFields)
    const detach = [], starters = new Map()
    for (const [shownField, place] of matched) {
      // Typing starts from the words as saved here, also where someone else's words show.
      const field = fields.find(other => other.key === shownField.key) || shownField
      let editing = null, starting = false
      const guide = !field.value && Boolean(field.placeholder)
      place.classList.add('show-editable')
      place.classList.toggle('show-editable--guide', guide)
      place.closest('.native-outline-row')?.classList.toggle('show-edit__guide-row', guide)
      place.tabIndex = 0
      place.setAttribute('role', 'textbox')
      place.setAttribute('aria-label', guide ? `${field.label}, empty. Click to type.` : `${field.label}. Click to change.`)
      if (field.multiline) place.setAttribute('aria-multiline', 'true')
      const begin = () => {
        // Opening the editor focuses the place, which asks to begin again: once is enough.
        if (editing || starting) return
        if (parseFloat(getComputedStyle(place).fontSize) < 13) { place.blur(); setSheet(field); return }
        starting = true
        setPart(field.part || 'body')
        // New lines stay in view while typing; the slide fits them again afterwards.
        place.style.overflow = 'visible'
        if (place.parentElement) place.parentElement.style.overflow = 'visible'
        setTypingIn({ key: field.key, text: field.value, spans: field.spans || [] })
        editing = editInPlace(place, { core, text: field.value, spans: field.spans, placeholder: field.placeholder, multiline: field.multiline, canFormat: field.canFormat, onFormat: setFormatBar,
          onDraft: draft => setTypingIn({ key: field.key, text: draft.text, spans: draft.spans }),
          // Enter in an outline row goes on to the next row of its kind.
          onAdvance: field.part === 'row' ? () => { follow.current = { after: field } } : null,
          onCommit: (text, spans) => { editing = null; setTypingIn(null); commit.current(field, text, spans) },
          onCancel: () => { editing = null; setTypingIn(null); if (field.key.endsWith(`|row|${expanded}`)) setExpanded(null); setRedraw(value => value + 1) } })
        starting = false
      }
      starters.set(field.key, begin)
      place.addEventListener('focus', begin); place.addEventListener('click', begin)
      detach.push(() => { place.removeEventListener('focus', begin); place.removeEventListener('click', begin); editing?.finish(false) })
      // "+ A." under an earlier point opens a row for its first sub-point.
      const line = field.addSubpoint && place.closest('.native-outline-row')
      if (line) {
        const chip = document.createElement('button')
        chip.type = 'button'; chip.className = 'show-edit__chip'; chip.textContent = `+ ${field.addSubpoint.marker}`
        chip.setAttribute('aria-label', `Add sub-point ${field.addSubpoint.marker} under ${field.label.replace(/^Point /, '')}`)
        chip.addEventListener('click', event => { event.stopPropagation(); follow.current = { key: field.addSubpoint.key }; setExpanded(field.addSubpoint.id) })
        line.style.position = 'relative'
        line.append(chip)
        detach.push(() => chip.remove())
      }
    }
    setOnSlide({ fields, keys: new Set([...matched.keys()].map(field => field.key)) })
    // Typing goes on where it was asked to, now that the slide is drawn again.
    const wanted = follow.current
    if (wanted) {
      follow.current = null
      let key = wanted.key
      if (!key) {
        // After Enter: the next row of its kind under the same point, as in the workspace. A sub-point
        // row folded into a "+" opens first.
        const { index, kind, parentId } = wanted.after
        const lines = fields.filter(field => field.part === 'row')
        const next = lines.find(field => field.index > index && field.kind === kind && field.parentId === parentId)
        const folded = !next && kind === 'subpoint' && lines.find(field => field.addSubpoint?.parentId === parentId)?.addSubpoint
        if (next) key = next.key
        else if (folded) { follow.current = { key: folded.key }; setExpanded(folded.id) }
      }
      const start = key && starters.get(key)
      if (start) start()
    }
    return () => { for (const off of detach) off() }
  }, [slideView, fields, core, expanded]) // eslint-disable-line react-hooks/exhaustive-deps

  // Where someone else is typing on this slide: outlined in their color, with their name.
  const [theirPlaces, setTheirPlaces] = useState([])
  useEffect(() => {
    const surface = slideView?.surface, box = frame.current
    const typingHere = people.filter(person => person.place?.typing && person.place.field && fields.some(field => field.key === person.place.field))
    if (!surface?.isConnected || !box || !typingHere.length) { setTheirPlaces(current => current.length ? [] : current); return }
    const outer = box.getBoundingClientRect(), found = []
    for (const [field, node] of slidePlaces(surface, placeFields)) {
      for (const person of typingHere) {
        if (person.place.field !== field.key) continue
        const rect = node.getBoundingClientRect()
        found.push({ tab: person.tab, name: person.me ? 'You, in another window' : person.name || 'Someone', color: personColor(person.person),
          left: rect.left - outer.left, top: rect.top - outer.top, width: rect.width, height: rect.height })
      }
    }
    setTheirPlaces(found)
  }, [slideView, fields, placeFields, people])

  /** Every change goes through here: it must still make a valid service, or nothing changes. */
  const change = (make, { select, note = '' } = {}) => {
    try {
      // Sermon sections follow the slide order after every change, as in the workspace.
      const next = regroupSermons(core, make(project))
      core.compileServiceProject(next, { allowEmpty: true })
      remember(project, next)
      setProject(next); setError(''); setMessage(note)
      const nextSlides = rowsFor(core, next, screen).filter(item => item.cue)
      if (select) {
        const first = nextSlides.find(item => item.itemId === select || item.sectionItemId === select || item.parentId === select)
        if (first) setSelected(first.id)
      } else if (row && !nextSlides.some(item => item.id === row.id)) {
        // Changing a song's words can renumber its slides: stay on the same one.
        const same = nextSlides.find(item => item.itemId === row.itemId && item.index === row.index) || nextSlides[slides.indexOf(row)]
        if (same) setSelected(same.id)
      }
      return true
    } catch (reason) { setError(failureText(reason)); return false }
  }
  commit.current = (field, text, spans) => { if (!change(current => field.apply(current, text, spans))) setRedraw(value => value + 1) }

  /** A suggested change put into the service (it is saved with the next Save). */
  const putInSuggestion = comment => {
    const { suggestion } = comment
    const where = comment.screen || screen
    for (const candidate of rowsFor(core, project, where).filter(item => item.cue && item.itemId === comment.itemId)) {
      const field = slideFields(core, project, candidate, where).fields.find(found => found.key === suggestion.fieldKey)
      if (!field) continue
      if (field.value !== suggestion.before && !window.confirm('These words changed since the suggestion was made. Put the suggestion in anyway?')) return false
      if (where !== screen) setScreen(where)
      setSelected(candidate.id)
      return change(current => field.apply(current, suggestion.after), { note: 'Suggestion put in. Save to keep it.' })
    }
    setError('That part of the slide isn’t there any more, so the suggestion can’t be put in.')
    return false
  }
  /** A file from this device: where it goes is kept until it is chosen. */
  const pickFile = (kind, target) => {
    const input = kind === 'video' ? videoPicker.current : picker.current
    if (kind === 'video') videoFor.current = target; else pictureFor.current = target
    if (input) { input.value = ''; input.click() }
  }
  /** A picture for a slide (a title's, a picture slide's, a free-form slide's, or a new slide): from Media, or this device. */
  const choosePicture = target => {
    // A title's or picture slide's picture goes on every screen, or (to give each language its own) on one.
    const itemId = target?.title || target?.picture
    const placed = itemId ? { ...target, screen: target.screen || screen, scope: picturesAlike(project, itemId) ? 'all' : 'one' } : target
    if (!mediaReady) { pickFile('image', placed); return }
    const where = target?.title ? 'Behind the sermon title' : target?.picture ? `For slide ${row?.number}`
      : target === 'canvas' ? `On slide ${row?.number}, ${screenName(screen)} screen` : ''
    setPicking({ target: placed, kind: 'image', where })
  }
  const chooseVideo = target => { if (mediaReady) setPicking({ target, kind: 'video', where: target?.video ? `For slide ${row?.number}` : '' }); else pickFile('video', target) }

  /**
   * A picture or video from Media put where it was asked for: a new slide, behind a title, as a
   * picture slide's picture, a video slide's video, or on a free-form slide. A pair gives each
   * language its own (a title's other screens take theirs too).
   */
  const applyMedia = (target, item, { borrow = true } = {}) => {
    const { change: changeNow, project: now, where } = latestActions.current
    if (borrow) borrowAssets(syncId, [...new Set(Object.values(item.assets).map(record => record.id))], id => mediaPath(id))
    if (target === 'slide') {
      const made = addMediaSlide(core, now, item, where)
      if (changeNow(() => made.project, { select: made.id, note: item.kind === 'video' ? 'The video opens paused. On the Show page, Right or Space plays it.' : '' })) { setAdding(null); setPlace(null) }
    } else if (target?.title || target?.picture) {
      const itemId = target.title || target.picture, on = target.screen || screen
      const scope = target.scope || (picturesAlike(now, itemId) ? 'all' : 'one')
      changeNow(current => isPair(item) ? withMediaPair(core, current, itemId, item)
        : scope === 'one' ? withPictureOn(core, current, itemId, screensFollowing(current, on), mediaFor(current, item, on))
        : target.picture ? withPictureSlide(core, current, itemId, { altText: item.title, title: item.title || 'Picture' }, mediaFor(current, item, on))
        : withPictureOn(core, current, itemId, current.channelIds, mediaFor(current, item, on)))
    } else if (target?.video) {
      changeNow(current => withVideo(core, current, target.video, {}, mediaFor(current, item, screen)))
    } else if (target === 'canvas' && row) {
      const record = mediaFor(now, item, screen)
      const object = newCanvasObject('image', { assetId: record.id, altText: item.title || record.altText, frame: { x: 0.25, y: 0.15, width: 0.5, height: 0.7, rotation: 0 } })
      changeNow(current => withCanvas(core, current, row.itemId, screen, [...canvasObjects(current, row.itemId, screen), object], record))
    }
  }
  /**
   * Files from this device, uploaded to the church server and kept in Media. One goes where it was
   * asked for; several wait in Media to be picked. A video can take a while: it goes into the service as it is by then.
   */
  const uploadFiles = async (files, target) => {
    setUploading(true); setError('')
    try {
      const done = []
      for (const file of files) {
        const { asset, url } = await (file.type.startsWith('video/') ? uploadVideo(file) : uploadPicture(file))
        rememberAssetUrl(syncId, asset.id, url); rememberPreview(asset.id, url)
        await keepUpload(asset)
        done.push(asset)
      }
      setMediaVersion(value => value + 1)
      if (done.length === 1 && target) applyMedia(target, uploadedItem(done[0]), { borrow: false })
      else if (done.length > 1) setMessage(`${done.length} files are in Media now. Pick one to add it.`)
      return done
    } catch (reason) { setError(failureText(reason)); return [] } finally { setUploading(false) }
  }
  /** One change, for Undo: the service before and after it (`again`: the last change, carried further). */
  function remember(before, after, { again = false } = {}) {
    setHistory(list => again && list.length ? [...list.slice(0, -1), { before: list.at(-1).before, after }] : [...list.slice(-29), { before, after }])
    if (!again) setFuture([])
  }
  // A change taken back (or done again) where the service is now: when others' changes came in since,
  // only this change is undone, and theirs stay, even on the same words.
  const replay = (from, to) => project === from ? to : mergeServices(core, from, project, to, { prefer: 'mine' })?.project || null
  const undo = () => {
    const last = history.at(-1); if (!last) return
    const target = replay(last.after, last.before)
    setHistory(list => list.slice(0, -1))
    if (!target) { setMessage('That change can’t be undone now: the same slides were changed elsewhere since.'); return }
    setFuture(list => [{ before: target, after: project }, ...list].slice(0, 30)); setProject(target); setMessage('')
  }
  const redo = () => {
    const next = future[0]; if (!next) return
    const target = replay(next.before, next.after)
    setFuture(list => list.slice(1))
    if (!target) { setMessage('That change can’t be done again now: the same slides were changed elsewhere since.'); return }
    setHistory(list => [...list.slice(-29), { before: project, after: target }]); setProject(target); setMessage('')
  }

  /**
   * A new text size. Changed step by step, a Bible passage is laid out again from where the sizing
   * began, so its pages don't drift with each step, and one Undo puts the old layout back.
   */
  const resize = size => {
    if (!row) return
    const again = sizing.current?.after === project && sizing.current.itemId === row.itemId
    const base = again ? sizing.current.before : project
    try {
      const result = withTextSize(core, base, row.itemId, size)
      core.compileServiceProject(result.project, { allowEmpty: true })
      remember(project, result.project, { again })
      sizing.current = { itemId: row.itemId, before: base, after: result.project }
      setProject(result.project); setError('')
      if (!bible) { setMessage(''); return }
      setMessage(result.protectedPages ? 'Size changed. Pages whose words were changed here keep their breaks.' : 'Pages laid out again at this size; both languages keep the same verse breaks. Undo puts the old pages back.')
      const shown = rowsFor(core, result.project, screen).find(item => item.cue && item.itemId === result.selectedId)
      if (shown) setSelected(shown.id)
    } catch (reason) { setError(failureText(reason)) }
  }

  /** Waits on the church server (a translation, a song's layout); the service must not change meanwhile. */
  const fetching = async (work, note) => {
    setBusy(true); setError('')
    try { await work(); if (note) setMessage(note) } catch (reason) { setError(failureText(reason)) } finally { setBusy(false) }
  }
  const translate = translationId => {
    const target = row, before = project
    const scope = passageTranslation(core, project, target.itemId, screen)
    if (scope?.edited && !window.confirm('Words in this passage were changed for this service. Show the other translation’s words instead?')) return
    const name = catalog?.translations.find(edition => edition.id === translationId)?.name
    fetching(async () => {
      const next = await withTranslation(core, before, target.itemId, screen, translationId, name)
      if (latest.current !== before) throw new Error('The service changed while the translation was loading. Choose the translation again.')
      change(() => next, { note: 'This passage now shows that translation, with the same verses and pages. Undo puts the old words back.' })
    })
  }
  const latest = useRef(null)
  latest.current = project

  // ── Choosing slides in the list, and what is done to them (the workspace's own steps) ──
  const selection = useMemo(() => new Set(core && chosen.length ? core.selectedPlannerSlides(rows, chosen).map(item => item.id) : row ? [row.id] : []), [core, rows, chosen, row])
  const chosenIds = () => chosen.length && row && selection.has(row.id) ? chosen : row ? [row.id] : []
  // A slide shown some other way (added, Undo, a comment) is chosen alone.
  useEffect(() => { if (row && !selection.has(row.id)) { setChosen([row.id]); anchor.current = row.id } }, [row?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  /** A click in the list: one slide (a song's or section's title chooses all of it); Shift a range; Ctrl/⌘ one more. */
  const pickRow = (target, modifiers = {}) => {
    if (!target) return
    // A section's heading (clicked on its own) opens the section: its name, and adding to it.
    setPlace(!target.cue && target.kind === 'group' && !modifiers.shiftKey && !modifiers.ctrlKey && !modifiers.metaKey ? target.itemId : null)
    const ids = core.plannerClickSelection(rows, target, [...selection], modifiers, anchor.current || row?.id || target.id)
    const picked = core.selectedPlannerSlides(rows, ids)
    setChosen(ids)
    if (!modifiers.shiftKey) anchor.current = target.id
    const shown = picked.some(item => item.id === target.id) ? target : picked.at(-1)
    if (shown) setSelected(shown.id)
  }
  /** Duplicate, move or delete with the workspace's own steps; the slides it leaves are chosen after. */
  const runOnSlides = (make, removing = false) => {
    let result = null
    const done = change(current => { result = make(current); return removing ? withoutEmptiedGroups(core, current, result.project) : result.project })
    if (!done) return
    setSelected(result.activeId)
    setChosen(result.selectedIds.length ? result.selectedIds : result.activeId ? [result.activeId] : [])
    anchor.current = result.activeId
  }
  const removeSlides = ids => {
    const doomed = core.selectedPlannerSlides(rows, ids)
    const heading = ids.length === 1 && rows.find(item => item.id === ids[0] && !item.cue && item.kind === 'group')
    // An empty section has nothing to ask about.
    if (heading && !doomed.length) { change(current => withoutSection(core, current, heading.itemId), { note: 'The empty section is gone.' }); return }
    if (!doomed.length) return
    const [first] = doomed
    const whole = doomed.length > 1 && (first.sectionItemId || core.isSongTitleSlide(first)) && core.plannerClickSelection(rows, first).length === doomed.length
    const question = heading ? `Delete the section “${heading.title || 'Section'}” and its ${doomed.length === 1 ? 'slide' : `${doomed.length} slides`}?`
      : doomed.length === 1 ? 'Delete this slide?' : whole ? `Delete “${first.title || 'this part'}”, all ${doomed.length} slides?` : `Delete these ${doomed.length} slides?`
    if (window.confirm(`${question} Undo brings ${doomed.length === 1 ? 'it' : 'them'} back.`)) runOnSlides(current => core.changePlannerSelection(current, ids, 'delete'), true)
  }
  const openMenu = (target, x, y) => {
    const ids = selection.has(target.id) ? chosenIds() : core.plannerClickSelection(rows, target)
    if (!selection.has(target.id)) { setChosen(ids); if (target.cue) setSelected(target.id); anchor.current = target.id }
    if (!target.cue && target.kind === 'group') setPlace(target.itemId)
    setMenu({ row: target, ids, x, y })
  }
  /** Slides dragged in the list: the chosen ones, or the one (or whole song or section) the drag starts on. */
  const dragIds = target => {
    if (selection.has(target.id)) return chosenIds()
    const ids = core.plannerClickSelection(rows, target)
    setChosen(ids); anchor.current = target.id
    if (target.cue) setSelected(target.id)
    return ids
  }
  const dropSlides = (ids, target, after) => {
    // On a section's heading: into the section (its lower half), or just before it.
    if (!target.cue && target.kind === 'group') {
      const part = parts.find(item => item.row.id === target.id)
      if (ids.includes(target.id) || part?.within.some(id => ids.includes(id))) return
      runOnSlides(current => moveToPlace(core, current, ids, sectionPlace(current, target.itemId, after)))
      return
    }
    const destination = dropDestination(core, rows, ids, target, after)
    if (destination) runOnSlides(current => core.changePlannerSelection(current, ids, 'move', destination))
  }
  // Parts of the list: a long service (over 20 slides) opens only the part being edited, and any opened by hand.
  const parts = useMemo(() => listParts(rows), [rows])
  const activeHeads = useMemo(() => new Set(parts.find(part => part.row.id === (place || row?.id))?.within || []), [parts, place, row?.id])
  useEffect(() => { setClosed(current => [...activeHeads].some(id => current.has(id)) ? new Set([...current].filter(id => !activeHeads.has(id))) : current) }, [activeHeads])
  const long = slides.length > 20
  const isOpen = id => !closed.has(id) && (!long || opened.has(id) || activeHeads.has(id))
  const toggle = (id, open) => {
    setClosed(current => { const next = new Set(current); if (open) next.delete(id); else next.add(id); return next })
    setOpened(current => { const next = new Set(current); if (open) next.add(id); else next.delete(id); return next })
  }
  /** Keys on a slide in the list: arrows move (with Shift, choose a range), Ctrl/⌘+A chooses all, Delete deletes. */
  const listKeys = (target, event) => {
    const key = event.key
    if (key === 'ContextMenu' || (event.shiftKey && key === 'F10')) {
      event.preventDefault(); const box = event.currentTarget.getBoundingClientRect(); openMenu(target, box.left + 16, box.bottom)
    } else if ((event.metaKey || event.ctrlKey) && key.toLowerCase() === 'a') {
      event.preventDefault(); setChosen(slides.map(item => item.id))
    } else if (key === 'Delete' || key === 'Backspace') {
      event.preventDefault(); removeSlides(selection.has(target.id) ? chosenIds() : core.plannerClickSelection(rows, target))
    } else if (key === 'Escape' && row) {
      setChosen([row.id])
    } else if (key === 'ArrowUp' || key === 'ArrowDown') {
      const shown = parts.filter(part => part.within.every(isOpen)).map(part => part.row)
      const next = shown[shown.findIndex(item => item.id === target.id) + (key === 'ArrowDown' ? 1 : -1)]
      if (!next) return
      event.preventDefault()
      pickRow(next, { shiftKey: event.shiftKey })
      event.currentTarget.closest('ol')?.querySelector(`[data-row-id="${CSS.escape(next.id)}"]`)?.focus()
    }
  }
  /** On a phone the slide is above the list: a slide picked down the list comes into view. */
  const pickFromList = (target, modifiers) => {
    pickRow(target, modifiers)
    if (!modifiers.shiftKey && !modifiers.ctrlKey && !modifiers.metaKey && !matchMedia('(min-width: 1000px)').matches) frame.current?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }

  /** A template saved in Templates (in place of itself, if it was there); `leave` goes back to the service after. */
  const saveBuilt = async ({ leave = false } = {}) => {
    if (saving) return
    const title = meta.title.trim()
    const all = [...new Set(slides.map(item => item.itemId))]
    const ids = templateItems(core, project, rows, slides.map(item => item.id))
    if (!title) { setError('Name the template first.'); document.querySelector('.show-edit__template-name input')?.focus(); return }
    if (!ids.length) { setError('Add a slide to the template first.'); return }
    if (ids.length < all.length) { setError('Songs and Bible readings can’t be in a template: they come from their libraries. Delete them here, then save.'); return }
    if (!dirty) { if (leave) navigate(back); return }
    setSaving(true); setError('')
    try {
      await saveTemplate(core, project, ids, { id: templateId, title, autoStart: meta.autoStart })
      setSaved(project); setSavedMeta({ title, autoStart: meta.autoStart }); setMeta(current => ({ ...current, title }))
      if (leave) navigate(back); else setMessage(`Saved in Templates as “${title}”.`)
    } catch (reason) { setError(failureText(reason)) } finally { setSaving(false) }
  }
  const leaveBuilder = () => { if (!dirty || window.confirm('Leave without saving the template?')) navigate(back) }
  /** Off to build a template (a new one, from chosen slides, or one to change); its builder comes back here. */
  const buildTemplate = ({ templateId: which = null, itemIds = [] } = {}) => {
    const at = section ? section.id : row?.id
    const query = new URLSearchParams({ from: syncId, ...(at ? { at } : {}), ...(itemIds.length ? { slides: itemIds.join(',') } : {}) })
    navigate(`/templates/${which ? encodeURIComponent(which) : 'new'}?${query}`)
  }

  // The latest of what this page holds, for saves and others' saves that finish after it moved on.
  const live = useRef({})
  live.current = { core, project, saved, envelope, building }
  const ownRequests = useRef(new Set())
  const putService = (base, next, basis, kind) => {
    const requestId = uuid()
    ownRequests.current.add(requestId)
    return churchApi(`community/service-documents/${encodeURIComponent(syncId)}`, { method: 'PUT', body: {
      schemaVersion: 1, requestId, syncId, baseSyncVersion: base.syncVersion, baseRevision: base.revision,
      documentSource: documentSourceFor(core, next, basis), status: 'planning', saveKind: kind } })
  }
  const latestSaved = async () => {
    const document = (await churchApi(`community/service-documents/${encodeURIComponent(syncId)}`)).serviceDocument
    return { document, theirs: prepareLoaded(core, core.parseHeritageServiceDocumentSource(document.documentSource, { requireCanonical: false }).project) }
  }
  /**
   * The service is now saved as `now` (the church server's `document`), from `snapshot` here: what
   * was typed since stays, on top of it.
   */
  const settle = (document, now, snapshot) => {
    setEnvelope(document); setSaved(now)
    setProject(current => current === snapshot ? now : now === snapshot ? current : mergeServices(core, snapshot, current, now, { prefer: 'mine' })?.project || current)
    if (live.current.project === snapshot) writeDraft(syncId, null)
  }
  const savingNow = useRef(false)
  // An error shown because saving failed (cleared once a save works; others' errors stay).
  const saveError = useRef(false)
  const failSave = text => { saveError.current = true; setError(text) }
  /**
   * Save: on its own a moment after each change, or at once with Ctrl/⌘+S (`kind: 'manual'`). When
   * someone saved meanwhile, both are combined detail by detail; where both changed the same words,
   * theirs (saved first) stay, and mine can be put back with one click. `whole` keeps this version
   * over theirs, when the two can't be combined.
   */
  const save = async ({ kind = 'automatic', whole = false } = {}) => {
    if (building) return saveBuilt()
    const mine = live.current.project
    if (!mine || mine === live.current.saved || savingNow.current) return false
    savingNow.current = true; setSaving(true)
    let latest = null, kept = null
    try {
      for (let attempt = 0; attempt < 4; attempt++) {
        let base = live.current.envelope, basis = live.current.saved, next = mine
        if (latest) {
          base = latest.document; basis = latest.theirs
          if (!whole) {
            const merged = mergeServices(core, live.current.saved, mine, latest.theirs, { prefer: 'theirs' })
            if (!merged) { setMerge({ document: latest.document, theirs: latest.theirs, clashes: null }); setConflict(true); failSave('This service was changed elsewhere in a way that can’t be combined with your changes.'); return false }
            next = merged.project
            kept = merged.clashes.length ? { clashes: merged.clashes, theirs: merged.project,
              mine: mergeServices(core, live.current.saved, mine, latest.theirs, { prefer: 'mine' })?.project || null } : null
          }
        }
        try {
          const document = (await putService(base, next, basis, kind)).serviceDocument
          const server = prepareLoaded(core, core.parseHeritageServiceDocumentSource(document.documentSource, { requireCanonical: false }).project)
          // The church server's copy differs only in when it was saved: the one here stays, so the slide isn't drawn again.
          settle(document, sameService(server, next) ? next : server, mine)
          setMerge(null); setConflict(false); setSaveFailed(0)
          if (saveError.current) { saveError.current = false; setError('') }
          if (kept?.mine) setOverridden(kept)
          if (kind === 'manual') setMessage(latest ? 'Saved, together with the changes saved elsewhere meanwhile.' : 'Saved.')
          return true
        } catch (reason) {
          if (reason.status !== 412 && reason.status !== 409) throw reason
          // Someone else saved meanwhile: combining redraws the slide, so it waits while words are typed on it.
          if (!whole && typingOnSlide()) { pullWaiting.current = true; return false }
          latest = await latestSaved()
        }
      }
      throw new Error('This service keeps changing elsewhere. It is saved again in a moment.')
    } catch (reason) {
      setSaveFailed(count => count + 1)
      if (kind === 'manual') failSave(failureText(reason))
      return false
    } finally { savingNow.current = false; setSaving(false) }
  }
  /** Mine put back where someone else's save won on the same words. */
  const putMineBack = () => {
    const { theirs, mine } = overridden
    setOverridden(null)
    change(current => mergeServices(core, theirs, current, mine, { prefer: 'theirs' })?.project || current, { note: 'Your words are back.' })
  }
  /** This device's unsaved changes, opened after someone saved: whose to keep where both changed the same slide. */
  const resolveLoaded = prefer => {
    const merged = mergeServices(core, merge.base, merge.mine, merge.theirs, { prefer })
    if (merged) setProject(merged.project)
    setMerge(null)
    setMessage(prefer === 'mine' ? 'Your changes are back on those slides too.' : 'Those slides show what was saved elsewhere; your other changes are back.')
  }

  // Someone else's save, taken in as soon as it lands: combined with what is changed here and not
  // saved yet. While words are typed on the slide it waits (drawing the slide again would end the typing).
  const pulling = useRef(false)
  const pullWaiting = useRef(false)
  // Words being typed here, on the slide or under it (told by the editors themselves: a window in
  // the background may not say what has focus), or on a free-form slide.
  const typingOnSlide = () => Boolean(typing.current || document.activeElement?.closest?.('.show-canvas--typing'))
  const pull = async () => {
    const { core: ready, building: inBuilder } = live.current
    if (!ready || inBuilder) return
    if (pulling.current || savingNow.current || typingOnSlide()) { pullWaiting.current = true; return }
    pulling.current = true; pullWaiting.current = false
    try {
      const latest = await latestSaved()
      const { envelope: here, saved: was, project: current } = live.current
      if (!here || latest.document.revision === here.revision) return
      if (savingNow.current || typingOnSlide()) { pullWaiting.current = true; return }
      if (current === was) { setEnvelope(latest.document); setSaved(latest.theirs); setProject(latest.theirs); return }
      const merged = mergeServices(ready, was, current, latest.theirs, { prefer: 'theirs' })
      // Not combinable: this side's next save asks what to keep.
      if (!merged) return
      const mine = merged.clashes.length ? mergeServices(ready, was, current, latest.theirs, { prefer: 'mine' })?.project : null
      // Nothing of this side's left to save: the saved copy itself, so nothing is saved again.
      const combined = sameService(merged.project, latest.theirs) ? latest.theirs : merged.project
      setEnvelope(latest.document); setSaved(latest.theirs)
      setProject(now => now === current ? combined : mergeServices(ready, current, now, combined, { prefer: 'mine' })?.project || now)
      if (mine) setOverridden({ clashes: merged.clashes, theirs: merged.project, mine })
    } catch { pullWaiting.current = true } finally {
      pulling.current = false
      if (pullWaiting.current && !typingOnSlide()) setTimeout(() => pull(), 300)
    }
  }
  const pullRef = useRef(pull)
  pullRef.current = pull

  // Saved on its own a moment after a change (sooner while changes keep coming), more slowly after a failure.
  const dirtySince = useRef(0)
  useEffect(() => {
    if (building || !project || !saved || !envelope || project === saved || conflict) { dirtySince.current = 0; return undefined }
    dirtySince.current ||= Date.now()
    const wait = saveFailed ? Math.min(30_000, 2000 * 2 ** (saveFailed - 1)) : Math.min(1200, Math.max(0, dirtySince.current + 5000 - Date.now()))
    const timer = setTimeout(() => { if (!savingNow.current) save().then(done => { if (done) dirtySince.current = 0 }) }, wait)
    return () => clearTimeout(timer)
  }, [building, project, saved, envelope, conflict, saveFailed, saving]) // eslint-disable-line react-hooks/exhaustive-deps

  // Who else has it open, and their saves as they land.
  useEffect(() => {
    if (building || !show) return undefined
    const link = openEditing(syncId, {
      onPeople: setPeople,
      onStatus: setTogether,
      onSaved: notice => {
        if ([...ownRequests.current].some(id => String(notice.requestId || '').endsWith(id))) return
        if (notice.revision && notice.revision === live.current.envelope?.revision) return
        pullRef.current()
      },
    })
    room.current = link
    tellWhere()
    return () => { link.close(); room.current = null; setPeople([]) }
  }, [building, show, syncId]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { here.current = { row, screen }; tellWhere() }, [row?.id, screen]) // eslint-disable-line react-hooks/exhaustive-deps
  // Leaving the editor with changes not saved yet: they are saved on the way out (and stay on this device until then).
  const saveRef = useRef(save)
  saveRef.current = save
  useEffect(() => () => { if (live.current.project && live.current.project !== live.current.saved && !live.current.building) saveRef.current() }, [])
  // A church server that doesn't tell of others' saves: look for them now and then, and on coming back to the page.
  useEffect(() => {
    if (building || !show || together !== 'unavailable') return undefined
    const look = () => { if (document.visibilityState === 'visible') pullRef.current() }
    const timer = setInterval(look, 20_000)
    document.addEventListener('visibilitychange', look)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', look) }
  }, [building, show, together])
  // A save that waited while words were typed on the slide comes in once the typing is done.
  useEffect(() => {
    const done = () => setTimeout(() => { if (pullWaiting.current && !typingOnSlide()) pullRef.current() }, 150)
    document.addEventListener('focusout', done)
    return () => document.removeEventListener('focusout', done)
  }, [])

  // Ctrl/⌘+Z undoes and Shift+Ctrl/⌘+Z (or Ctrl+Y) redoes, except while typing, where they undo the typing;
  // Ctrl/⌘+S saves (finishing any typing first).
  const latestActions = useRef({})
  latestActions.current = { undo, redo, save, change, project, where: section ? section.id : row?.itemId || null }
  useEffect(() => {
    const keys = event => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return
      const key = event.key.toLowerCase(), focus = document.activeElement
      const typing = focus?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(focus?.tagName || '')
      if (key === 's') {
        event.preventDefault()
        if (typing) focus.blur()
        setTimeout(() => latestActions.current.save({ kind: 'manual' }), 50)
      } else if (!typing && !document.querySelector('.show-add, .show__sheet, [role="menu"]')) {
        if (key === 'z' && !event.shiftKey) { event.preventDefault(); latestActions.current.undo() }
        else if ((key === 'z' && event.shiftKey) || key === 'y') { event.preventDefault(); latestActions.current.redo() }
      }
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  }, [])

  const openComments = comments.filter(comment => !comment.parentId && comment.status === 'open').length
  const away = building ? <Link to={back}>{from ? '← Back to the service' : '← Services'}</Link> : <Link to={SHOW_HOME}>← Services</Link>
  if (loadError) return <div className="show show--message">{away}<p className="error" role="alert">{loadError}</p></div>
  if (!core || !project) return <div className="show show--message">{away}<p className="muted">{building ? 'Loading the template…' : 'Loading the service…'}</p></div>

  // Below the slide: only words the slide doesn't draw where they can be typed on (rare).
  const below = onSlide.fields === fields ? fields.filter(field => !field.hidden && !onSlide.keys.has(field.key)) : []
  const guides = onSlide.fields === fields && fields.some(field => onSlide.keys.has(field.key) && !field.value && field.placeholder)
  const hiddenTitle = fields.find(field => field.hidden && field.part === 'heading')
  const screens = <div className="show__screens" role="group" aria-label="Language">
    {project.channelIds.filter(id => id !== 'media').map(which => <button key={which} type="button" aria-pressed={screen === which} onClick={() => setScreen(which)} aria-label={screenName(which)}>
      <span className="show__long">{screenName(which)}</span><span className="show__short" aria-hidden="true">{SHORT_NAMES[which] || screenName(which)}</span></button>)}
  </div>
  return <div className={`show show-edit${building ? ' show-edit--template' : ''}`}>
    {building ? <header className="show__bar">
      <button type="button" className="show__back" aria-label={from ? 'Back to the service' : 'Back to services'} onClick={leaveBuilder}>‹</button>
      <div className="show-edit__template-name">
        <span className="show-edit__template-tag">Template</span>
        <input aria-label="Name in Templates" placeholder="Name it, such as Prayer of the week" value={meta.title} maxLength={200} onChange={event => setMeta(current => ({ ...current, title: event.target.value }))} />
        <small>{slides.length === 1 ? '1 slide' : `${slides.length} slides`} · {savedMeta ? dirty ? 'Not saved yet' : 'Saved' : 'Not in Templates yet'}</small>
      </div>
      <div className="show-edit__history">
        <button type="button" className="button show-edit__icon" onClick={undo} disabled={!history.length} aria-label="Undo" title="Undo (Ctrl+Z or ⌘Z)">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 14 4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" /></svg></button>
        <button type="button" className="button show-edit__icon" onClick={redo} disabled={!future.length} aria-label="Redo" title="Redo (Shift+Ctrl+Z or Shift+⌘Z)">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 14 5-5-5-5" /><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" /></svg></button>
      </div>
      <div className="show__bar-end">
        <label className="editor__check show-edit__auto"><input type="checkbox" checked={meta.autoStart} onChange={event => setMeta(current => ({ ...current, autoStart: event.target.checked }))} /> Start every new service with it</label>
        {screens}
        <button type="button" className="button" onClick={leaveBuilder}>Cancel</button>
        <button type="button" className="button button--primary" onClick={() => saveBuilt({ leave: true })} disabled={saving}>{saving ? 'Saving…' : 'Save template'}</button>
      </div>
    </header>
    : <header className="show__bar">
      <Link to={sermon ? '/sermons' : SHOW_HOME} className="show__back" aria-label={sermon ? 'Back to sermons' : 'Back to services'}>‹</Link>
      <div className="show__title"><strong>{project.title || 'Service'}</strong><small aria-live="polite">{saveState} · {slides.length} slides</small></div>
      {others.length > 0 && <div className="show-edit__people" role="group" aria-label="Also editing">
        {others.slice(0, 4).map(person => <button key={person.tab} type="button" className="show-edit__person" style={{ '--person': personColor(person.person) }}
          title={whereIs(person)} aria-label={whereIs(person)} onClick={() => goTo(person)}>{initials(person.name)}</button>)}
        {others.length > 4 && <span className="show-edit__person show-edit__person--more" title={others.slice(4).map(whereIs).join('\n')}>+{others.length - 4}</span>}
      </div>}
      <div className="show-edit__history">
        <button type="button" className="button show-edit__icon" onClick={undo} disabled={!history.length} aria-label="Undo" title="Undo (Ctrl+Z or ⌘Z)">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 14 4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" /></svg></button>
        <button type="button" className="button show-edit__icon" onClick={redo} disabled={!future.length} aria-label="Redo" title="Redo (Shift+Ctrl+Z or Shift+⌘Z)">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 14 5-5-5-5" /><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" /></svg></button>
      </div>
      <div className="show__bar-end">
        <Link className="button" to={servicePath(syncId)} onClick={async event => {
          if (!dirty) return
          event.preventDefault()
          if (await save({ kind: 'manual' }) || window.confirm('Go to Show without your latest changes? Screens show the saved service.')) navigate(servicePath(syncId))
        }}>Show</Link>
        {screens}
        {openComments > 0 && <button type="button" className="button show-edit__comments-button" aria-pressed={commentsOpen} onClick={() => setCommentsOpen(open => !open)}>
          {openComments} {openComments === 1 ? 'comment' : 'comments'}</button>}
        <RowMenu label="More for this service">
          {access?.canShare && <button type="button" role="menuitem" onClick={() => setSharing(true)}>Share…</button>}
          <button type="button" role="menuitem" onClick={() => setCommentsOpen(open => !open)}>{commentsOpen ? 'Hide comments' : 'Comments'}</button>
          <ExportItems onPick={(kind, label) => { if (!dirty || window.confirm('Export the saved service? Your unsaved changes aren’t in it.')) transfer.exportIt(syncId, kind, `${project.title || 'the service'} as ${label}`) }} />
        </RowMenu>
      </div>
    </header>}

    <main className="show-edit__stage">
      <aside className="show-edit__list" aria-label="Slides">
        <div className="show-edit__add-bar"><button type="button" className="button button--primary show-edit__add" onClick={() => setAdding('sermon')}>+ Add slide</button></div>
        <EditList parts={parts} rows={rows} marks={marks} active={place || row?.id} selection={selection} isOpen={isOpen} onToggle={toggle} onPick={pickFromList} onMenu={openMenu} onKeys={listKeys} dragIds={dragIds} onDrop={dropSlides} />
        {building ? <p className="muted show-edit__list-tip">A template is only these slides, in no service. Words left empty start empty each time it is added.</p>
          : slides.length > 1 && <p className="muted show-edit__list-tip">Drag to move{matchMedia('(pointer: coarse)').matches ? ' (by ⋮⋮)' : ''}. Shift or Ctrl/⌘ chooses several.</p>}
      </aside>
      <section className="show-edit__slide">
        {section ? <SectionPanel key={section.id} section={section} count={core.selectedPlannerSlides(rows, [section.id]).length} focus={fresh.current === section.id} onFocused={() => { fresh.current = null }}
          onRename={name => change(current => withSectionName(core, current, section.id, name))} onAdd={() => setAdding('sermon')}
          onRemove={() => change(current => withoutSection(core, current, section.id), { note: 'The divider is gone; its slides stay where they were.' })} />
        : row && deckIndex >= 0 ? <div className="show-edit__frame" ref={frame}>
          <SlideView key={redraw} show={show} deck={deck} index={deckIndex} screen={screen} animate={false} onView={setSlideView} />
          {titleItem && !picture && <>
            <div className="show-edit__picture-area" aria-hidden="true" />
            <button type="button" className="show-edit__picture" disabled={uploading} onClick={() => choosePicture({ title: row.itemId, screen })}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9h.01" /></svg>
              <span>{uploading ? 'Uploading…' : 'Choose a picture'}</span></button>
          </>}
          {theirPlaces.map(their => <div key={their.tab} className="show-edit__their" aria-hidden="true"
            style={{ left: their.left, top: their.top, width: their.width, height: their.height, '--person': their.color }}><span>{their.name}</span></div>)}
          {canvas && <CanvasEditor core={core} project={project} itemId={row.itemId} screen={screen} surface={slideView?.surface} busy={uploading} tools={canvasTools} onFormat={setFormatBar}
            onPicture={() => choosePicture('canvas')}
            onChange={(objects, options = {}) => { if (options.redraw) setRedraw(value => value + 1); else if (!change(current => withCanvas(core, current, row.itemId, screen, objects))) setRedraw(value => value + 1) }} />}
        </div> : <div className="show-slide show-edit__empty"><p>{building ? 'This template has no slides yet. Add the first one: a sermon title, a verse, a picture…' : 'This service has no slides yet. Add the first one.'}</p></div>}
        <input ref={picker} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={event => { const file = event.target.files?.[0]; if (file) uploadFiles([file], pictureFor.current) }} />
        <input ref={videoPicker} type="file" accept="video/mp4,video/webm,.mp4,.webm" hidden onChange={event => { const file = event.target.files?.[0]; if (file) uploadFiles([file], videoFor.current || 'slide') }} />
        {row && !section && <div className="show-edit__step" role="group" aria-label="Step through the slides">
          <button type="button" className="button show-edit__icon" aria-label="Previous slide" disabled={slides.indexOf(row) <= 0} onClick={() => pickRow(slides[slides.indexOf(row) - 1])}>‹</button>
          <span><strong>{row.number}</strong> of {slides.length}</span>
          <button type="button" className="button show-edit__icon" aria-label="Next slide" disabled={slides.indexOf(row) >= slides.length - 1} onClick={() => pickRow(slides[slides.indexOf(row) + 1])}>›</button>
        </div>}
        {row && !section && marks.get(row.id) && <p className="show-edit__here-line">{marks.get(row.id).map(mark => <span key={mark.tab} className="show-edit__here" style={{ '--person': mark.color }}>
          {mark.typing ? `${mark.name} ${mark.name.startsWith('You') ? 'are' : 'is'} typing here` : `${mark.name} ${mark.name.startsWith('You') ? 'are' : 'is'} on this slide`}</span>)}</p>}
        {row && !section && deckIndex >= 0 && <SlideBar core={core} project={project} rows={rows} row={row} screen={screen} part={part} setPart={setPart} picture={picture} uploading={uploading} busy={busy}
          hiddenTitle={hiddenTitle} catalog={catalog} onChange={change} onResize={resize} onTranslate={translate} onChoosePicture={choosePicture} onChooseVideo={chooseVideo} menuOpen={Boolean(menu)}
          onMenu={box => openMenu(row, box.left, box.bottom + 4)}
          onSource={sourceFor === row.itemId ? null : () => { follow.current = { key: `${row.itemId}|${screen}|credit` }; setSourceFor(row.itemId) }}
          onRemember={layout => fetching(() => rememberSongLayout(layout), 'This song’s size and alignment are saved in the song library for the next services it is added to.')} />}
        {canvas && !section && <div className="show-edit__canvas-tools" ref={setCanvasTools} />}
        {message && <p className="show-edit__message" role="status">{message}</p>}
        {error && <div className="error show-edit__error" role="alert"><p>{error}</p>
          {merge && !merge.kind && <MergeChoice merge={merge} saving={saving} onSave={() => save({ kind: 'manual', whole: true })} />}
          {conflict && <button type="button" className="button" onClick={() => { writeDraft(syncId, null); load({ keepDraft: false }).then(() => setMessage('The latest saved version is open. Your changes here were set aside.')) }}>Open the latest version (set mine aside)</button>}
        </div>}
        {overridden && <div className="show-edit__merge" role="status">
          <p>{overridden.clashes.map(clash => clash.title).join(', ')} {overridden.clashes.length === 1 ? 'was' : 'were'} changed elsewhere at the same moment as here. Those changes are kept.</p>
          <div className="editor__actions"><button type="button" className="button" onClick={putMineBack}>Use mine instead</button>
            <button type="button" className="button" onClick={() => setOverridden(null)}>OK</button></div>
        </div>}
        {merge?.kind === 'load' && <div className="show-edit__merge" role="status">
          <p>This service was saved elsewhere since your unsaved changes on this device. They’re back, combined with it, except where both changed the same thing:</p>
          <MergeChoice merge={merge} onSave={prefer => resolveLoaded(prefer)} loaded />
        </div>}
        {commentsOpen && <Comments syncId={syncId} role="editor" comments={comments} onChange={setComments} slideTitle={row?.title}
          current={row ? { itemId: row.itemId, screen, fields: [] } : null} onAccept={putInSuggestion}
          onPick={comment => { if (comment.screen && comment.screen !== screen) setScreen(comment.screen); const target = rowsFor(core, project, comment.screen || screen).find(item => item.cue && item.itemId === comment.itemId); if (target) setSelected(target.id) }} />}
        {row && !section && <div className="show-edit__fields">
          {onSlide.keys.size > 0 && <p className="muted show-edit__tip">{matchMedia('(pointer: coarse)').matches ? 'Tap' : 'Click'} {guides ? 'a part of the slide to type in it' : 'the words on the slide to change them'}{fields.some(field => field.canFormat && onSlide.keys.has(field.key)) ? '; select words to make them bold, colored or highlighted' : ''}.{guides ? ' Grey words and dashed outlines never show on the screens.' : ''}{fields.some(field => field.part === 'row') ? ' Enter goes to the next point.' : ''}{row.kind === 'bible' ? ' Bible words changed here change only this service.' : ''}</p>}
          {below.map(field => <TextField key={field.key} field={field} onCommit={text => change(current => field.apply(current, text))} onTyping={setTypingIn} />)}
          {note && <p className="muted">{note}</p>}
        </div>}
      </section>
      <button type="button" className="button button--primary show-edit__fab" onClick={() => setAdding('sermon')} aria-label="Add a slide">+ Add</button>
    </main>

    {sheet && <WordsSheet core={core} field={sheet} onFormat={setFormatBar} onDone={(text, spans) => { setSheet(null); commit.current(sheet, text, spans) }} onCancel={() => { setSheet(null); setRedraw(value => value + 1) }} />}
    {menu && <SlideMenu core={core} project={project} rows={rows} slides={slides} screen={screen} menu={menu} onClose={closeMenu}
      onDuplicate={() => runOnSlides(current => duplicateSlides(core, current, menu.ids))}
      onMoveTo={number => runOnSlides(current => moveSlidesTo(core, current, menu.ids, number))}
      onMoveToAsk={() => setMoveFor(menu)}
      onCue={action => action === 'start' ? setCueFor(menu.row) : change(current => setTranslationCue(core, current, menu.row, action))}
      onRestore={() => change(current => restorePassage(core, current, menu.row, screen), { note: 'The edition’s own words are back. Save to keep it.' })}
      onDelete={() => removeSlides(menu.ids)}
      onKeep={building ? null : () => buildTemplate({ itemIds: templateItems(core, project, rows, menu.ids) })} onSettings={() => setSettingsFor(menu.row)} onOpenSection={id => { setPlace(id); fresh.current = id }}
      onAddInto={id => { setPlace(id); setAdding('sermon') }}
      onUngroup={id => change(current => withoutSection(core, current, id), { note: 'The divider is gone; its slides stay where they were.' })} />}
    {cueFor && <TranslationCueSheet row={cueFor} core={core} onClose={() => setCueFor(null)}
      onSave={settings => { if (change(current => setTranslationCue(core, current, cueFor, 'start', settings), { note: 'Translation starts at this slide. Save to keep it.' })) setCueFor(null) }} />}
    {settingsFor && project.items[settingsFor.itemId] && <SettingsSheet project={project} row={settingsFor} onClose={() => setSettingsFor(null)}
      onSave={values => { if (!Object.keys(values).length || change(current => withSlideSettings(core, current, settingsFor, values), { note: 'Slide settings changed. Save to keep them.' })) setSettingsFor(null) }} />}
    {moveFor && <MoveSheet menu={moveFor} total={slides.length} onClose={() => setMoveFor(null)}
      onMove={number => { setMoveFor(null); runOnSlides(current => moveSlidesTo(core, current, moveFor.ids, number)) }} />}
    <FormatBar state={formatBar} />
    {transfer.panel}
    {picking && <MediaPicker kind={picking.kind} where={picking.where} screen={screen}
      scope={project.channelIds.filter(id => id !== 'media').length > 1 ? picking.target?.scope : null} screenLabel={screenName(picking.target?.screen || screen)}
      onScope={scope => setPicking(current => ({ ...current, target: { ...current.target, scope } }))} busy={uploading} uploading={uploading} manage={access?.planner !== false} version={mediaVersion}
      onPick={item => { const { target } = picking; setPicking(null); applyMedia(target, item) }}
      onFiles={files => { const { target } = picking; uploadFiles(files, files.length === 1 ? target : null).then(done => { if (done.length === 1) setPicking(null) }) }}
      onClose={() => setPicking(null)} />}
    {sharing && <ShareDialog syncId={syncId} title={project.title} planner={Boolean(access?.planner)} onClose={() => setSharing(false)} />}
    {adding && <AddSheet core={core} show={show} project={project} syncId={syncId} screen={screen} kind={adding} setKind={setAdding} selectedId={section ? section.id : row?.itemId || null}
      where={section ? `At the end of “${section.title || 'Section'}”` : row ? `After ${row.number} · ${row.title || row.kind}` : ''}
      chosenIds={!section && selection.size > 1 ? chosenIds() : []} current={!section && row ? { itemId: row.itemId, title: row.title, number: row.number } : null}
      building={building} manage={access?.planner !== false} onBuild={template => buildTemplate({ templateId: template?.id })}
      busyMedia={uploading} mediaReady={mediaReady} mediaVersion={mediaVersion} onMedia={item => applyMedia('slide', item)} onFiles={files => uploadFiles(files, files.length === 1 ? 'slide' : null)}
      onPicture={file => { if (file) uploadFiles([file], 'slide'); else pickFile('image', 'slide') }}
      onVideo={file => { if (file) uploadFiles([file], 'slide'); else pickFile('video', 'slide') }} onAdded={(made, note, kind) => {
      // A prepared sermon comes as its preacher laid it out; anything else new is laid out as the workspace does.
      const prepared = kind === 'prepared' ? made.project : prepareAdded(core, project, made.project)
      if (!change(() => prepared, { select: made.id, note })) return
      setAdding(null)
      setPlace(kind === 'section' ? made.id : null)
      if (kind === 'section') fresh.current = made.id
      // A sermon title starts with its picture: the picker opens at once (Cancel leaves the slide's own "Choose a picture").
      if (kind === 'title') choosePicture({ title: made.id, screen })
    }} onError={setError} onClose={() => setAdding(null)} />}
  </div>
}

/** What both changed differently, and whose to keep for it; or, when they can't be combined, mine over theirs. */
function MergeChoice({ merge, saving, loaded = false, onSave }) {
  if (!merge.clashes) return <div className="show-edit__merge-choice">
    <p>Your changes and theirs can’t be combined slide by slide.</p>
    <button type="button" className="button" disabled={saving} onClick={() => onSave(null, true)}>Keep my version (it replaces theirs)</button>
  </div>
  const these = merge.clashes.length === 1 ? 'it' : 'these'
  return <div className="show-edit__merge-choice">
    {!loaded && <p>Everything else is combined. Both of you changed:</p>}
    <ul>{merge.clashes.map(clash => <li key={clash.id}>{clash.title}{clash.removed === 'mine' ? ' (you deleted it)' : clash.removed === 'theirs' ? ' (deleted elsewhere)' : ''}</li>)}</ul>
    <div className="editor__actions">
      <button type="button" className="button button--primary" disabled={saving} onClick={() => onSave('mine')}>{loaded ? `Use mine for ${these}` : `Keep mine for ${these} and save`}</button>
      <button type="button" className="button" disabled={saving} onClick={() => onSave('theirs')}>{loaded ? `Keep the saved ${merge.clashes.length === 1 ? 'one' : 'ones'}` : `Keep theirs for ${these} and save`}</button>
    </div>
  </div>
}

/** A slide's words, large enough to type (and format) on a phone. */
function WordsSheet({ core, field, onFormat, onDone, onCancel }) {
  const box = useRef(null)
  const editor = useRef(null)
  useEffect(() => {
    editor.current = editInPlace(box.current, { core, text: field.value, spans: field.spans, placeholder: field.placeholder, multiline: field.multiline, canFormat: field.canFormat, commitOnBlur: false,
      onFormat, onCommit: onDone, onCancel })
    return () => editor.current?.finish(false)
    // The sheet is made again for each field, so this runs once per field.
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const keep = event => event.preventDefault()
  return <div className="show__sheet show-edit__words" role="dialog" aria-label={field.label}>
    <div className="show__sheet-head"><strong>{field.label}</strong>
      <span className="editor__actions"><button type="button" className="button" onPointerDown={keep} onMouseDown={keep} onClick={() => editor.current.finish(false)}>Cancel</button>
        <button type="button" className="button button--primary" onPointerDown={keep} onMouseDown={keep} onClick={() => editor.current.finish(true)}>Done</button></span></div>
    <div ref={box} className={`show-edit__rich${field.multiline ? ' show-edit__rich--lines' : ''}`} role="textbox" aria-multiline={field.multiline} aria-label={field.label} />
    {field.canFormat && <p className="muted">Select words to make them bold, colored or highlighted.</p>}
  </div>
}

/** Words the slide doesn't draw where they can be typed on: typed here, written when you pause or leave. */
function TextField({ field, onCommit, onTyping = () => {} }) {
  const [text, setText] = useState(field.value)
  const timer = useRef(null)
  const last = useRef(field.value)
  const input = useRef(null)
  // Undo, another language or a saved copy changes the slide: show it, unless this field is being typed in.
  useEffect(() => {
    if (document.activeElement === input.current || field.value === last.current) return
    last.current = field.value; setText(field.value)
  }, [field.value])
  const commit = value => { clearTimeout(timer.current); if (value === last.current) return; last.current = value; onCommit(value) }
  useEffect(() => () => clearTimeout(timer.current), [])
  // While typed in, the others are told (and changes saved elsewhere wait until it is left).
  const props = { ref: input, value: text, placeholder: field.placeholder || '', onFocus: () => onTyping({ key: field.key, text, spans: [] }),
    onBlur: () => { commit(text); onTyping(null) },
    onChange: event => { const value = event.target.value; setText(value); onTyping({ key: field.key, text: value, spans: [] }); clearTimeout(timer.current); timer.current = setTimeout(() => commit(value), 700) } }
  return <label className="field">
    <span>{field.label}</span>
    {field.multiline ? <textarea rows={Math.min(8, Math.max(3, text.split('\n').length + 1))} {...props} /> : <input {...props} />}
  </label>
}

const ALIGN_ICONS = { left: 'M4 6h16M4 10h10M4 14h16M4 18h10', center: 'M4 6h16M7 10h10M4 14h16M7 18h10', right: 'M4 6h16M10 10h10M4 14h16M10 18h10' }
const PART_NAMES = { bodyAlign: 'Text', titleAlign: 'Heading', creditAlign: 'Source' }
const PICTURE_FITS = [['fit', 'Whole picture'], ['fill', 'Fill the screen'], ['stretch', 'Stretch']]
const VIDEO_FITS = [['fit', 'Whole video'], ['fill', 'Fill the screen'], ['stretch', 'Stretch']]
const PictureIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9h.01" /></svg>

/**
 * Under the slide: what can be set for the kind of slide shown, in one row. Alignment and size
 * apply to the part last typed in (or chosen here).
 */
function SlideBar({ core, project, rows, row, screen, part, setPart, picture, uploading, busy, hiddenTitle, catalog, menuOpen, onChange, onResize, onTranslate, onChoosePicture, onChooseVideo, onRemember, onMenu, onSource }) {
  const item = project.items[row.itemId]
  const layout = hasTextLayout(project, row) ? textLayout(core, project, row, screen) : null
  const role = layout?.parts.includes(ALIGN_ROLES[part]) ? ALIGN_ROLES[part] : 'bodyAlign'
  // Main points, quotes and the verses in a sermon can show the sermon's title or another point as their heading.
  const heading = (item.kind === 'sermon' && ['point', 'quote'].includes(item.sermonTemplate)) || item.kind === 'bible' ? headingChoice(core, project, row.itemId, screen) : null
  const song = songLanguages(core, project, row)
  const library = item.kind === 'song' ? songLayout(project, rows, row.itemId) : null
  const passage = item.kind === 'bible' ? passageTranslation(core, project, row.itemId, screen) : null
  const look = readingLook(project, row.itemId)
  const editions = (catalog?.translations || []).filter(edition => !edition.language || edition.language === (screen === 'russian' ? 'ru' : 'en'))
  const title = item.sermonTemplate === 'title' ? { showText: true, darkenBackground: true, ...item.sermonPresentation } : null
  const set = make => onChange(current => make(current))
  const pieces = []
  if (title) pieces.push(<div key="title" className="show-edit__bar-group">
    <button type="button" className="button" disabled={uploading} onClick={() => onChoosePicture({ title: row.itemId, screen })}><PictureIcon />{uploading ? 'Uploading…' : picture ? 'Change picture' : 'Choose picture'}</button>
    {picture && <button type="button" className="button" disabled={uploading} onClick={() => set(current => withTitlePicture(core, current, row.itemId, screen, null))}>Remove picture</button>}
    <label className="editor__check"><input type="checkbox" checked={title.showText} onChange={event => set(current => withTitleLook(current, row.itemId, { showText: event.target.checked }))} /> Show the title</label>
    <label className="editor__check"><input type="checkbox" checked={title.darkenBackground} disabled={!picture} onChange={event => set(current => withTitleLook(current, row.itemId, { darkenBackground: event.target.checked }))} /> Darken the picture</label>
  </div>)
  if (onSource && item.sermonTemplate === 'quote' && !item.quoteSourcesByChannel?.[screen]?.trim()) pieces.push(<button key="source" type="button" className="button" onClick={onSource}
    aria-label="Add a source (bottom right of the slide)">+ Source</button>)
  if (heading) pieces.push(<label key="heading" className="show-edit__bar-pick"><span>Heading</span>
    <select aria-label="Heading on this slide" value={heading.value} onChange={event => set(current => withHeadingChoice(core, current, row.itemId, event.target.value))}>
      {heading.options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>)
  if (song) pieces.push(<div key="song" className="show-edit__bar-group">
    <span className="show-edit__bar-label" id="song-lyrics">Lyrics</span>
    <div className="show-edit__seg" role="group" aria-labelledby="song-lyrics">
      {[['both', 'Both'], ['english', 'English'], ['russian', 'Русский']].map(([id, label]) => <button key={id} type="button" aria-pressed={song.audience === id} disabled={!song.can[id]}
        onClick={() => set(current => withSongAudience(core, current, row.itemId, id))}>{label}</button>)}</div>
    {song.first && <label className="show-edit__bar-pick"><span>First on this slide</span>
      <select aria-label="First language on this slide" value={song.first.value} onChange={event => set(current => withSlideLanguage(core, current, row, event.target.value))}>
        <option value="">As the song · {screenName(song.first.song)}</option>
        {song.first.options.map(id => <option key={id} value={id}>{screenName(id)}</option>)}</select></label>}
    {song.titleTranslation && <label className="editor__check"><input type="checkbox" checked={song.titleTranslation.on} disabled={!song.titleTranslation.can}
      onChange={event => set(current => withTitleTranslation(core, current, row.itemId, event.target.checked))} /> Second language under the title</label>}
  </div>)
  if (passage) pieces.push(<div key="passage" className="show-edit__bar-group">
    <label className="show-edit__bar-pick"><span>Translation</span>
      <select aria-label="Bible translation" value={passage.value} disabled={busy || !catalog} onChange={event => onTranslate(event.target.value)}>
        {!passage.value && <option value="" disabled>Different on each page</option>}
        {passage.value && !editions.some(edition => edition.id === passage.value) && <option value={passage.value}>{passage.value}</option>}
        {editions.map(edition => <option key={edition.id} value={edition.id}>{edition.name || edition.id}</option>)}</select></label>
    {passageEdited(project, row, screen) && <button type="button" className="button" onClick={() => onChange(current => restorePassage(core, current, row, screen), { note: 'The edition’s own words are back. Save to keep it.' })}>Restore the original words</button>}
  </div>)
  if (item.kind === 'picture') pieces.push(<div key="picture" className="show-edit__bar-group">
    <button type="button" className="button" disabled={uploading} onClick={() => onChoosePicture({ picture: row.itemId })}><PictureIcon />{uploading ? 'Uploading…' : 'Change picture'}</button>
    <span className="show-edit__bar-label" id="picture-fit">Fit</span>
    <div className="show-edit__seg" role="group" aria-labelledby="picture-fit">
      {PICTURE_FITS.map(([id, label]) => <button key={id} type="button" aria-pressed={(item.fit || 'fit') === id} onClick={() => set(current => withPictureSlide(core, current, row.itemId, { fit: id }))}>{label}</button>)}</div>
    <DescriptionField key={row.itemId} value={item.altText || ''} onCommit={text => set(current => withPictureSlide(core, current, row.itemId, { altText: text }))} />
  </div>)
  if (item.kind === 'video') pieces.push(<div key="video" className="show-edit__bar-group">
    <button type="button" className="button" disabled={uploading} onClick={() => onChooseVideo({ video: row.itemId })}>{uploading ? 'Uploading…' : 'Change video'}</button>
    <span className="show-edit__bar-label" id="video-fit">Fit</span>
    <div className="show-edit__seg" role="group" aria-labelledby="video-fit">
      {VIDEO_FITS.map(([id, label]) => <button key={id} type="button" aria-pressed={(item.fit || 'fit') === id} onClick={() => set(current => withVideo(core, current, row.itemId, { fit: id }))}>{label}</button>)}</div>
    <label className="show-edit__bar-pick"><span>Sound</span>
      <select aria-label="Screen that plays the sound" value={item.audioChannelId} onChange={event => set(current => withVideo(core, current, row.itemId, { audioChannelId: event.target.value }))}>
        {item.channelIds.map(id => <option key={id} value={id}>{screenName(id)}</option>)}</select></label>
    <span className="show-edit__bar-label">Shows on</span>
    {project.channelIds.map(id => <label key={id} className="editor__check"><input type="checkbox" checked={item.channelIds.includes(id)} disabled={id === item.audioChannelId}
      onChange={event => set(current => withVideo(core, current, row.itemId, { channelIds: event.target.checked ? [...item.channelIds, id] : item.channelIds.filter(other => other !== id) }))} /> {screenName(id)}</label>)}
  </div>)
  if (item.kind === 'blank') pieces.push(<div key="blank" className="show-edit__bar-group" role="group" aria-label="Screens this slide makes black">
    <span className="show-edit__bar-label">Makes black</span>
    {project.channelIds.map(id => <label key={id} className="editor__check"><input type="checkbox" checked={item.channelIds.includes(id)} disabled={item.channelIds.length === 1 && item.channelIds.includes(id)}
      onChange={event => set(current => withBlankScreens(core, current, row.itemId, event.target.checked ? [...item.channelIds, id] : item.channelIds.filter(other => other !== id)))} /> {screenName(id)}</label>)}
  </div>)
  if (look) pieces.push(<label key="look" className="show-edit__bar-pick"><span>Look</span>
    <select aria-label="Look of the reading title" value={look} onChange={event => set(current => withReadingLook(core, current, row.itemId, event.target.value))}>
      <option value="centered">Centered title</option><option value="pre-sermon">Before the sermon (passage, edition, topic)</option></select></label>)
  if (item.sermonTemplate === 'other' && project.channelIds.length > 1) pieces.push(<button key="copy" type="button" className="button"
    onClick={() => { if (window.confirm('Lay out every other screen as this one? Their own text, pictures and shapes on this slide are replaced.')) onChange(current => withCanvasEverywhere(core, current, row.itemId, screen), { note: 'Every screen has this layout now. Type each language’s words on its own screen.' }) }}>Same on every screen</button>)
  if (layout) pieces.push(<div key="layout" className="show-edit__bar-group">
    {layout.parts.length > 1 ? <label className="show-edit__bar-pick show-edit__bar-part"><span>Align</span>
      <select aria-label="Part to align" value={role} onChange={event => setPart(Object.keys(ALIGN_ROLES).find(key => ALIGN_ROLES[key] === event.target.value))}>
        {layout.parts.map(id => <option key={id} value={id}>{PART_NAMES[id]}</option>)}</select></label>
      : <span className="show-edit__bar-label">Align</span>}
    <div className="show-edit__seg" role="group" aria-label={`Align the ${PART_NAMES[role].toLowerCase()}`}>
      {['left', 'center', 'right'].map(align => <button key={align} type="button" aria-label={`Align ${align}`} aria-pressed={layout[role] === align}
        onClick={() => set(current => withAlignment(core, current, row.itemId, role, align))}><svg viewBox="0 0 24 24" aria-hidden="true"><path d={ALIGN_ICONS[align]} /></svg></button>)}</div>
    {layout.sized && <SizeControl key={`${row.itemId}|${layout.size}`} value={layout.size} label={item.kind === 'song' ? 'Size of the song’s words' : item.kind === 'bible' ? 'Size of the passage' : 'Text size'} onChange={onResize} />}
    {library && layout.sized && <button type="button" className="button" disabled={busy} onClick={() => onRemember(songLayout(project, rows, row.itemId))}>Remember for this song</button>}
  </div>)
  if (hiddenTitle) pieces.push(<TextField key={hiddenTitle.key} field={{ ...hiddenTitle, label: 'Sermon title (not shown on this slide; the points after it use it as their heading)' }}
    onCommit={text => onChange(current => hiddenTitle.apply(current, text))} />)
  return <div className="show-edit__bar" role="group" aria-label="Settings for this slide">{pieces}
    <button type="button" className="button show-menu__button show-edit__more" aria-haspopup="menu" aria-expanded={menuOpen} aria-label="More for this slide" title="More for this slide: duplicate, move, translation, delete"
      onClick={event => onMenu(event.currentTarget.getBoundingClientRect())}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.9" /><circle cx="12" cy="12" r="1.9" /><circle cx="19" cy="12" r="1.9" /></svg></button>
  </div>
}

/** Smaller and larger text, or a size typed in (written on Enter or when leaving the box). */
function SizeControl({ value, label, onChange }) {
  const [text, setText] = useState(String(value))
  const commit = typed => { const size = Number(typed); if (Number.isFinite(size) && size > 0 && Math.round(size) !== value) onChange(size); else setText(String(value)) }
  return <div className="show-edit__seg show-edit__size" role="group" aria-label={label}>
    <button type="button" aria-label="Smaller" disabled={value <= TEXT_SIZES.min} onClick={() => onChange(value - TEXT_SIZES.step)}>A−</button>
    <input type="number" inputMode="numeric" min={TEXT_SIZES.min} max={TEXT_SIZES.max} aria-label={label} value={text} onChange={event => setText(event.target.value)}
      onBlur={() => commit(text)} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); commit(text) } }} />
    <button type="button" aria-label="Larger" disabled={value >= TEXT_SIZES.max} onClick={() => onChange(value + TEXT_SIZES.step)}>A+</button>
  </div>
}

/** A picture's description (read aloud by screen readers), written when leaving the box. */
function DescriptionField({ value, onCommit }) {
  const [text, setText] = useState(value)
  return <label className="show-edit__bar-pick show-edit__bar-wide"><span>Description</span>
    <input aria-label="Picture description" value={text} placeholder="What the picture shows" onChange={event => setText(event.target.value)} onBlur={() => { if (text !== value) onCommit(text) }}
      onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }} /></label>
}

/**
 * The slides, as parts that open and close. Click shows a slide (a song's or section's title
 * chooses all of it); Shift or Ctrl/⌘ chooses several; dragging moves them (on a touch screen by
 * the ⋮⋮ handle, so the list still scrolls); right-click or the menu key offers more.
 */
function EditList({ parts, rows, marks, active, selection, isOpen, onToggle, onPick, onMenu, onKeys, dragIds, onDrop }) {
  const list = useRef(null)
  const [drop, setDrop] = useState(null)
  const dragged = useRef(0)
  const visible = parts.filter(part => part.within.every(isOpen))
  useEffect(() => { list.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' }) }, [active])

  const begin = (event, part, handle) => {
    if (event.button !== 0 || (event.pointerType !== 'mouse' && !handle)) return
    if (handle) event.preventDefault()
    const state = { x: event.clientX, y: event.clientY, ids: null, target: null }
    const move = moved => {
      if (!state.ids) {
        if (Math.hypot(moved.clientX - state.x, moved.clientY - state.y) < (handle ? 3 : 6)) return
        state.ids = dragIds(part.row)
        window.getSelection()?.removeAllRanges()
        document.body.classList.add('show-edit--dragging')
      }
      moved.preventDefault()
      // Near the top or bottom of the list (or of the page, on a phone), the list scrolls along.
      const box = list.current.closest('.show-edit__list')
      const scrolls = box && box.scrollHeight > box.clientHeight + 1 && getComputedStyle(box).overflowY !== 'visible'
      const area = scrolls ? box.getBoundingClientRect() : { top: 0, bottom: innerHeight }
      if (moved.clientY < area.top + 48) (scrolls ? box : window).scrollBy(0, -14)
      else if (moved.clientY > area.bottom - 48) (scrolls ? box : window).scrollBy(0, 14)
      const over = document.elementFromPoint(moved.clientX, moved.clientY)?.closest('[data-row-id]')
      if (!over || !list.current.contains(over)) { state.target = null; setDrop(null); return }
      const rect = over.getBoundingClientRect()
      state.target = { id: over.dataset.rowId, after: moved.clientY > rect.top + rect.height / 2 }
      setDrop(state.target)
    }
    const end = finished => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', cancel)
      document.body.classList.remove('show-edit--dragging')
      setDrop(null)
      if (!state.ids) return
      dragged.current = Date.now()
      const target = finished && state.target && rows.find(item => item.id === state.target.id)
      if (target) onDrop(state.ids, target, state.target.after)
    }
    const up = () => end(true), cancel = () => end(false)
    window.addEventListener('pointermove', move, { passive: false })
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
  }

  return <ol className="show__slides show-edit__slides" ref={list}>
    {visible.map(part => {
      const { row } = part
      const open = part.head && isOpen(row.id)
      const chosen = row.cue && selection.has(row.id)
      // Dropped on the lower half of a section's heading, slides go into the section.
      const heading = !row.cue && row.kind === 'group'
      return <li key={row.id} style={{ '--depth': Math.min(row.depth, 3) }} data-drop={drop?.id === row.id ? (drop.after ? heading ? 'into' : 'after' : 'before') : undefined} data-chosen={chosen || undefined}>
        {part.head ? <button type="button" className="show-edit__toggle" aria-expanded={open} aria-label={`${open ? 'Close' : 'Open'} ${row.title || 'this part'}, ${part.count} slides`}
          onClick={() => onToggle(row.id, !open)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d={open ? 'm6 9 6 6 6-6' : 'm9 6 6 6-6 6'} /></svg></button>
          : <span className="show-edit__toggle-space" aria-hidden="true" />}
        <button type="button" data-row-id={row.id} className={`show-edit__row${row.cue ? '' : ' show-edit__row--group'}`} aria-current={row.id === active} aria-pressed={chosen}
          onPointerDown={event => begin(event, part, false)}
          onClick={event => { if (Date.now() - dragged.current < 400) return; onPick(row, { shiftKey: event.shiftKey, ctrlKey: event.ctrlKey, metaKey: event.metaKey }) }}
          onContextMenu={event => { event.preventDefault(); onMenu(row, event.clientX, event.clientY) }}
          onKeyDown={event => onKeys(row, event)}>
          {row.cue && <span className="show__number">{row.number}</span>}
          <span className="show-edit__row-title">{row.title || row.kind}{row.cue?.translationAction && <small className="show-edit__cue">{row.cue.translationAction === 'start' ? '▶ Start translation' : '■ Stop translation'}</small>}</span>
          {part.head && !open && <small className="show-edit__count" aria-hidden="true">{part.count}</small>}
          {marks?.get(row.id) && <span className="show-edit__marks">{marks.get(row.id).map(mark => <span key={mark.tab} className="show-edit__mark" style={{ '--person': mark.color }}
            title={mark.label} aria-label={mark.label}>{mark.initials}</span>)}</span>}
        </button>
        {(row.cue || heading) && <span className="show-edit__grip" aria-hidden="true" onPointerDown={event => begin(event, part, true)}>
          <svg viewBox="0 0 24 24"><circle cx="9" cy="6" r="1.5" /><circle cx="15" cy="6" r="1.5" /><circle cx="9" cy="12" r="1.5" /><circle cx="15" cy="12" r="1.5" /><circle cx="9" cy="18" r="1.5" /><circle cx="15" cy="18" r="1.5" /></svg></span>}
      </li>
    })}
  </ol>
}

/** What can be done to a slide, as in the workspace's right-click menu. */
function SlideMenu({ core, project, rows, slides, screen, menu, onClose, onDuplicate, onMoveTo, onMoveToAsk, onCue, onRestore, onDelete, onKeep, onSettings, onOpenSection, onAddInto, onUngroup }) {
  const { row, ids } = menu
  const chosen = slides.filter(slide => ids.includes(slide.id) || core.selectedPlannerSlides(rows, ids).some(found => found.id === slide.id))
  const first = chosen[0]?.number || row.number || 1
  const last = slides.length - chosen.length + 1
  // A section's heading: its name, adding to it, and taking the divider away (its slides stay).
  if (!row.cue && row.kind === 'group') return <ContextMenu x={menu.x} y={menu.y} label="Section actions" onClose={onClose}>
    <p className="show-menu__label">Section · {chosen.length === 1 ? '1 slide' : `${chosen.length} slides`}</p>
    <button type="button" role="menuitem" onClick={() => { onClose(); onOpenSection(row.itemId) }}>Rename…</button>
    <button type="button" role="menuitem" onClick={() => { onClose(); onAddInto(row.itemId) }}>Add a slide to this section</button>
    {chosen.length > 0 && <>
      <button type="button" role="menuitem" onClick={onDuplicate}>Duplicate</button>
      <button type="button" role="menuitem" disabled={first <= 1} onClick={() => onMoveTo(first - 1)}>Move up</button>
      <button type="button" role="menuitem" disabled={first >= last} onClick={() => onMoveTo(first + 1)}>Move down</button>
    </>}
    <button type="button" role="menuitem" onClick={() => { onClose(); onUngroup(row.itemId) }}>Remove the divider (keep its slides)</button>
    <button type="button" role="menuitem" className="show-menu__danger" onClick={onDelete}>{chosen.length ? 'Delete the section and its slides…' : 'Delete the section'}</button>
  </ContextMenu>
  const cue = translationCue(core, rows, row)
  const templatable = templateItems(core, project, rows, ids).length > 0
  return <ContextMenu x={menu.x} y={menu.y} label="Slide actions" onClose={onClose}>
    <p className="show-menu__label">{chosen.length > 1 ? `${row.title || 'Slides'} · ${chosen.length} slides` : `Slide ${row.number}`}</p>
    {(chosen.length <= 1 || row.sectionItemId || core.isSongTitleSlide(row)) && <button type="button" role="menuitem" onClick={() => { onClose(); onSettings() }}>Slide settings…</button>}
    <button type="button" role="menuitem" onClick={onDuplicate}>Duplicate</button>
    <button type="button" role="menuitem" disabled={first <= 1} onClick={() => onMoveTo(first - 1)}>Move up</button>
    <button type="button" role="menuitem" disabled={first >= last} onClick={() => onMoveTo(first + 1)}>Move down</button>
    <button type="button" role="menuitem" disabled={last <= 1} onClick={onMoveToAsk}>Move to…</button>
    {onKeep && templatable && <button type="button" role="menuitem" onClick={() => { onClose(); onKeep() }}>Build a template from {chosen.length > 1 ? 'these slides' : 'this slide'}…</button>}
    <p className="show-menu__label">Translation</p>
    {cue.current === 'start' && <button type="button" role="menuitem" onClick={() => onCue('start')}>Translation settings…</button>}
    {!cue.current && <button type="button" role="menuitem" onClick={() => onCue(cue.next)}>{cue.next === 'start' ? 'Add “Start translation” cue…' : 'Add “Stop translation” cue'}</button>}
    {cue.current && <button type="button" role="menuitem" onClick={() => onCue(null)}>Remove translation cue</button>}
    {passageEdited(project, row, screen) && <>
      <p className="show-menu__label">Bible passage</p>
      <button type="button" role="menuitem" onClick={onRestore}>Restore the original words</button>
    </>}
    <button type="button" role="menuitem" className="show-menu__danger" onClick={onDelete}>Delete…</button>
  </ContextMenu>
}

/** A section divider, chosen in the list: its name, and what can be done with it. No screen shows it. */
function SectionPanel({ section, count, focus, onFocused, onRename, onAdd, onRemove }) {
  const [name, setName] = useState(section.title || '')
  const input = useRef(null)
  useEffect(() => { if (document.activeElement !== input.current) setName(section.title || '') }, [section.title])
  // A section just made, or one to rename: its name is ready to type.
  useEffect(() => { if (focus) { input.current?.focus(); input.current?.select(); onFocused() } }, [focus]) // eslint-disable-line react-hooks/exhaustive-deps
  const commit = () => { const value = name.trim(); if (value && value !== section.title) onRename(value); else setName(section.title || '') }
  return <div className="show-edit__section">
    <p className="show-edit__section-kind">{section.groupKind === 'sermon' ? 'Sermon' : 'Section'}</p>
    <input ref={input} className="show-edit__section-name" aria-label="Section name" value={name} maxLength={200} onChange={event => setName(event.target.value)} onBlur={commit}
      onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); else if (event.key === 'Escape') { setName(section.title || ''); setTimeout(() => input.current?.blur()) } }} />
    <p className="muted">{count ? count === 1 ? '1 slide.' : `${count} slides.` : 'No slides yet.'} A heading in the slide list; no screen shows it.</p>
    <div className="editor__actions">
      <button type="button" className="button button--primary" onClick={onAdd}>+ Add a slide to this section</button>
      <button type="button" className="button" onClick={onRemove}>Remove the divider</button>
    </div>
    <p className="muted show-edit__section-tip">Drag slides onto the heading in the list to put them in this section. Removing the divider keeps its slides.</p>
  </div>
}

/** Where translation starts, and how it shows: the workspace's translation cue settings. */
function TranslationCueSheet({ core, row, onSave, onClose }) {
  const [settings, setSettings] = useState(() => core.normalizeTranslationCueSettings(row.cue?.translationSettings))
  const update = value => setSettings(current => ({ ...current, ...value }))
  const band = core.translationCueReservation(settings, settings.captionChannel === 'both' ? 'english' : settings.captionChannel)
  useEffect(() => {
    const keys = event => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  }, [onClose])
  return <form className="show__sheet show-edit__cue-sheet" role="dialog" aria-label={`Translation from slide ${row.number}`} onSubmit={event => { event.preventDefault(); onSave(settings) }}>
    <div className="show__sheet-head"><strong>Translation from slide {row.number}</strong></div>
    <p className="muted">The desktop app gets the sound ready on the slide before this one and translates from this slide until a “Stop translation” cue.</p>
    <label className="field"><span>Speaker’s language</span>
      <select value={settings.sourceLanguage} onChange={event => update({ sourceLanguage: event.target.value, targetLanguage: event.target.value === 'en' ? 'ru' : 'en', captionChannel: event.target.value === 'en' ? 'russian' : 'english' })}>
        <option value="en">English → Russian</option><option value="ru">Russian → English</option></select></label>
    <label className="editor__check"><input type="checkbox" checked={settings.speechEnabled} onChange={event => update({ speechEnabled: event.target.checked })} /> Translated audio for listeners on their phones</label>
    <label className="field"><span>Translation on the screen</span>
      <select value={settings.captionStyle} onChange={event => update({ captionStyle: event.target.value })}>
        <option value="hidden">Off</option><option value="ticker">A scrolling line at the bottom (12% of the screen)</option><option value="lower-third">Sentences appearing at the bottom (29% of the screen)</option></select></label>
    {band > 0 && <>
      <label className="field"><span>Show it on</span>
        <select value={settings.captionChannel} onChange={event => update({ captionChannel: event.target.value })}>
          <option value="english">The English screen</option><option value="russian">The Russian screen</option><option value="both">Both audience screens</option></select></label>
      <p className="muted">The slide keeps its full width above the translation; its words get smaller only if they need to. The stage-facing screen keeps its whole layout.</p>
    </>}
    <p className="muted">Choose the sound source (the mixer or this computer) in the desktop app before the service.</p>
    <div className="editor__actions"><button type="button" className="button" onClick={onClose}>Cancel</button><button type="submit" className="button button--primary">Save translation cue</button></div>
  </form>
}

/**
 * A slide's settings, as the workspace's: its name and notes for the operator, and what its kind
 * or its sermon adds. Written together with Done, as one change (one Undo).
 */
function SettingsSheet({ project, row, onSave, onClose }) {
  const start = useMemo(() => slideSettings(project, row), []) // eslint-disable-line react-hooks/exhaustive-deps
  const [values, setValues] = useState(start)
  const set = change => setValues(current => ({ ...current, ...change }))
  const changed = () => Object.fromEntries(Object.entries(values).filter(([key, value]) => key !== 'languages' && value !== null && JSON.stringify(value) !== JSON.stringify(start[key])))
  useEffect(() => {
    const keys = event => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  }, [onClose])
  const kind = project.items[row.itemId].kind
  return <form className="show__sheet show-edit__settings" role="dialog" aria-label={`Settings for slide ${row.number}`} onSubmit={event => { event.preventDefault(); onSave(changed()) }}>
    <div className="show__sheet-head"><strong>Slide {row.number} settings</strong></div>
    <label className="field"><span>Name</span><input aria-label="Name" value={values.name} maxLength={200} autoFocus onChange={event => set({ name: event.target.value })} />
      <small className="muted">What the operator sees on the Show page and in the desktop app.</small></label>
    <label className="field"><span>Notes for the operator</span><textarea aria-label="Notes for the operator" rows={3} value={values.notes} placeholder="A cue, a reminder, who speaks next" onChange={event => set({ notes: event.target.value })} />
      <small className="muted">Shown under the slide on the Show page and in the desktop app; never on the screens.</small></label>
    {values.credit !== null && <label className="field"><span>Picture credit</span><input aria-label="Picture credit" value={values.credit} placeholder="Photographer or source" onChange={event => set({ credit: event.target.value })} /></label>}
    {values.credits !== null && <label className="field"><span>Song credit (bottom right of the title slide)</span><input aria-label="Song credit (bottom right of the title slide)" value={values.credits} maxLength={500} placeholder="Words and music by…" onChange={event => set({ credits: event.target.value })} /></label>}
    {values.main !== null && values.languages.length > 1 && <label className="field"><span>Song’s main language</span>
      <select aria-label="Song’s main language" value={values.main} onChange={event => set({ main: event.target.value })}>
        {values.languages.map(id => <option key={id} value={id}>{screenName(id)}</option>)}</select>
      <small className="muted">Slides set to another language on their own keep it.</small></label>}
    {values.stage !== null && <label className="field"><span>Stage-facing screen</span>
      <select aria-label="Stage-facing screen for this song" value={values.stage} onChange={event => set({ stage: event.target.value })}>
        {start.stage === 'inherit' && <option value="inherit">The song’s lyrics</option>}
        <option value="next">The line being sung and the next one</option><option value="hidden">Nothing</option></select></label>}
    {values.hints !== null && <label className="editor__check"><input type="checkbox" checked={values.hints} onChange={event => set({ hints: event.target.checked })} />
      <span>The stage-facing screen shows what comes next <small className="muted">(for every slide in this sermon)</small></span></label>}
    {values.following !== null && <label className="editor__check"><input type="checkbox" checked={values.following} onChange={event => set({ following: event.target.checked })} />
      <span>Keep this sermon updated from the preacher’s slides <small className="muted">(when they save, this section changes; slides added inside it here are replaced)</small></span></label>}
    {kind === 'bible' && <p className="muted">The passage keeps each edition’s exact words. To show other verses, add another passage.</p>}
    <div className="editor__actions"><button type="button" className="button" onClick={onClose}>Cancel</button><button type="submit" className="button button--primary">Done</button></div>
  </form>
}

/** Move to a slide number, as the workspace's Move To. */
function MoveSheet({ menu, total, onMove, onClose }) {
  const count = menu.ids.length
  const last = Math.max(1, total - count + 1)
  const [number, setNumber] = useState(String(Math.min(menu.row.number || 1, last)))
  const value = Number(number)
  const valid = Number.isInteger(value) && value >= 1 && value <= last
  useEffect(() => {
    const keys = event => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  }, [onClose])
  return <form className="show__sheet" role="dialog" aria-label="Move to" onSubmit={event => { event.preventDefault(); if (valid) onMove(value) }}>
    <div className="show__sheet-head"><strong>Move {count > 1 ? `${count} slides` : `slide ${menu.row.number}`}</strong></div>
    <label className="field"><span>{count > 1 ? 'Starting at slide' : 'To slide'} (1–{last})</span>
      <input type="number" inputMode="numeric" min="1" max={last} autoFocus value={number} onChange={event => setNumber(event.target.value)} /></label>
    <div className="editor__actions"><button type="button" className="button" onClick={onClose}>Cancel</button><button type="submit" className="button button--primary" disabled={!valid}>Move</button></div>
  </form>
}
