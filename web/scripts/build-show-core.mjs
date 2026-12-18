#!/usr/bin/env node
// Bundles SyncShow's own slide code for the app's Show screens, so a slide looks the same on a
// phone, a tablet, a computer and the projector: the service format and compiler (service-core),
// the cue-to-scene step (NativeCueScene) and the projector's DOM renderer, its styles and fonts.
// From Heritage Community it takes the planner's editing steps, so a service is built the same
// way here as in the workspace.
//   node scripts/build-show-core.mjs ../SyncShow ../heritage_study_bible
import { build } from 'esbuild'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import path from 'node:path'

// The desktop app's own code is this repository (web/ is inside it); the church server's code is in
// the libre.church repository next to it (server/), or, before it moved, heritage_study_bible.
const syncShow = path.resolve(process.argv[2] || '..')
const heritage = process.argv[3] ? path.resolve(process.argv[3]) : [path.resolve('../../libre.church/server'), path.resolve('../../heritage_study_bible/community-server')].find(folder => existsSync(folder))
const out = path.resolve('vendor/show-core')
const need = file => { if (!existsSync(file)) { console.error(`Not found: ${file}`); process.exit(1) } return file }
mkdirSync(path.join(out, 'fonts'), { recursive: true })

// Node built-ins are only used by SyncShow's raster paths, never by building a scene.
const stubNode = {
  name: 'stub-node',
  setup(builder) {
    builder.onResolve({ filter: /^(fs|os|path|crypto|child_process|electron|sharp|node:.*)$/ }, args => ({ path: args.path, namespace: 'stub' }))
    builder.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'module.exports = {}', loader: 'js' }))
  },
}

