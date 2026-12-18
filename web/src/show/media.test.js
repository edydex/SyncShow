import { describe, expect, test } from 'vitest'
import { mediaSections, pairLabel, serviceHeading, uploadedItem } from './media.js'

const record = (letter, altText, kind = 'image') => ({ id: `sha256:${letter.repeat(64)}`, kind, fileName: `${altText}.jpg`, altText })
const item = (key, title, extra = {}) => ({ key, kind: 'image', title, uses: 1, assets: { '*': record(key, title) }, service: { syncId: 's2', title: 'Second Sunday', date: '2026-12-13' }, ...extra })

describe('Media in libre.show', () => {
  test('in parts: kept at the top, not used yet, then by the service that last showed each', () => {
    const items = [item('a', 'Welcome', { pinned: true, uses: 22 }), item('b', 'Retreat', { uses: 0, service: null }), item('c', 'Sermon picture'),
      item('d', 'Ephesians 24', { service: { syncId: 's1', title: 'First Sunday', date: '2026-12-06' } }), item('e', 'Trailer', { kind: 'video' })]
    expect(mediaSections(items).map(section => [section.title.replace(/^\w+, /, ''), section.items.map(found => found.title)])).toEqual([
      ['Kept at the top', ['Welcome']], ['Not used yet', ['Retreat']], ['December 13 · Second Sunday', ['Sermon picture', 'Trailer']], ['December 6 · First Sunday', ['Ephesians 24']]])
    expect(mediaSections(items, { search: 'ephes' }).flatMap(section => section.items.map(found => found.title))).toEqual(['Ephesians 24'])
    expect(mediaSections(items, { kind: 'video' }).flatMap(section => section.items.map(found => found.title))).toEqual(['Trailer'])
    // A file's own name finds it too.
    expect(mediaSections([item('f', 'Closing', { assets: { '*': record('f', 'wotbc-closing-2026') } })], { search: 'wotbc' })).toHaveLength(1)
  })

  test('a pair says which languages it has; one file everywhere says nothing', () => {
    expect(pairLabel({ assets: { english: record('a', 'welcome-en'), russian: record('b', 'welcome-ru'), media: record('b', 'welcome-ru') } })).toBe('EN · RU')
    expect(pairLabel({ assets: { english: record('a', 'x'), russian: record('a', 'x') } })).toBe('')
    expect(pairLabel(uploadedItem(record('c', 'retreat')))).toBe('')
  })

  test('a service is headed by its day, and the year only when it isn’t this year', () => {
    expect(serviceHeading({ title: 'Morning service', date: `${new Date().getFullYear()}-12-13` })).toMatch(/^\w+day, December 13 · Morning service$/)
    expect(serviceHeading({ title: 'Morning service', date: '2019-12-15' })).toBe('Sunday, December 15, 2019 · Morning service')
    expect(serviceHeading(null)).toBe('Used before')
  })
})
