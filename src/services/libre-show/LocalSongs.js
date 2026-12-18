'use strict';

// Songs of libre.show on this computer alone (no church server): the song pages read and save
// them as they would the church's song records, and the editor finds and adds them as it would the
// church's library. They are kept with the songs the classic layout's planner makes here
// (local-presentation-songs), one file per song, each language as a song document.

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { atomicWriteFile, ensurePrivateDirectory, readFileNoFollow } = require('../project/StorageSafety');
const { parseSongDocument, serializeSongDocument } = require('../project/SongDocument');

const ID = /^local-song-[a-f0-9-]{36}$/;
const MAX_BYTES = 512 * 1024;
const LABEL = /^(?:\*.{1,60}\*|(?:verse|chorus|refrain|bridge|pre-?chorus|tag|intro|outro|ending|interlude|куплет|припев|бридж|мост|запев|окончание|кода)(?=[\s\d]|$).{0,40})$/iu; // (\b does not see Cyrillic word ends)
const EXTRA = ['tags', 'songbookVisibility', 'key', 'tempo', 'alternateTitles', 'description', 'rightsStatus', 'ccliNumber', 'copyright', 'rightsNotes', 'sourceUrl', 'chordSheet', 'russianChordSheet'];

const sha256 = value => crypto.createHash('sha256').update(value).digest('hex');

/** Lyrics as the song form holds them (labels on their own lines, blank lines between slides) → sections. */
function sectionsFromLyrics(lyrics) {
  const sections = [];
  let current = null;
  let slide = null;
  for (const raw of String(lyrics || '').replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trimEnd();
    if (!line.trim()) { slide = null; continue; }
    if (LABEL.test(line.trim())) {
      current = { label: line.trim().replace(/^\*(.*)\*$/, '$1'), slides: [] };
      sections.push(current); slide = null; continue;
    }
    if (!current) { current = { label: `Verse ${sections.length + 1}`, slides: [] }; sections.push(current); }
    if (!slide) { slide = { lines: [] }; current.slides.push(slide); }
    slide.lines.push(line);
  }
  return sections.filter(section => section.slides.length);
}

const markerFor = (label, at) => {
  const verse = /^verse\s+(\d{1,3})$/i.exec(label.trim());
  if (verse) return verse[1];
  const name = label.trim().replace(/\s+/g, ' ').slice(0, 60);
  return name || String(at + 1);
};

/** Sections → lyrics as the song form shows them. */
function lyricsFromSections(sections) {
  return sections.map(section => [section.label, section.slides.map(slide => slide.lines.join('\n')).join('\n\n')].filter(Boolean).join('\n')).join('\n\n');
}

class LocalSongs {
  constructor({ rootPath }) {
    this.rootPath = rootPath;
    this.ready = ensurePrivateDirectory(rootPath).then(root => { this.rootPath = root; });
  }

  async read(id) {
    await this.ready;
    if (!ID.test(String(id))) throw Object.assign(new Error('Song not found.'), { status: 404 });
    let buffer;
    try { ({ buffer } = await readFileNoFollow(path.join(this.rootPath, `${id}.json`), MAX_BYTES)); }
    catch (error) { throw Object.assign(new Error('Song not found.'), { status: error.code === 'ENOENT' ? 404 : 400 }); }
    const item = JSON.parse(buffer.toString('utf8'));
    if (item.syncId !== id || !Array.isArray(item.syncDocuments)) throw Object.assign(new Error('That saved song is damaged.'), { status: 400 });
    return item;
  }

  async all() {
    await this.ready;
    const items = [];
    for (const name of await fs.readdir(this.rootPath)) {
      if (!name.endsWith('.json') || !ID.test(name.slice(0, -5))) continue;
      try { items.push(await this.read(name.slice(0, -5))); } catch { /* a damaged file is skipped */ }
    }
    return items.filter(item => item.status !== 'archived').sort((a, b) => String(a.title).localeCompare(String(b.title)));
  }

  documents(item) {
    return Object.fromEntries(item.syncDocuments.map(document => {
      const song = parseSongDocument(document.source, { fileName: `${document.id}.md` });
      return [song.language === 'ru' ? 'ru' : 'en', song];
    }));
  }