// SyncShow keeps a byte-for-byte copy of Heritage's service-core; one copy goes in the bundle.
const syncShowCore = path.join(syncShow, 'packages/service-core')
const heritageCore = path.join(heritage, 'packages/service-core')
const oneCore = {
  name: 'one-service-core',
  setup(builder) {
    builder.onResolve({ filter: /service-core/ }, args => {
      const wanted = path.resolve(args.resolveDir, args.path)
      if (!wanted.startsWith(syncShowCore)) return undefined
      const target = wanted.replace(syncShowCore, heritageCore)
      for (const candidate of [target, `${target}.js`, path.join(target, 'index.js')]) if (existsSync(candidate) && !candidate.endsWith('/')) {
        try { if (readFileSync(candidate)) return { path: candidate } } catch { /* a folder */ }
      }
      return undefined
    })
  },
}
const from = (root, file) => JSON.stringify(need(path.join(root, file)))
const entry = `
const core = require(${from(heritage, 'packages/service-core/index.js')})
const scene = require(${from(syncShow, 'src/services/show/NativeCueScene.js')})
const actions = require(${from(heritage, 'src/components/plannerActions.ts')})
const templates = require(${from(heritage, 'src/components/plannerTemplates.ts')})
const slides = require(${from(heritage, 'src/components/plannerSlides.ts')})
const reference = require(${from(heritage, 'packages/bible-reference/range.js')})
const presentation = require(${from(heritage, 'src/components/plannerPresentation.ts')})
const formatting = require(${from(heritage, 'packages/service-core/node/services/project/SlideFormatting.js')})
const selection = require(${from(heritage, 'src/components/plannerSelection.ts')})
const cueSettings = require(${from(heritage, 'packages/service-core/node/services/project/TranslationCueSettings.js')})
const outline = require(${from(heritage, 'src/components/plannerOutline.ts')})
const sermonContext = require(${from(heritage, 'packages/service-core/node/services/project/SermonContext.js')})
const typography = require(${from(heritage, 'packages/service-core/node/services/project/SlideTypography.js')})
const plannerTypography = require(${from(heritage, 'src/components/plannerTypography.ts')})
const reflow = require(${from(heritage, 'src/components/plannerScriptureReflow.ts')})
const translations = require(${from(heritage, 'src/components/plannerScriptureTranslations.ts')})
const songLanguages = require(${from(heritage, 'src/components/plannerSongLanguages.ts')})
const reading = require(${from(heritage, 'src/components/readingTemplates.ts')})
const sermonSections = require(${from(heritage, 'src/components/plannerSermonSections.ts')})
const sermonImport = require(${from(heritage, 'src/components/importSermonPresentation.ts')})
const reusable = require(${from(heritage, 'src/components/plannerReusableSlides.ts')})
const songPresentation = require(${from(heritage, 'packages/service-core/node/services/project/SongPresentation.js')})
module.exports = {
  parseHeritageServiceDocumentSource: core.parseHeritageServiceDocumentSource,
  normalizeServiceProject: core.normalizeServiceProject,
  serializeServiceProject: core.serializeServiceProject,
  serializeHeritageServiceDocument: core.serializeHeritageServiceDocument,
  createHeritageServiceDocument: core.createHeritageServiceDocument,
  compileServiceProject: core.compileServiceProject,
  addProjectItem: core.addProjectItem,
  compileNativeCueScene: scene.compileNativeCueScene,
  addLibrarySongToProject: actions.addLibrarySongToProject,
  addPassageToProject: actions.addPassageToProject,
  SERMON_TEMPLATES: templates.SERMON_TEMPLATES,
  createTemplateDraft: templates.createTemplateDraft,
  editTemplateField: templates.editTemplateField,
  editCanvasObjects: templates.editCanvasObjects,
  insertionPoint: templates.insertionPoint,
  plannerSlides: slides.plannerSlides,
  editPlannerSlide: slides.editPlannerSlide,
  editablePreviewBlock: slides.editablePreviewBlock,
  movePlannerSlide: slides.movePlannerSlide,
  deletePlannerSlide: slides.deletePlannerSlide,
  passageReferenceChoices: reference.passageReferenceChoices,
  preparePlannerPresentation: presentation.preparePlannerPresentation,
  applyTextStyle: formatting.applyTextStyle,
  remapTextSpans: formatting.remapTextSpans,
  scriptureDisplay: formatting.scriptureDisplay,
  changePlannerSelection: selection.changePlannerSelection,
  plannerClickSelection: selection.plannerClickSelection,
  selectedPlannerSlides: selection.selectedPlannerSlides,
  translationActionForSlide: slides.translationActionForSlide,
  setSlideTranslationCue: slides.setSlideTranslationCue,
  normalizeTranslationCueSettings: cueSettings.normalizeSettings,
  translationCueReservation: cueSettings.reservation,
  parseOutline: outline.parseOutline,
  serializeOutline: outline.serializeOutline,
  outlineWithGuides: outline.outlineWithGuides,
  outlineEditorRows: outline.outlineEditorRows,
  updateOutlineRow: outline.updateOutlineRow,
  nextPointPrefix: templates.nextPointPrefix,
  resolveSermonContext: sermonContext.resolveSermonContext,
  textPreset: typography.textPreset,
  typographyItemIds: plannerTypography.typographyItemIds,
  reflowScripture: reflow.reflowScripture,
  scriptureTranslationScope: translations.scriptureTranslationScope,
  scriptureTranslationRequest: translations.scriptureTranslationRequest,
  hasScriptureEdits: translations.hasScriptureEdits,
  replaceScriptureTranslation: translations.replaceScriptureTranslation,
  setSongAudienceLanguage: songLanguages.setSongAudienceLanguage,
  isSongTitleSlide: slides.isSongTitleSlide,
  setReadingTemplate: reading.setReadingTemplate,
  groupSermonSections: sermonSections.groupSermonSections,
  importSermonPresentation: sermonImport.importSermonPresentation,
  insertReusableSlide: reusable.insertReusableSlide,
  extractReusableSlide: reusable.extractReusableSlide,
  extractReusableSlides: reusable.extractReusableSlides,
  isReusableItem: reusable.isReusableItem,
  passageSelectionChoices: reference.passageSelectionChoices,
  setSongChannelTreatment: core.setSongChannelTreatment,
  presentationSecondaryChannelId: songPresentation.presentationSecondaryChannelId,
}
`
await build({
  stdin: { contents: entry, resolveDir: syncShow, sourcefile: 'show-core-entry.cjs', loader: 'js' },
  bundle: true, format: 'esm', platform: 'browser', target: 'es2020', minify: true, legalComments: 'eof',
  outfile: path.join(out, 'show-core.js'), plugins: [oneCore, stubNode], logLevel: 'warning',
  tsconfig: path.join(heritage, 'tsconfig.json'),
})

