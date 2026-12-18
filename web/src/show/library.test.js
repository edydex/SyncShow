import { describe, expect, test } from 'vitest'
import { categoryNames, slideCount, songForm, songRecord, songRowChange } from './library.js'

describe('the song form', () => {
  test('a stored song becomes a form, and only what changed is sent back', () => {
    const song = { id: 7, title: 'Morning Light', russianTitle: 'Утренний свет', lyrics: 'One\n\nTwo', authors: ['A. Writer', 'B. Translator'], tempo: 96, tags: ['choir'], songbookVisibility: 'members' }
    const form = songForm(song)
    expect(form).toMatchObject({ authors: 'A. Writer, B. Translator', tempo: '96', tags: ['Choir'], defaultSongLanguage: 'ru', alternateTitles: '' })
    expect(songRecord(form, song)).toEqual({})
    const changed = { ...form, lyrics: 'One\n\nTwo\n\nThree', authors: 'A. Writer', title: '  Morning Light  ' }
    expect(songRecord(changed, song)).toEqual({ lyrics: 'One\n\nTwo\n\nThree', authors: ['A. Writer'] })
  })

  test('a new song sends every field, with lists and numbers as the server keeps them', () => {
    const record = songRecord({ ...songForm(), title: 'New', authors: 'One, Two\nThree', tempo: '' })
    expect(record).toMatchObject({ title: 'New', authors: ['One', 'Two', 'Three'], tempo: null, songbookVisibility: 'members', tags: [] })
  })

  test('categories read as the church names them, and the first three go back as older servers keep them', () => {
    expect(categoryNames(['choir', ' youth ', 'Youth', 'Worship  team', 'COMMUNAL', '', 3])).toEqual(['Choir', 'Youth', 'Worship team', 'Communal'])
    const song = { id: 8, title: 'Psalm', tags: ['Choir', 'Youth'] }
    const form = songForm(song)
    expect(form.tags).toEqual(['Choir', 'Youth'])
    expect(songRecord({ ...form, tags: ['Solo', 'Youth', 'Men’s group'] }, song)).toEqual({ tags: ['solo', 'Youth', 'Men’s group'] })
    expect(songRecord(songForm({ id: 9, title: 'Old', tags: ['solo'] }), { id: 9, title: 'Old', tags: ['solo'] })).toEqual({})
  })

  test('a row of the songs table sends only what changed', () => {
    const song = { id: 3, categories: ['Choir', 'Youth'], songbook: 'members' }
    expect(songRowChange(song, { categories: ['Youth', 'choir'], songbook: 'members' })).toEqual({})
    expect(songRowChange(song, { categories: ['Choir'], songbook: 'members' })).toEqual({ tags: ['choir'] })
    expect(songRowChange(song, { categories: ['Choir', 'Youth'], songbook: 'published' })).toEqual({ songbookVisibility: 'published' })
    expect(songRowChange(song, { categories: [], songbook: 'private' })).toEqual({ tags: [], songbookVisibility: 'private' })
  })

  test('blank lines separate slides', () => {
    expect(slideCount('Verse one\nline two\n\nChorus\nSing\n\n\nChorus')).toBe(3)
    expect(slideCount('')).toBe(0)
  })
})