  /** The editor's library list: { syncId, title, russianTitle, previewSections }. */
  async libraryList() {
    return (await this.all()).map(item => {
      const { syncDocuments, ...rest } = item;
      const previewSections = syncDocuments.map(document => {
        const song = parseSongDocument(document.source, { fileName: `${document.id}.md` });
        return { language: song.language, label: song.sections[0]?.label || '', lines: song.sections[0]?.slides[0]?.lines.slice(0, 4) || [] };
      });
      return { ...rest, documentCount: syncDocuments.length, previewSections };
    });
  }

  /** A song as the church's song records look to the song pages. */
  record(item) {
    const documents = this.documents(item);
    const record = {
      id: item.syncId, syncId: item.syncId,
      title: item.title || documents.en?.title || documents.ru?.title || '',
      russianTitle: item.russianTitle || documents.ru?.title || '',
      lyrics: documents.en ? lyricsFromSections(documents.en.sections) : '',
      russianLyrics: documents.ru ? lyricsFromSections(documents.ru.sections) : '',
      authors: documents.en?.authors || documents.ru?.authors || [],
      defaultSongLanguage: item.defaultSongLanguage || (documents.ru ? 'ru' : 'en'),
      updatedAt: item.updatedAt,
      status: item.status || 'published'
    };
    for (const field of EXTRA) if (item[field] !== undefined) record[field] = item[field];
    record.tags ||= [];
    record.songbookVisibility ||= 'members';
    return record;
  }

  async write(syncId, record, before = null) {
    const merged = { ...(before ? this.record(before) : {}), ...record };
    const languages = [['ru', merged.russianLyrics, merged.russianTitle || merged.title], ['en', merged.lyrics, merged.title || merged.russianTitle]]
      .map(([language, lyrics, title]) => ({ language, title, sections: sectionsFromLyrics(lyrics) }))
      .filter(entry => entry.sections.length);
    if (!languages.length) throw Object.assign(new Error('Add the words in at least one language.'), { status: 400, field: 'lyrics' });
    if (!String(merged.title || merged.russianTitle || '').trim()) throw Object.assign(new Error('Give the song a title.'), { status: 400, field: 'title' });
    const authors = Array.isArray(merged.authors) ? merged.authors.map(String).filter(Boolean).slice(0, 64) : [];
    const syncDocuments = languages.map((entry, index) => {
      const id = `${syncId}-${entry.language}`;
      const source = serializeSongDocument({
        schemaVersion: 1, id, title: String(entry.title || 'Untitled song').slice(0, 200), language: entry.language,
        translationOf: index ? `${syncId}-${languages[0].language}` : null, authors,
        // A verse's marker is its number; any other part (Chorus, Bridge) is marked by its name, as the church keeps them.
        sections: entry.sections.map((section, at) => ({ id: `section-${at + 1}`, marker: markerFor(section.label, at), label: section.label.slice(0, 60), slides: section.slides }))
      });
      parseSongDocument(source, { fileName: `${id}.md` });
      return { id, source, revision: sha256(source) };
    });
    const item = {
      syncId, syncVersion: (before?.syncVersion || 0) + 1,
      title: String(merged.title || merged.russianTitle).trim(), russianTitle: String(merged.russianTitle || '').trim(),
      defaultSongLanguage: merged.defaultSongLanguage === 'en' ? 'en' : 'ru',
      rightsStatus: merged.rightsStatus || 'private', visibility: 'private', status: merged.status === 'archived' ? 'archived' : 'published',
      updatedAt: new Date().toISOString(), syncDocuments
    };
    for (const field of EXTRA) if (merged[field] !== undefined) item[field] = merged[field];
    await this.ready;
    await atomicWriteFile(path.join(this.rootPath, `${syncId}.json`), JSON.stringify(item), { rootPath: this.rootPath, maximumBytes: MAX_BYTES });
    return item;
  }

  create(record) { return this.write(`local-song-${crypto.randomUUID()}`, record); }

  async update(id, changes) {
    const before = await this.read(id);
    if (changes.status === 'archived' && Object.keys(changes).length === 1) {
      const item = { ...before, status: 'archived', updatedAt: new Date().toISOString() };
      await atomicWriteFile(path.join(this.rootPath, `${id}.json`), JSON.stringify(item), { rootPath: this.rootPath, maximumBytes: MAX_BYTES });
      return item;
    }
    return this.write(id, changes, before);
  }
}

module.exports = { LocalSongs, sectionsFromLyrics, lyricsFromSections };
