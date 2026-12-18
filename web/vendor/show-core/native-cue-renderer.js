'use strict';

/**
 * Browser-side renderer for the constrained native cue scene contract.
 *
 * This file intentionally accepts no markup, CSS, URLs, or font names from a
 * scene. Every node is created with DOM APIs, text is inserted with text nodes,
 * and the only styles accepted from the package are bounded numeric layout
 * tokens plus validated colors/weights/alignment.
 */
(function exposeNativeCueRenderer(global) {
  let runtimeCaptionReservation = 0;
  const captionLayouts = new Set();
  function setCaptionReservation(value) {
    if (![0, .12, .29].includes(value) || value === runtimeCaptionReservation) return;
    runtimeCaptionReservation = value;
    for (const relayout of captionLayouts) relayout();
  }
  const SCHEMA_VERSION = 3;
  const KIND = 'syncshow-native-cue-scene';
  const LAYOUTS = new Set(['blank', 'text', 'song-title', 'picture', 'video', 'singer-current-next', 'canvas']);
  const SOURCE_KINDS = new Set(['song', 'bible', 'sermon', 'picture', 'video', 'notice', 'blank', 'slide']);
  const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
  const ASSET_ID_PATTERN = /^sha256:[a-f0-9]{64}$/;
  const COLOR_PATTERN = /^#[a-f0-9]{6}$/;
  const WEIGHTS = new Set(['400', '500', '600', '650', '700']);
  const ALIGNMENTS = new Set(['left', 'center', 'right']);
  const POSITIONS = new Set(['center', 'top']);
  const FITS = new Set(['fit', 'fill', 'stretch']);
  const SINGER_NEXT_STATES = new Set(['text', 'blank', 'end']);

  function record(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
  }

  function exactKeys(value, expected, field) {
    if (!record(value)) throw new TypeError(`${field} must be an object`);
    const actual = Object.keys(value).sort();
    const wanted = [...expected].sort();
    if (actual.length !== wanted.length || actual.some((key, index) => key !== wanted[index])) {
      throw new TypeError(`${field} has unsupported or missing fields`);
    }
  }

  function string(value, field, maximum, required = false) {
    if (typeof value !== 'string' || value.length > maximum || (required && value.length < 1)) {
      throw new TypeError(`${field} is invalid`);
    }
    return value;
  }

  function integer(value, field, minimum, maximum) {
    if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
      throw new TypeError(`${field} is invalid`);
    }
    return value;
  }

  function number(value, field, minimum, maximum) {
    if (!Number.isFinite(value) || value < minimum || value > maximum) {
      throw new TypeError(`${field} is invalid`);
    }
    return value;
  }

  function singerNext(value) {
    exactKeys(value, ['state', 'text'], 'scene.next');
    const state = string(value.state, 'scene.next.state', 12, true);
    const text = string(value.text, 'scene.next.text', 2000);
    if (!SINGER_NEXT_STATES.has(state)) {
      throw new TypeError('scene.next.state is invalid');
    }
    if (state === 'text') {
      if (!text.trim() || text !== text.trim() || /[\r\n]/.test(text)) {
        throw new TypeError('scene.next.text must be one nonblank trimmed line');
      }
    } else if (text !== '') {
      throw new TypeError(`scene.next.text must be empty for ${state} state`);
    }
    return { state, text };
  }

  function color(value, field) {
    if (typeof value !== 'string' || !COLOR_PATTERN.test(value)) {
      throw new TypeError(`${field} is invalid`);
    }
    return value;
  }

  function canvas(value) {
    exactKeys(value, ['height', 'width'], 'scene.canvas');
    const width = integer(value.width, 'scene.canvas.width', 640, 3840);
    const height = integer(value.height, 'scene.canvas.height', 360, 2160);
    if (width * height > 3840 * 2160) throw new TypeError('scene.canvas is too large');
    return { width, height };
  }

  function splitsSurrogatePair(value, index) {
    if (index <= 0 || index >= value.length) return false;
    const previous = value.charCodeAt(index - 1);
    const next = value.charCodeAt(index);
    return previous >= 0xD800
      && previous <= 0xDBFF
      && next >= 0xDC00
      && next <= 0xDFFF;
  }

  function spans(value, text) {
    if (!Array.isArray(value) || value.length > 256) throw new TypeError('scene.bodySpans is invalid');
    let previousEnd = 0;
    return value.map((candidate, index) => {
      if (!record(candidate)) throw new TypeError(`scene.bodySpans[${index}] is invalid`);
      const keys = Object.keys(candidate).sort();
      if (keys.some(key => !['end', 'foreground', 'background', 'start', 'weight', 'fontScale', 'italic', 'underline'].includes(key))) {
        throw new TypeError(`scene.bodySpans[${index}] has an unsupported field`);
      }
      const start = integer(candidate.start, `scene.bodySpans[${index}].start`, 0, text.length);
      const end = integer(candidate.end, `scene.bodySpans[${index}].end`, 1, text.length);
      if (start < previousEnd
        || end <= start
        || splitsSurrogatePair(text, start)
        || splitsSurrogatePair(text, end)) {
        throw new TypeError('scene.bodySpans overlap or split text characters');
      }
      const normalized = { start, end };
      if (candidate.foreground !== undefined) {
        normalized.foreground = color(candidate.foreground, `scene.bodySpans[${index}].foreground`);
      }
      if (candidate.background !== undefined) normalized.background = color(candidate.background, 'scene.highlight');
      if (candidate.weight !== undefined) {
        if (!WEIGHTS.has(candidate.weight)) throw new TypeError('scene body span weight is invalid');
        normalized.weight = candidate.weight;
      }
      if (candidate.fontScale !== undefined) {
        if (!Number.isFinite(candidate.fontScale) || candidate.fontScale < 0.5 || candidate.fontScale > 2) throw new TypeError('scene body span font scale is invalid');
        normalized.fontScale = candidate.fontScale;
      }
      for (const key of ['italic', 'underline']) {
        if (candidate[key] !== undefined) {
          if (typeof candidate[key] !== 'boolean') throw new TypeError('Invalid inline text style');
          normalized[key] = candidate[key];
        }
      }
      if (!normalized.background && !normalized.foreground && !normalized.weight && !normalized.fontScale && normalized.italic === undefined && normalized.underline === undefined) throw new TypeError('scene body span has no style');
      previousEnd = end;
      return normalized;
    });
  }

  function alignment(value, field) {
    if (!['left', 'center', 'right'].includes(value)) throw new TypeError(`${field} is invalid`);
    return value;
  }

  function textStyle(value) {
    exactKeys(value, [
      'bodyAlign',
      ...(value.creditAlign !== undefined ? ['creditAlign'] : []),
      ...(value.captionBodySizes !== undefined ? ['captionBodySizes'] : []),
      'bodyForeground',
      'bodyHeight',
      'bodyMinimumSize',
      'bodyPosition',
      'bodyRegionHeightPercent',
      'bodySize',
      'bodyTopPercent',
      'bodyWeight',
      'bodyWidthPercent',
      'lineSpacingPercent',
      'paragraphGap',
      'showTitle',
      'titleAlign',
      'titleForeground',
      'titleMinimumSize',
      'titleSize',
      'titleTopPercent',
      'titleWeight',
      'titleWidthPercent'
    ], 'scene.style');
    if (typeof value.showTitle !== 'boolean' || typeof value.paragraphGap !== 'boolean') {
      throw new TypeError('scene style booleans are invalid');
    }
    if (!ALIGNMENTS.has(value.titleAlign)
      || !ALIGNMENTS.has(value.bodyAlign)
      || !POSITIONS.has(value.bodyPosition)
      || !WEIGHTS.has(value.titleWeight)
      || !WEIGHTS.has(value.bodyWeight)) {
      throw new TypeError('scene text style contains an unsupported value');
    }
    const titleSize = integer(value.titleSize, 'scene.style.titleSize', 14, 160);
    const titleMinimumSize = integer(
      value.titleMinimumSize,
      'scene.style.titleMinimumSize',
      14,
      160
    );
    const bodySize = integer(value.bodySize, 'scene.style.bodySize', 14, 240);
    const bodyMinimumSize = integer(
      value.bodyMinimumSize,
      'scene.style.bodyMinimumSize',
      14,
      240
    );
    if (titleMinimumSize > titleSize || bodyMinimumSize > bodySize) {
      throw new TypeError('scene style minimum sizes are invalid');
    }
    let captionBodySizes;
    if (value.captionBodySizes !== undefined) {
      if (!record(value.captionBodySizes) || !Object.keys(value.captionBodySizes).length
        || Object.keys(value.captionBodySizes).some(key => !['ticker', 'lowerThird'].includes(key))) {
        throw new TypeError('scene.style.captionBodySizes is invalid');
      }
      captionBodySizes = {};
      for (const key of ['ticker', 'lowerThird']) {
        if (value.captionBodySizes[key] !== undefined) {
          captionBodySizes[key] = integer(value.captionBodySizes[key], `scene.style.captionBodySizes.${key}`, 14, 240);
        }
      }
    }
    return {
      ...(captionBodySizes ? { captionBodySizes } : {}),
      showTitle: value.showTitle,
      titleSize,
      titleMinimumSize,
      titleForeground: color(value.titleForeground, 'scene.style.titleForeground'),
      titleWeight: value.titleWeight,
      titleAlign: value.titleAlign,
      titleWidthPercent: integer(value.titleWidthPercent, 'scene.style.titleWidthPercent', 50, 100),
      titleTopPercent: integer(value.titleTopPercent, 'scene.style.titleTopPercent', 0, 80),
      bodySize,
      bodyMinimumSize,
      bodyForeground: color(value.bodyForeground, 'scene.style.bodyForeground'),
      bodyWeight: value.bodyWeight,
      bodyAlign: value.bodyAlign,
      ...(value.creditAlign !== undefined ? {creditAlign: alignment(value.creditAlign, 'scene.style.creditAlign')} : {}),
      bodyWidthPercent: integer(value.bodyWidthPercent, 'scene.style.bodyWidthPercent', 50, 100),
      bodyHeight: integer(value.bodyHeight, 'scene.style.bodyHeight', 50, 1080),
      bodyTopPercent: integer(value.bodyTopPercent, 'scene.style.bodyTopPercent', 0, 80),
      bodyRegionHeightPercent: integer(
        value.bodyRegionHeightPercent,
        'scene.style.bodyRegionHeightPercent',
        10,
        90
      ),
      bodyPosition: value.bodyPosition,
      lineSpacingPercent: integer(value.lineSpacingPercent, 'scene.style.lineSpacingPercent', 0, 200),
      paragraphGap: value.paragraphGap
    };
  }

  function songTitleStyle(value) {
    exactKeys(value, [
      ...['titleAlign','subtitleAlign','creditAlign'].filter(key => value[key] !== undefined),
      'creditBottomPercent',
      'creditForeground',
      'creditMinimumSize',
      'creditRightPercent',
      'creditSize',
      'creditWeight',
      'creditWidthPercent',
      'titleForeground',
      'titleMinimumSize',
      'titleRegionHeightPercent',
      'titleSize',
      'titleTopPercent',
      'titleWeight',
      'titleWidthPercent',
      'subtitleForeground',
      'subtitleMinimumSize',
      'subtitleSize',
      'subtitleWeight',
      'subtitleWidthPercent'
    ], 'scene.style');
    const titleSize = integer(value.titleSize, 'scene.style.titleSize', 14, 240);
    const titleMinimumSize = integer(
      value.titleMinimumSize,
      'scene.style.titleMinimumSize',
      14,
      240
    );
    const creditSize = integer(value.creditSize, 'scene.style.creditSize', 14, 96);
    const creditMinimumSize = integer(
      value.creditMinimumSize,
      'scene.style.creditMinimumSize',
      14,
      96
    );
    const subtitleSize = integer(value.subtitleSize, 'scene.style.subtitleSize', 14, 160);
    const subtitleMinimumSize = integer(
      value.subtitleMinimumSize,
      'scene.style.subtitleMinimumSize',
      14,
      160
    );
    if (titleMinimumSize > titleSize
      || subtitleMinimumSize > subtitleSize
      || creditMinimumSize > creditSize) {
      throw new TypeError('scene style minimum sizes are invalid');
    }
    if (!WEIGHTS.has(value.titleWeight)
      || !WEIGHTS.has(value.subtitleWeight)
      || !WEIGHTS.has(value.creditWeight)) {
      throw new TypeError('scene song-title style contains an unsupported weight');
    }
    return {
      ...Object.fromEntries(['titleAlign','subtitleAlign','creditAlign'].filter(key => value[key] !== undefined).map(key => [key,alignment(value[key],`scene.style.${key}`)])),
      titleSize,
      titleMinimumSize,
      titleForeground: color(value.titleForeground, 'scene.style.titleForeground'),
      titleWeight: value.titleWeight,
      titleWidthPercent: integer(value.titleWidthPercent, 'scene.style.titleWidthPercent', 50, 96),
      titleTopPercent: integer(value.titleTopPercent, 'scene.style.titleTopPercent', 0, 60),
      titleRegionHeightPercent: integer(
        value.titleRegionHeightPercent,
        'scene.style.titleRegionHeightPercent',
        20,
        80
      ),
      subtitleSize,
      subtitleMinimumSize,
      subtitleForeground: color(value.subtitleForeground, 'scene.style.subtitleForeground'),
      subtitleWeight: value.subtitleWeight,
      subtitleWidthPercent: integer(
        value.subtitleWidthPercent,
        'scene.style.subtitleWidthPercent',
        50,
        96
      ),
      creditSize,
      creditMinimumSize,
      creditForeground: color(value.creditForeground, 'scene.style.creditForeground'),
      creditWeight: value.creditWeight,
      creditWidthPercent: integer(value.creditWidthPercent, 'scene.style.creditWidthPercent', 25, 80),
      creditRightPercent: integer(value.creditRightPercent, 'scene.style.creditRightPercent', 0, 20),
      creditBottomPercent: integer(value.creditBottomPercent, 'scene.style.creditBottomPercent', 0, 20)
    };
  }

  function validateScene(raw, expectedCueId = null) {
    if (raw?.captionReservation !== undefined) {
      const {captionReservation, ...content} = raw;
      if (![.12, .29].includes(captionReservation) || raw.layout === 'singer-current-next') throw new TypeError('Invalid caption reservation');
      return {...validateScene(content, expectedCueId), captionReservation};
    }
    if (!record(raw)
      || raw.schemaVersion !== SCHEMA_VERSION
      || raw.kind !== KIND
      || !LAYOUTS.has(raw.layout)
      || !ID_PATTERN.test(raw.cueId || '')
      || !SOURCE_KINDS.has(raw.sourceKind)) {
      throw new TypeError('Native cue scene identity is invalid');
    }
    if (expectedCueId && raw.cueId !== expectedCueId) throw new TypeError('Native cue scene is stale');
    const common = {
      schemaVersion: SCHEMA_VERSION,
      kind: KIND,
      cueId: raw.cueId,
      sourceKind: raw.sourceKind,
      canvas: canvas(raw.canvas),
      layout: raw.layout,
      background: color(raw.background, 'scene.background')
    };
    if (raw.layout === 'blank') {
      exactKeys(raw, ['background', 'canvas', 'cueId', 'kind', 'layout', 'schemaVersion', 'sourceKind'], 'scene');
      return common;
    }
    if (raw.layout === 'text') {
      exactKeys(raw, [
        ...(raw.credit !== undefined ? ['credit'] : []),
        ...(raw.quoteCredit !== undefined ? ['quoteCredit'] : []),
        ...(raw.backgroundAssetId !== undefined ? ['backgroundAssetId'] : []),
        ...(raw.backgroundDimOpacity !== undefined ? ['backgroundDimOpacity'] : []),
        ...(raw.titleSpans !== undefined ? ['titleSpans'] : []),
      ...(raw.bodyOutline !== undefined ? ['bodyOutline'] : []),
      ...(raw.songLanguageBreak !== undefined ? ['songLanguageBreak'] : []),
        'background',
        'body',
        'bodySpans',
        'canvas',
        'cueId',
        'kind',
        'layout',
        'schemaVersion',
        'sourceKind',
        'style',
        'title'
      ], 'scene');
      if (raw.quoteCredit !== undefined && raw.quoteCredit !== true) throw new TypeError('Invalid quotation source layout');
      const body = string(raw.body, 'scene.body', 12000, !raw.backgroundAssetId && !raw.title);
      if (raw.backgroundDimOpacity !== undefined && (typeof raw.backgroundDimOpacity !== 'number' || !Number.isFinite(raw.backgroundDimOpacity) || raw.backgroundDimOpacity < 0 || raw.backgroundDimOpacity > 1)) throw new TypeError('Invalid background dimming');
      if (raw.backgroundAssetId !== undefined && !ASSET_ID_PATTERN.test(raw.backgroundAssetId)) throw new TypeError('Invalid slide background image');
      if (body.split(/\r\n|\r|\n/).length > 240) throw new TypeError('scene.body has too many lines');
      return {
        ...common,
        title: string(raw.title, 'scene.title', 500),
        body,
        bodySpans: spans(raw.bodySpans, body),
        ...(raw.bodyOutline !== undefined ? {bodyOutline: normalizeBodyOutline(raw.bodyOutline,body)} : {}),
      ...(raw.songLanguageBreak !== undefined ? {songLanguageBreak: (() => {
        if (common.sourceKind !== 'song' || !Number.isSafeInteger(raw.songLanguageBreak) || raw.songLanguageBreak < 1 || raw.songLanguageBreak >= body.length - 1 || body[raw.songLanguageBreak] !== '\n') throw new TypeError('Invalid song language boundary');
        return raw.songLanguageBreak;
      })()} : {}),
        ...(raw.titleSpans !== undefined ? { titleSpans: spans(raw.titleSpans, raw.title) } : {}),
        ...(raw.backgroundAssetId !== undefined ? { backgroundAssetId: raw.backgroundAssetId } : {}),
        ...(raw.backgroundDimOpacity !== undefined ? { backgroundDimOpacity: raw.backgroundDimOpacity } : {}),
        ...(raw.credit !== undefined ? { credit: string(raw.credit, 'scene.credit', 500) } : {}),
        ...(raw.quoteCredit ? {quoteCredit:true} : {}),
        style: textStyle(raw.style)
      };
    }
    if (raw.layout === 'song-title') {
      exactKeys(raw, [
        'background',
        'canvas',
        'credit',
        'cueId',
        'kind',
        'layout',
        'schemaVersion',
        'sourceKind',
        'style',
        'subtitle',
        'title'
      ], 'scene');
      return {
        ...common,
        title: string(raw.title, 'scene.title', 500, true),
        subtitle: string(raw.subtitle, 'scene.subtitle', 500),
        credit: string(raw.credit, 'scene.credit', 2048),
        style: songTitleStyle(raw.style)
      };
    }
    if (raw.layout === 'canvas') {
      exactKeys(raw, ['background','canvas','cueId','kind','layout','objects','schemaVersion','sourceKind'], 'scene');
      if (!global.SyncShowCanvasLayout) throw new Error('Canvas renderer is unavailable.');
      return {...common,objects:global.SyncShowCanvasLayout.normalizeCanvasObjects(raw.objects,(_code,message)=>{throw new TypeError(message)},(value,text)=>spans(value || [],text))};
    }
    if (raw.layout === 'picture') {
      exactKeys(raw, [
        'background',
        'canvas',
        'cueId',
        'kind',
        'layout',
        'picture',
        'schemaVersion',
        'sourceKind'
      ], 'scene');
      exactKeys(raw.picture, ['altText', 'assetId', 'attribution', 'fit', 'focalPoint'], 'scene.picture');
      exactKeys(raw.picture.focalPoint, ['x', 'y'], 'scene.picture.focalPoint');
      if (!ASSET_ID_PATTERN.test(raw.picture.assetId || '') || !FITS.has(raw.picture.fit)) {
        throw new TypeError('scene.picture is invalid');
      }
      return {
        ...common,
        picture: {
          assetId: raw.picture.assetId,
          fit: raw.picture.fit,
          focalPoint: {
            x: number(raw.picture.focalPoint.x, 'scene.picture.focalPoint.x', 0, 1),
            y: number(raw.picture.focalPoint.y, 'scene.picture.focalPoint.y', 0, 1)
          },
          altText: string(raw.picture.altText, 'scene.picture.altText', 500, true),
          attribution: string(raw.picture.attribution, 'scene.picture.attribution', 500)
        }
      };
    }
    if (raw.layout === 'video') {
      exactKeys(raw, [
        'background',
        'canvas',
        'cueId',
        'kind',
        'layout',
        'schemaVersion',
        'sourceKind',
        'video'
      ], 'scene');
      exactKeys(raw.video, ['assetId', 'fit', 'muted'], 'scene.video');
      if (!ASSET_ID_PATTERN.test(raw.video.assetId || '')
        || !FITS.has(raw.video.fit)
        || typeof raw.video.muted !== 'boolean') {
        throw new TypeError('scene.video is invalid');
      }
      return {
        ...common,
        video: {
          assetId: raw.video.assetId,
          fit: raw.video.fit,
          muted: raw.video.muted
        }
      };
    }
    exactKeys(raw, [
      'background',
      'canvas',
      'cueId',
      'current',
      'kind',
      'layout',
      'next',
      'schemaVersion',
      'sourceKind'
    ], 'scene');
    const current = validateScene(raw.current, raw.cueId);
    if (current.layout === 'singer-current-next'
      || current.sourceKind !== common.sourceKind
      || current.canvas.width !== common.canvas.width
      || current.canvas.height !== common.canvas.height) {
      throw new TypeError('Nested Singer scene identity is inconsistent');
    }
    return {
      ...common,
      current,
      next: singerNext(raw.next)
    };
  }

function normalizeBodyOutline(rows, body) {
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > 240) throw new TypeError('Invalid outline paragraphs');
  let expected = 0;
  return rows.map(row => {
    if (!row || typeof row !== 'object' || Object.keys(row).sort().join(',') !== 'end,prefixEnd,start'
      || ![row.start,row.end,row.prefixEnd].every(Number.isSafeInteger)
      || row.start !== expected || row.end < row.start || row.end > body.length
      || row.prefixEnd < row.start || row.prefixEnd > row.end) throw new TypeError('Invalid outline boundaries');
    const prefix = body.slice(row.start,row.prefixEnd);
    if (prefix && !/^(?:[IVXLCDM]+|\d+|[A-Za-zА-Яа-яЁё]+)[.)][ \t]+$/u.test(prefix.trimStart())) throw new TypeError('Invalid outline prefix');
    expected = row.end + 1;
    if (row.end < body.length && body[row.end] !== '\n') throw new TypeError('Invalid outline paragraph end');
    if (row === rows[rows.length-1] && row.end !== body.length) throw new TypeError('Incomplete outline');
    return {start:row.start,end:row.end,prefixEnd:row.prefixEnd};
  });
}

  function appendStyledText(target, text, textSpans, paragraphGap) {
    // Keep Scripture starts together even across emphasis boundaries.
    const atoms=[...text.matchAll(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+[ \t\u00a0\u2060]+[^\s⁰¹²³⁴⁵⁶⁷⁸⁹]+/gu)].map(m=>({start:m.index,end:m.index+m[0].length}));
    const boundaries=[...new Set([0,text.length,...textSpans.flatMap(s=>[s.start,s.end]),...atoms.flatMap(a=>[a.start,a.end])])].sort((a,b)=>a-b);
    let parent=target;
    for(let index=0;index<boundaries.length-1;index++) {
      const start=boundaries[index],end=boundaries[index+1];
      if(atoms.some(atom=>atom.start===start)) {parent=document.createElement('span');parent.className='native-verse-start';Object.assign(parent.style,{whiteSpace:'nowrap',overflowWrap:'normal',wordBreak:'normal'});target.appendChild(parent)}
      const span=textSpans.find(s=>s.start<=start&&s.end>=end);
      const value=text.slice(start,end), rendered=paragraphGap ? value.replace(/\r\n|\r|\n/g,'\n\n') : value;
      if(!span) parent.appendChild(document.createTextNode(rendered));
      else {
        const element=document.createElement('span');
        if(span.foreground)element.style.color=span.foreground;
        if(span.background)element.style.backgroundColor=span.background;
        if(span.weight)element.style.fontWeight=span.weight;
        if(span.italic!==undefined)element.style.fontStyle=span.italic?'italic':'normal';
        if(span.underline!==undefined)element.style.textDecoration=span.underline?'underline':'none';
        if(span.fontScale)element.style.fontSize=`${span.fontScale}em`;
        element.appendChild(document.createTextNode(rendered));parent.appendChild(element);
      }
      if(atoms.some(atom=>atom.end===end))parent=target;
    }
  }

  function appendOutline(target, scene) {
    for(const row of scene.bodyOutline) {
      const element=document.createElement('div');element.className='native-outline-row';
      Object.assign(element.style,{display:'grid',gridTemplateColumns:'max-content minmax(0,1fr)',alignItems:'start',textAlign:'left'});
      for(const [start,end,marker] of [[row.start,row.prefixEnd,true],[row.prefixEnd,row.end,false]]) {
        const part=document.createElement('div');part.className=marker?'native-outline-marker':'native-outline-text';
        Object.assign(part.style,{minWidth:'0',whiteSpace:marker?'pre':'pre-wrap',overflowWrap:marker?'normal':'anywhere'});
        const styles=scene.bodySpans.filter(s=>s.start<end&&s.end>start).map(s=>({...s,start:Math.max(start,s.start)-start,end:Math.min(end,s.end)-start}));
        appendStyledText(part,scene.body.slice(start,end),styles,false);element.appendChild(part);
      }
      target.appendChild(element);
    }
  }

  function fitSurface(host, surface, logicalCanvas, reservation = 0) {
    // client dimensions precede the demo's 90-degree presentation transform.
    const bounds = host.clientWidth && host.clientHeight
      ? { width: host.clientWidth, height: host.clientHeight }
      : host.getBoundingClientRect();
    const scale = Math.min(bounds.width / logicalCanvas.width, bounds.height / logicalCanvas.height);
    if (!Number.isFinite(scale) || scale <= 0) throw new Error('Native cue output has no display area');
    surface.style.width = `${Math.floor(logicalCanvas.width * scale)}px`;
    surface.style.height = `${Math.floor(logicalCanvas.height * (1 - reservation) * scale)}px`;
    // Keep the full-width frame in its original position, taking the caption
    // band out of the content height instead of scaling the entire slide.
    surface.style.top = `${-logicalCanvas.height * reservation * scale / 2}px`;
    return scale;
  }

  function logicalCanvasScale(logicalCanvas) {
    return Math.min(
      logicalCanvas.width / 1920,
      logicalCanvas.height / 1080
    );
  }

  function scaledTextMinimum(minimum, logicalCanvas) {
    return Math.max(
      14,
      Math.round(minimum * Math.min(1, logicalCanvasScale(logicalCanvas)))
    );
  }

  function scaledSongTextRange(preferred, minimum, logicalCanvas) {
    const logicalScale = logicalCanvasScale(logicalCanvas);
    const selectedPreferred = Math.max(18, Math.round(preferred * logicalScale));
    return {
      preferred: selectedPreferred,
      minimum: Math.max(
        14,
        Math.min(selectedPreferred, Math.round(minimum * logicalScale))
      )
    };
  }

  function captionBodySize(style, reservation) {
    const name = reservation === .12 ? 'ticker' : reservation === .29 ? 'lowerThird' : '';
    const size = name ? style.captionBodySizes?.[name] : undefined;
    return size ? Math.min(size, style.bodySize) : 0;
  }

  function fitText(element, preferred, minimum, scale) {
    const fits = () => (
      element.scrollWidth <= element.clientWidth + 2
      && element.scrollHeight <= element.clientHeight + 2
    );
    for (let size = preferred; size > minimum; size -= 2) {
      element.style.fontSize = `${size * scale}px`;
      if (fits()) return size;
    }
    element.style.fontSize = `${minimum * scale}px`;
    if (!fits()) {
      throw new Error('Native cue text does not fit the selected preset');
    }
    return minimum;
  }

  let textMeasureContext;
  function textBottomOverhang(element, size, lineHeight) {
    // The planner budgets line boxes. With tight leading, Chromium's scroll
    // bounds also include the font box below the last line. Measure that extra
    // space instead of rejecting a fixed-size reading that fits its line budget.
    textMeasureContext ||= document.createElement('canvas').getContext('2d');
    const style = getComputedStyle(element);
    textMeasureContext.font = `${style.fontWeight} ${size}px ${style.fontFamily}`;
    const metrics = textMeasureContext.measureText('Ag');
    return Math.max(0, (metrics.fontBoundingBoxAscent + metrics.fontBoundingBoxDescent - size * lineHeight) / 2);
  }

  function buildStageText(scene) {
    const element = document.createElement('div');
    element.className = 'stage-current-text';
    const body = document.createElement('div');
    body.className = 'native-scene-body';
    appendStyledText(body, scene.body, scene.bodySpans || [], scene.style.paragraphGap);
    Object.assign(body.style, { color: scene.style.bodyForeground, fontWeight: scene.style.bodyWeight,
      textAlign: scene.style.bodyAlign,
      whiteSpace: scene.sourceKind === 'song' ? 'pre' : 'pre-wrap',
      overflowWrap: scene.sourceKind === 'song' ? 'normal' : 'anywhere',
      lineHeight: String(1 + scene.style.lineSpacingPercent / 100) });
    let heading = null;
    if (scene.style.showTitle && scene.title) {
      heading = document.createElement('div');
      heading.className = 'stage-current-heading';
      appendStyledText(heading, scene.title, scene.titleSpans || [], false);
      Object.assign(heading.style, { color: scene.style.titleForeground, textAlign: scene.style.titleAlign, fontWeight: scene.style.titleWeight });
      element.append(heading);
    }
    element.append(body);
    return { element, relayout(scale = 1) {
      if (heading) {
        heading.style.height = `${element.clientHeight * .16}px`;
        fitText(heading, element.clientHeight * .14, 1, 1);
      }
      const height = element.clientHeight - (heading ? heading.offsetHeight : 0);
      body.style.height = `${height}px`;
      // Start at the available height and shrink only until every authored line
      // fits the width and all lines fit the current-text region.
      // Binary search avoids hundreds of layout reads when enlarging a short
      // stage passage. Each candidate must fit both dimensions without wrapping.
      let low = 1;
      let high = Math.max(1, Math.floor(height));
      if (scene.sourceKind === 'song' && scene.style.bodyMinimumSize === scene.style.bodySize) {
        high = Math.min(high, Math.max(1, Math.floor(scene.style.bodySize * scale)));
      }
      while (low < high) {
        const size = Math.ceil((low + high) / 2);
        body.style.fontSize = `${size}px`;
        if (body.scrollWidth <= body.clientWidth + 1 && body.scrollHeight <= body.clientHeight + 1) low = size;
        else high = size - 1;
      }
      body.style.fontSize = `${low}px`;
      settleFittedTextHeight(body, height);
    }};
  }

  function settleFittedTextHeight(element, maximumHeight) {
    element.style.height = 'auto';
    element.style.maxHeight = 'none';
    const naturalHeight = element.scrollHeight;
    const boundedMaximum = Math.max(0, Math.ceil(maximumHeight));
    element.style.height = `${Math.min(naturalHeight, boundedMaximum)}px`;
    element.style.maxHeight = `${boundedMaximum}px`;
  }

  function imageReady(image) {
    if (image.complete) {
      return image.naturalWidth > 0
        ? Promise.resolve()
        : Promise.reject(new Error('Native cue picture could not be decoded'));
    }
    return new Promise((resolve, reject) => {
      image.addEventListener('load', () => resolve(), { once: true });
      image.addEventListener('error', () => reject(new Error('Native cue picture could not be loaded')), {
        once: true
      });
    });
  }

  function videoReady(video) {
    if (video.readyState >= 2) return Promise.resolve();
    return new Promise((resolve, reject) => {
      video.addEventListener('loadeddata', () => resolve(), { once: true });
      video.addEventListener('error', () => reject(new Error('Native cue video could not be loaded')), {
        once: true
      });
    });
  }

  function buildScene(rawScene, options = {}) {
    const scene = validateScene(rawScene);
    let contentHeight = scene.canvas.height * (1 - (scene.captionReservation || 0));
    const host = document.createElement('div');
    host.className = 'native-scene-host';
    const surface = document.createElement('div');
    surface.className = `native-scene-surface native-scene-${scene.layout}`;
    surface.style.backgroundColor = scene.background;
    host.appendChild(surface);
    const children = [];
    const images = [];
    const videos = [];
    let videoState = scene.layout === 'video' ? 'armed' : 'not-video';

    function publishVideoState(nextState, error = '') {
      if (scene.layout !== 'video') return;
      videoState = nextState;
      options.onVideoState?.({
        cueId: scene.cueId,
        state: nextState,
        error
      });
    }

    if (scene.layout === 'canvas') {
      surface.style.overflow = 'hidden';
      for (const object of scene.objects) {
        const node = document.createElement('div'), f = object.frame;
        node.className = 'native-canvas-object';
        Object.assign(node.style,{position:'absolute',left:`${f.x*100}%`,top:`${f.y*100}%`,width:`${f.width*100}%`,height:`${f.height*100}%`,transform:`rotate(${f.rotation}deg)`,transformOrigin:'center',color:object.color || '#ffffff',lineHeight:'1.12',whiteSpace:'pre-wrap',overflowWrap:'break-word',textAlign:object.align || 'left',fontWeight:'400'});
        surface.appendChild(node);
        if (object.type === 'text') {
          appendStyledText(node,object.text,object.spans,false);
          children.push({relayout(scale){fitText(node,object.fontSize*scene.canvas.width/1920,1,scale);}});
        } else if (object.type === 'image') {
          const source=options.resolveAssetUrl?.(object.assetId);
          if(typeof source!=='string' || !/^(file:|blob:|data:image\/)/.test(source)) throw new Error('Canvas image asset is unavailable');
          const image=document.createElement('img');image.src=source;image.alt=object.altText;
          Object.assign(image.style,{width:'100%',height:'100%',objectFit:'contain'});node.appendChild(image);images.push(image);
        } else {
          const ns='http://www.w3.org/2000/svg', svg=document.createElementNS(ns,'svg'), shape=document.createElementNS(ns,object.type==='brace'?'path':'ellipse');
          svg.setAttribute('viewBox','0 0 100 100');svg.setAttribute('preserveAspectRatio','none');svg.style.width='100%';svg.style.height='100%';
          if(object.type==='brace')shape.setAttribute('d',global.SyncShowCanvasLayout.BRACE_PATH);
          else {shape.setAttribute('cx','50');shape.setAttribute('cy','50');shape.setAttribute('rx','47');shape.setAttribute('ry','47');}
          shape.setAttribute('fill',object.filled?object.color:'none');shape.setAttribute('stroke',object.color);shape.setAttribute('vector-effect','non-scaling-stroke');
          svg.appendChild(shape);node.appendChild(svg);
          children.push({relayout(scale){shape.setAttribute('stroke-width',String(object.lineWidth*scene.canvas.width/1920*scale));}});
        }
      }
    } else if (scene.layout === 'text') {
      if (scene.backgroundAssetId) {
        const source = options.resolveAssetUrl?.(scene.backgroundAssetId);
        if (!source) throw new Error('Slide background image is unavailable');
        const background = document.createElement('img');
        background.className = 'native-scene-background';
        background.style.filter = `brightness(${1 - (scene.backgroundDimOpacity ?? 0.55)})`;
        background.alt = '';
        background.src = source;
        surface.appendChild(background);
        images.push(background);
      }
      const style = scene.style;
      const titleMinimumSize = scaledTextMinimum(
        style.titleMinimumSize,
        scene.canvas
      );
      const bodyMinimumSize = scaledTextMinimum(
        scene.captionReservation ? Math.min(32, style.bodyMinimumSize) : style.bodyMinimumSize,
        scene.canvas
      );
      let title = null;
      if (style.showTitle && scene.title) {
        title = document.createElement('div');
        title.className = 'native-scene-title';
        appendStyledText(title, scene.title, scene.titleSpans || [], false);
        title.style.color = style.titleForeground;
        title.style.fontWeight = style.titleWeight;
        title.style.textAlign = style.titleAlign;
        surface.appendChild(title);
      }
      const bodyRegion = document.createElement('div');
      bodyRegion.className = 'native-scene-body-region';
      bodyRegion.classList.toggle('native-scene-body-top', style.bodyPosition === 'top');
      const body = document.createElement('div');
      body.className = 'native-scene-body';
      body.style.color = style.bodyForeground;
      body.style.fontWeight = style.bodyWeight;
      body.style.textAlign = style.bodyAlign;
      if (scene.songLanguageBreak !== undefined) {
        for (const [index, [start,end]] of [[0,scene.songLanguageBreak],[scene.songLanguageBreak+1,scene.body.length]].entries()) {
          const section = document.createElement('div');
          section.className = index ? 'native-song-secondary' : 'native-song-primary';
          if (index) Object.assign(section.style,{marginTop:'.22em',lineHeight:`${(1 + style.lineSpacingPercent / 100) * .85}em`});
          const sectionSpans = scene.bodySpans.filter(span => span.end > start && span.start < end).map(span => ({...span,start:Math.max(span.start,start)-start,end:Math.min(span.end,end)-start}));
          appendStyledText(section, scene.body.slice(start,end), sectionSpans, false);
          body.appendChild(section);
        }
      } else if(scene.bodyOutline) appendOutline(body,scene);
      else appendStyledText(body, scene.body, scene.bodySpans, style.paragraphGap);
      bodyRegion.appendChild(body);
      surface.appendChild(bodyRegion);
      let credit = null;
      if (scene.credit) {
        credit = document.createElement('div');
        credit.className = 'native-scene-credit';
        credit.textContent = scene.credit;
        Object.assign(credit.style, { position: 'absolute', left: '2%', width: '96%', bottom: '2%', color: style.bodyForeground, fontWeight: '400', textAlign: 'center', whiteSpace: 'pre-wrap', lineHeight: '1.15' });
        surface.appendChild(credit);
      }
      children.push({
        relayout(scale) {
          let titleBottom = 0;
          if (title) {
            title.style.left = `${(100 - style.titleWidthPercent) / 2}%`;
            title.style.top = `${style.titleTopPercent}%`;
            title.style.width = `${style.titleWidthPercent}%`;
            const titleMaximumHeight = contentHeight * 0.16 * scale;
            title.style.height = `${titleMaximumHeight}px`;
            title.style.lineHeight = '1.18';
            fitText(title, style.titleSize, titleMinimumSize, scale);
            settleFittedTextHeight(title, titleMaximumHeight);
            titleBottom = (title.offsetTop + title.offsetHeight) / scale;
          }
          if (credit && style.creditAlign) credit.style.textAlign = style.creditAlign;
          const configuredBodyTop = contentHeight * style.bodyTopPercent / 100;
          const logicalTop = style.bodyPosition === 'top' && titleBottom > 0
            ? Math.max(configuredBodyTop, titleBottom + contentHeight * 0.04)
            : configuredBodyTop;
          const lineHeight = 1 + style.lineSpacingPercent / 100;
          const bottomOverhang = textBottomOverhang(body, style.bodySize, lineHeight);
          let logicalRegionHeight = style.bodyPosition === 'top'
            ? Math.min(
                style.bodyHeight + bottomOverhang,
                // Match the planner's 24px bottom inset at the 1080p canvas.
                Math.max(50, contentHeight - logicalTop - contentHeight * 24 / 1080)
              )
            : contentHeight * style.bodyRegionHeightPercent / 100;
          if (credit) logicalRegionHeight = Math.min(logicalRegionHeight, Math.max(50, contentHeight * (scene.quoteCredit ? .74 : .84) - logicalTop));
          const logicalFitHeight = style.bodyPosition === 'top'
            ? logicalRegionHeight
            : Math.min(
                style.bodyHeight, logicalRegionHeight,
                contentHeight * (style.showTitle
                  ? style.bodyRegionHeightPercent
                  : Math.max(10, style.bodyRegionHeightPercent - 2)) / 100
              );
          bodyRegion.style.left = `${(100 - style.bodyWidthPercent) / 2}%`;
          bodyRegion.style.top = `${logicalTop * scale}px`;
          bodyRegion.style.width = `${style.bodyWidthPercent}%`;
          bodyRegion.style.height = `${logicalRegionHeight * scale}px`;
          body.style.lineHeight = String(lineHeight);
          const bodyMaximumHeight = logicalFitHeight * scale;
          body.style.height = `${bodyMaximumHeight}px`;
          const minimum = scene.captionReservation || runtimeCaptionReservation ? scaledTextMinimum(Math.min(32, style.bodyMinimumSize), scene.canvas) : bodyMinimumSize;
          // While a caption band is shown, start every slide of the group at the
          // group's precomputed caption size so the whole song shrinks together.
          const captionSize = captionBodySize(style, Math.max(scene.captionReservation || 0, options.nestedCaptionLayout ? 0 : runtimeCaptionReservation));
          fitText(body, captionSize || style.bodySize, captionSize ? Math.min(captionSize, minimum) : minimum, scale);
          settleFittedTextHeight(body, bodyMaximumHeight);
          if (credit) {
            credit.style.height = `${contentHeight * .10 * scale}px`;
            const creditScale = Math.min(1, scene.canvas.width / 1920, scene.canvas.height / 1080);
            fitText(credit, scene.quoteCredit ? parseFloat(body.style.fontSize) / scale : Math.max(8, 26 * creditScale), Math.max(6, (scene.quoteCredit ? 32 : 18) * creditScale), scale);
            settleFittedTextHeight(credit, contentHeight * .10 * scale);
            if (scene.quoteCredit) { credit.style.textAlign = style.creditAlign || 'right'; credit.style.bottom = 'auto'; credit.style.top = `${Math.min(surface.clientHeight * .98 - credit.offsetHeight, bodyRegion.offsetTop + body.offsetHeight + surface.clientHeight * .035)}px`; }
          }
        }
      });
    } else if (scene.layout === 'song-title') {
      const style = scene.style;
      const titleSizes = scaledSongTextRange(
        style.titleSize,
        style.titleMinimumSize,
        scene.canvas
      );
      const subtitleSizes = scaledSongTextRange(
        style.subtitleSize,
        style.subtitleMinimumSize,
        scene.canvas
      );
      const creditSizes = scaledSongTextRange(
        style.creditSize,
        style.creditMinimumSize,
        scene.canvas
      );
      const titleRegion = document.createElement('div');
      titleRegion.className = 'native-song-title-region';
      const title = document.createElement('div');
      title.className = 'native-song-title-text';
      title.style.textAlign = style.titleAlign || 'center';
      title.textContent = scene.title;
      title.style.color = style.titleForeground;
      title.style.fontWeight = style.titleWeight;
      titleRegion.appendChild(title);
      let subtitle = null;
      if (scene.subtitle) {
        subtitle = document.createElement('div');
        subtitle.className = 'native-song-title-subtitle';
        subtitle.style.textAlign = style.subtitleAlign || 'center';
        subtitle.textContent = scene.subtitle;
        subtitle.style.color = style.subtitleForeground;
        subtitle.style.fontWeight = style.subtitleWeight;
        titleRegion.appendChild(subtitle);
      }
      surface.appendChild(titleRegion);
      let credit = null;
      if (scene.credit) {
        credit = document.createElement('div');
        credit.className = 'native-song-title-credit';
        credit.style.textAlign = style.creditAlign || 'right';
        credit.textContent = scene.credit;
        credit.style.color = style.creditForeground;
        credit.style.fontWeight = style.creditWeight;
        surface.appendChild(credit);
      }
      children.push({
        relayout(scale) {
          titleRegion.style.left = '0';
          titleRegion.style.top = `${style.titleTopPercent}%`;
          titleRegion.style.width = '100%';
          titleRegion.style.height = `${style.titleRegionHeightPercent}%`;
          titleRegion.style.gap = `${contentHeight * 0.025 * scale}px`;
          const titleShare = subtitle ? 0.58 : 1;
          title.style.width = `${style.titleWidthPercent}%`;
          const titleMaximumHeight =
            contentHeight * style.titleRegionHeightPercent / 100
            * titleShare * scale;
          title.style.height = `${titleMaximumHeight}px`;
          fitText(title, titleSizes.preferred, titleSizes.minimum, scale);
          settleFittedTextHeight(title, titleMaximumHeight);
          if (subtitle) {
            subtitle.style.width = `${style.subtitleWidthPercent}%`;
            const subtitleMaximumHeight =
              contentHeight * style.titleRegionHeightPercent / 100
              * 0.36 * scale;
            subtitle.style.height = `${subtitleMaximumHeight}px`;
            fitText(
              subtitle,
              subtitleSizes.preferred,
              subtitleSizes.minimum,
              scale
            );
            settleFittedTextHeight(subtitle, subtitleMaximumHeight);
          }
          if (credit) {
            credit.style.right = `${style.creditRightPercent}%`;
            credit.style.bottom = `${style.creditBottomPercent}%`;
            credit.style.width = `${style.creditWidthPercent}%`;
            const creditMaximumHeight = contentHeight * 0.18 * scale;
            credit.style.height = `${creditMaximumHeight}px`;
            fitText(credit, creditSizes.preferred, creditSizes.minimum, scale);
            settleFittedTextHeight(credit, creditMaximumHeight);
          }
        }
      });
    } else if (scene.layout === 'picture') {
      const source = options.resolveAssetUrl?.(scene.picture.assetId);
      if (typeof source !== 'string' || !/^(file:|blob:|data:image\/)/.test(source)) {
        throw new Error('Native cue picture asset is unavailable');
      }
      const image = document.createElement('img');
      image.className = 'native-scene-picture';
      image.alt = scene.picture.altText;
      image.src = source;
      image.style.objectFit = scene.picture.fit === 'stretch'
        ? 'fill'
        : scene.picture.fit === 'fill' ? 'cover' : 'contain';
      image.style.objectPosition = `${scene.picture.focalPoint.x * 100}% ${scene.picture.focalPoint.y * 100}%`;
      surface.appendChild(image);
      images.push(image);
      if (scene.picture.attribution) {
        const attribution = document.createElement('div');
        attribution.className = 'native-scene-attribution';
        attribution.textContent = scene.picture.attribution;
        surface.appendChild(attribution);
        children.push({
          relayout(scale) {
            attribution.style.fontSize = `${24 * scale}px`;
          }
        });
      }
    } else if (scene.layout === 'video') {
      const source = options.resolveAssetUrl?.(scene.video.assetId);
      if (typeof source !== 'string' || !/^(file:|blob:|data:image\/)/.test(source)) {
        throw new Error('Native cue video asset is unavailable');
      }
      const video = document.createElement('video');
      video.className = 'native-scene-video';
      video.src = source;
      video.preload = 'auto';
      video.playsInline = true;
      video.controls = false;
      video.muted = scene.video.muted;
      video.style.objectFit = scene.video.fit === 'stretch'
        ? 'fill'
        : scene.video.fit === 'fill' ? 'cover' : 'contain';
      video.addEventListener('playing', () => publishVideoState('playing'));
      video.addEventListener('pause', () => {
        if (!video.ended && videoState !== 'armed') publishVideoState('paused');
      });
      video.addEventListener('ended', () => publishVideoState('ended'));
      video.addEventListener('error', () => publishVideoState('error', 'Video playback failed'));
      surface.appendChild(video);
      videos.push(video);
    } else if (scene.layout === 'singer-current-next') {
      const currentHost = document.createElement('div');
      currentHost.className = 'native-singer-current';
      const current = scene.current.layout === 'text'
        ? buildStageText(scene.current) : buildScene(scene.current, {...options, nestedCaptionLayout:true});
      currentHost.appendChild(current.element);
      const next = document.createElement('div');
      next.className = 'native-singer-next';
      const nextText = document.createElement('span');
      nextText.className = 'native-singer-next-text';
      next.appendChild(nextText);
      next.classList.add(`native-singer-${scene.next.state}`);
      next.dataset.nextState = scene.next.state;
      nextText.textContent = scene.next.state === 'text'
        ? scene.next.text
        : scene.next.state === 'end' ? 'End of presentation' : '';
      next.style.color = scene.next.state === 'end' ? '#6b7280' : '#f8fafc';
      next.style.fontWeight = scene.next.state === 'end' ? '400' : '500';
      surface.append(currentHost, next);
      children.push(current);
      children.push({
        relayout(scale) {
          next.style.borderTopWidth = `${Math.max(4, contentHeight * 0.011 * scale)}px`;
          // Prefer the current cue's typography, bounded by the next-line
          // region when the presentation is reduced above a caption band.
          const primary = currentHost.querySelector('.native-scene-body')
            || currentHost.querySelector('.native-song-title-text')
            || currentHost.querySelector('.native-scene-title');
          const typography = primary ? global.getComputedStyle(primary) : null;
          const preferred = Number.parseFloat(typography?.fontSize) || contentHeight * 0.075 * scale;
          const nextStyle = global.getComputedStyle(next);
          const availableHeight = next.clientHeight
            - (Number.parseFloat(nextStyle.paddingTop) || 0)
            - (Number.parseFloat(nextStyle.paddingBottom) || 0);
          nextText.style.height = `${availableHeight}px`;
          fitText(nextText, Math.max(1, Math.min(preferred, Math.floor(availableHeight / 1.15))), 1, 1);
          settleFittedTextHeight(nextText, availableHeight);
          nextText.style.fontWeight = typography?.fontWeight || '600';
          nextText.style.fontFamily = typography?.fontFamily || 'inherit';
        }
      });
    }

    function relayout() {
      const reservation = Math.max(scene.captionReservation || 0, options.nestedCaptionLayout ? 0 : runtimeCaptionReservation);
      contentHeight = scene.canvas.height * (1 - reservation);
      const scale = fitSurface(host, surface, scene.canvas, reservation);
      for (const child of children) {
        if (typeof child.relayout === 'function') child.relayout(scale);
      }
      return scale;
    }

    async function prepare() {
      await Promise.all([
        ...images.map(imageReady),
        ...videos.map(videoReady)
      ]);
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      relayout();
      await Promise.all(children
        .filter(child => typeof child.prepare === 'function')
        .map(child => child.prepare()));
      relayout();
      if (scene.layout === 'video') publishVideoState('armed');
    }

    async function playVideo() {
      if (scene.layout !== 'video') {
        const nested = children.find(child => typeof child.videoState === 'function' && child.videoState() !== 'not-video');
        return nested ? nested.playVideo() : false;
      }
      const video = videos[0];
      if (video.ended) video.currentTime = 0;
      try {
        await video.play();
        publishVideoState('playing');
        return true;
      } catch (error) {
        publishVideoState('error', error instanceof Error ? error.message : 'Video playback failed');
        throw error;
      }
    }

    function pauseVideo() {
      if (scene.layout !== 'video') {
        const nested = children.find(child => typeof child.videoState === 'function' && child.videoState() !== 'not-video');
        return nested ? nested.pauseVideo() : false;
      }
      const video = videos[0];
      video.pause();
      if (!video.ended && videoState !== 'armed') publishVideoState('paused');
      return true;
    }

    function stopVideo() {
      if (scene.layout !== 'video') {
        const nested = children.find(child => typeof child.videoState === 'function' && child.videoState() !== 'not-video');
        return nested ? nested.stopVideo() : false;
      }
      const video = videos[0];
      video.pause();
      try {
        video.currentTime = 0;
      } catch (_error) {
        // A media element may reject seeking while it is being detached.
      }
      publishVideoState('armed');
      return true;
    }

    const relayoutForCaptions = () => { if (host.isConnected !== false) relayout(); };
    captionLayouts.add(relayoutForCaptions);
    function destroy() {
      captionLayouts.delete(relayoutForCaptions);
      for (const video of videos) {
        video.pause();
        video.removeAttribute('src');
        video.load();
      }
      for (const child of children) child.destroy?.();
    }

    return {
      element: host,
      scene,
      prepare,
      relayout,
      videoState: () => {
        if (scene.layout === 'video') return videoState;
        const nested = children.find(child => typeof child.videoState === 'function' && child.videoState() !== 'not-video');
        return nested ? nested.videoState() : 'not-video';
      },
      playVideo,
      pauseVideo,
      stopVideo,
      destroy
    };
  }

  global.SyncShowNativeCueRenderer = Object.freeze({
    buildScene,
    setCaptionReservation,
    validateScene
  });
})(window);
