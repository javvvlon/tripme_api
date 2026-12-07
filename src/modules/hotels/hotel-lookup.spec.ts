import { describe, expect, it } from 'vitest'
import { resortLabel } from '~/modules/search/resorts'
import { canLookUp, directoryHits } from './hotel-lookup'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const catalog = [
  { code: '101', name: 'Rixos Premium Belek', stars: 5, kind: null, town: 'Белек' },
  { code: '102', name: 'RIXOS SUNGATE 5*', stars: 5, town: 'Кемер' },
  { code: '103', name: 'Rixos Downtown Antalya', stars: 5 },
  { code: '104', name: 'Barut Hemera', stars: 5, town: 'Сиде' },
  { code: '', name: 'Rixos Without Code', stars: 5 },
  { code: '105', name: 'Hotel', stars: 3 },
]

describe('directoryHits', () => {
  it('keeps the operator hotels whose name matches the typed words', () => {
    const hits = directoryHits('kompas', 'turkey', catalog, 'rixos')

    expect(hits.map(hit => hit.code)).toEqual(['101', '102', '103'])
  })

  it('matches every typed word as a word prefix, like the search typeahead', () => {
    expect(directoryHits('kompas', 'turkey', catalog, 'rix bel').map(hit => hit.code)).toEqual(['101'])
    expect(directoryHits('kompas', 'turkey', catalog, 'rixos kemer')).toEqual([])
  })

  it('turns the catalog town into the resort and keeps the raw name', () => {
    const [belek, , downtown] = directoryHits('kompas', 'turkey', catalog, 'rixos')

    expect(belek).toEqual({
      operator: 'kompas',
      code: '101',
      name: 'Rixos Premium Belek',
      stars: 5,
      kind: null,
      country: 'turkey',
      resort: resortLabel('Белек'),
      rawResort: 'Белек',
    })
    expect(downtown).toMatchObject({ resort: '', rawResort: '', kind: null })
  })

  it('skips rows without a code or with a name that is only noise', () => {
    const codes = directoryHits('kompas', 'turkey', catalog, 'hotel').map(hit => hit.code)

    expect(codes).not.toContain('')
    expect(codes).not.toContain('105')
  })
})

describe('canLookUp', () => {
  it('needs a country and at least three letters that are not noise', () => {
    expect(canLookUp('turkey', 'rix')).toBe(true)
    expect(canLookUp('', 'rixos')).toBe(false)
    expect(canLookUp('turkey', 'ri')).toBe(false)
    expect(canLookUp('turkey', 'the hotel')).toBe(false)
  })
})
