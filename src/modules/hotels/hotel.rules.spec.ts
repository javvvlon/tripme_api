import { describe, expect, it } from 'vitest'
import { briefOf, cleanPatch, completenessOf, conflictsOf, diffOf, publishProblems } from './hotel.rules'
import type { HotelPatch, IHotelShape } from './hotel.rules'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const photo = (n: number) => ({ url: `https://cdn.example.com/hotels/${n}.jpg`, category: 'territory' as const, caption: {} })

const base = (changes: Partial<IHotelShape> = {}): IHotelShape => ({
  id: 'h1',
  name: 'Rixos Premium Belek',
  altNames: [],
  kind: 'hotel',
  stars: 5,
  country: 'turkey',
  countryLabel: 'Турция',
  resort: 'Белек',
  address: '',
  lat: 36.85,
  lng: 31.05,
  airport: '',
  airportKm: null,
  transferMin: null,
  checkIn: '',
  checkOut: '',
  openedYear: null,
  renovatedYear: null,
  suitsFor: [],
  amenities: {},
  topAmenities: [],
  beachLine: '',
  beachType: '',
  beachM: null,
  territoryHa: null,
  photos: [1, 2, 3, 4, 5].map(photo),
  texts: { ru: { short: 'Большой семейный отель у моря', about: '' } },
  ...changes,
})

describe('cleanPatch', () => {
  it('keeps only fields that were sent', () => {
    expect(cleanPatch({ name: '  Rixos  ' })).toEqual({ name: 'Rixos' })
  })

  it('drops unknown amenities, suits and top picks', () => {
    const patch = cleanPatch({
      amenities: { outdoor_pool: '3', spa: true, kids_club: '4–12', laser_tag: true, gym: false },
      suits_for: ['families', 'pirates'],
      top_amenities: ['spa', 'laser_tag', 'spa'],
    })

    expect(patch.amenities).toEqual({ outdoor_pool: 3, spa: true, kids_club: '4–12' })
    expect(patch.suitsFor).toEqual(['families'])
    expect(patch.topAmenities).toEqual(['spa'])
  })

  it('rejects out-of-range numbers instead of storing them', () => {
    expect(cleanPatch({ stars: 7, lat: 120, beach_m: -5 })).toEqual({ stars: null, lat: null, beachM: null })
  })

  it('keeps http photos once, with a known category', () => {
    const patch = cleanPatch({
      photos: [
        { url: 'https://cdn.example.com/1.jpg', category: 'pools', caption: { ru: ' Бассейн ' } },
        { url: 'https://cdn.example.com/1.jpg', category: 'beach' },
        { url: 'javascript:alert(1)', category: 'beach' },
        { url: 'https://cdn.example.com/2.jpg', category: 'nonsense' },
      ],
    })

    expect(patch.photos).toEqual([
      { url: 'https://cdn.example.com/1.jpg', category: 'pools', caption: { ru: 'Бассейн' } },
      { url: 'https://cdn.example.com/2.jpg', category: 'other', caption: {} },
    ])
  })

  it('trims texts to their limits and drops empty locales', () => {
    const patch = cleanPatch({ texts: { ru: { short: 'x'.repeat(400), about: 'Описание' }, uz: { short: ' ', about: '' } } })

    expect(patch.texts?.ru?.short).toHaveLength(160)
    expect(patch.texts?.uz).toBeUndefined()
  })
})

describe('publishProblems', () => {
  it('passes a card with basics, place, pin, five photos and a short text', () => {
    expect(publishProblems(base())).toEqual([])
  })

  it('names what is missing', () => {
    expect(publishProblems(base({ lat: null, photos: [photo(1)], texts: {} }))).toEqual(['pin', 'photos', 'short'])
  })

  it('does not ask stars of a villa', () => {
    expect(publishProblems(base({ kind: 'villa', stars: null }))).toEqual([])
    expect(publishProblems(base({ stars: null }))).toEqual(['basics'])
  })
})

describe('completenessOf', () => {
  it('counts ten checks', () => {
    expect(completenessOf(base()).score).toBe(6)
    expect(completenessOf(base()).missing).toEqual(['about', 'amenities', 'beach', 'translations'])
  })
})

describe('briefOf', () => {
  it('uses the first photo as the cover', () => {
    expect(briefOf(base())).toEqual({ id: 'h1', name: 'Rixos Premium Belek', stars: 5, kind: 'hotel', resort: 'Белек', cover: 'https://cdn.example.com/hotels/1.jpg', photos: 5 })
  })
})

describe('diffOf', () => {
  it('keeps only the fields whose value really changed', () => {
    const before = base()
    const changes = diffOf(before, { name: 'Rixos Premium Belek', stars: 4, resort: 'Кемер', altNames: [] })

    expect(changes).toEqual({
      stars: { from: 5, to: 4 },
      resort: { from: 'Белек', to: 'Кемер' },
    })
  })

  it('compares lists and nested values by content', () => {
    const before = base({ photos: [photo(1), photo(2)], amenities: { wifi: true } })
    const same = diffOf(before, { photos: [photo(1), photo(2)], amenities: { wifi: true } })
    const moved = diffOf(before, { photos: [photo(2), photo(1)] })

    expect(same).toEqual({})
    expect(Object.keys(moved)).toEqual(['photos'])
  })

  it('leaves the derived country label out of the history', () => {
    expect(diffOf(base(), { country: 'egypt', countryLabel: 'Египет' })).toEqual({ country: { from: 'turkey', to: 'egypt' } })
  })

  it('records a cleared value as null', () => {
    expect(diffOf(base(), { lat: null })).toEqual({ lat: { from: 36.85, to: null } })
  })
})

describe('conflictsOf', () => {
  it('flags a field another person changed after the editor loaded it', () => {
    const current = base({ photos: [photo(1), photo(2)] })
    const loaded = { photos: [photo(1), photo(2), photo(3)] }

    expect(conflictsOf(current, loaded, { photos: [photo(1), photo(3)] })).toEqual(['photos'])
  })

  it('lets edits to different fields through', () => {
    const current = base({ resort: 'Кемер' })

    expect(conflictsOf(current, { name: 'Rixos Premium Belek' }, { name: 'Rixos Premium Belek Resort' })).toEqual([])
  })

  it('ignores key order inside json columns', () => {
    const current = base({ amenities: { wifi: true, spa: true }, texts: { ru: { short: 'Тихо', about: '' } } })
    const loaded: HotelPatch = { amenities: { spa: true, wifi: true }, texts: { ru: { about: '', short: 'Тихо' } } }

    expect(conflictsOf(current, loaded, { amenities: { spa: true }, texts: { ru: { short: 'Шумно', about: '' } } })).toEqual([])
    expect(diffOf(current, { amenities: { spa: true, wifi: true } })).toEqual({})
  })

  it('skips fields the editor sent no base for', () => {
    expect(conflictsOf(base(), {}, { stars: 3 })).toEqual([])
  })
})