// A song's titles and lyrics read from its PowerPoint, as the planner's song form does; loaded only
// when someone imports one, with JSZip from this app's own packages.
await build({
  entryPoints: [need(path.join(heritage, 'src/lib/songPptxImport.ts'))],
  bundle: true, format: 'esm', platform: 'browser', target: 'es2020', minify: true, legalComments: 'eof',
  outfile: path.join(out, 'song-pptx.js'), external: ['jszip'], logLevel: 'warning',
  tsconfig: path.join(heritage, 'tsconfig.json'),
})

// The projector's renderer (and the canvas layout it uses for free-form slides) attach themselves
// to window; the app imports them for that.
copyFileSync(need(path.join(syncShow, 'src/renderer/canvas-layout.js')), path.join(out, 'canvas-layout.js'))
// In the desktop app pictures are local files; in the browser they are fetched with the signed-in
// session and handed over as blob: (or data:) addresses, so those are allowed too.
const renderer = readFileSync(need(path.join(syncShow, 'src/renderer/native-cue-renderer.js')), 'utf8')
const browserRenderer = renderer.replaceAll("!source.startsWith('file:')", "!/^(file:|blob:|data:image\\/)/.test(source)")
if (browserRenderer === renderer) { console.error('The renderer no longer checks picture addresses the expected way; update this script.'); process.exit(1) }
writeFileSync(path.join(out, 'native-cue-renderer.js'), browserRenderer)

// The projector's slide styles, from display.html, kept to the scene's own classes.
const html = readFileSync(need(path.join(syncShow, 'src/renderer/display.html')), 'utf8')
const style = html.match(/<style>([\s\S]*?)<\/style>/)?.[1] || ''
const rules = style.match(/[^{}]+\{[^{}]*\}/g) || []
const kept = rules.filter(rule => /\.native-|\.stage-current/.test(rule.split('{')[0])).map(rule => rule.trim())
const fonts = [
  ['SyncShow Presentation', 'LiberationSans-Regular.ttf', '100 500', 'normal'],
  ['SyncShow Presentation', 'LiberationSans-Bold.ttf', '600 900', 'normal'],
  ['SyncShow Presentation', 'LiberationSans-Italic.ttf', '100 500', 'italic'],
  ['SyncShow Presentation', 'LiberationSans-BoldItalic.ttf', '600 900', 'italic'],
]
const faces = fonts.map(([family, file, weight, slant]) => {
  copyFileSync(need(path.join(syncShow, 'assets/fonts', file)), path.join(out, 'fonts', file))
  return `@font-face{font-family:"${family}";src:url("./fonts/${file}") format("truetype");font-weight:${weight};font-style:${slant};font-display:block;}`
})
for (const [file, weight] of [['SyncShowSuperscriptZero-Regular.ttf', '100 500'], ['SyncShowSuperscriptZero-Bold.ttf', '600 900']]) {
  const source = path.join(syncShow, 'assets/fonts', file)
  if (!existsSync(source)) continue
  copyFileSync(source, path.join(out, 'fonts', file))
  faces.push(`@font-face{font-family:"SyncShow Superscript Zero";src:url("./fonts/${file}") format("truetype");font-weight:${weight};font-style:normal;font-display:block;unicode-range:U+2070;}`)
}
for (const notice of ['OFL-LiberationSans.txt', 'LiberationSans-SOURCE.txt']) {
  const source = path.join(syncShow, 'assets/fonts', notice)
  if (existsSync(source)) copyFileSync(source, path.join(out, 'fonts', notice))
}
writeFileSync(path.join(out, 'native-scene.css'), [
  '/* From SyncShow src/renderer/display.html: the projector\'s slide styles. Generated by scripts/build-show-core.mjs. */',
  ...faces,
  // display.html resets every element; the scene's layout depends on it.
  '.native-scene-host *{margin:0;padding:0;box-sizing:border-box;}',
  ...kept,
  '',
].join('\n'))

const commitOf = root => { try { return execFileSync('git', ['-C', root, 'rev-parse', '--short', 'HEAD']).toString().trim() } catch { return 'unknown' } }
const commit = `SyncShow ${commitOf(syncShow)}, Heritage ${commitOf(heritage)}`
writeFileSync(path.join(out, 'SOURCE_COMMIT'), `${commit}\n`)
console.log(`Built show-core from ${syncShow} (${commit}): ${kept.length} slide style rules, ${faces.length} fonts`)
