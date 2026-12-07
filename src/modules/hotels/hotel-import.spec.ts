import { describe, expect, it } from 'vitest'
import { applicable, countryOf, entriesFor, entryConflicts, importItemsOf, patchOf, planImport, readImportItem } from './hotel-import'
import type { IImportCandidate } from './hotel-import'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const card = (changes: Partial<IImportCandidate> = {}): IImportCandidate => ({
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Panorama Naama Heights',
  altNames: [],
  kind: 'hotel',
  stars: 4,
  country: 'egypt',
  countryLabel: 'Египет',
  resort: 'Наама Бэй',
  address: '',
  lat: 27.916,
  lng: 34.322,
  airport: '',
  airportKm: null,
  transferMin: null,
  checkIn: '',
  checkOut: '',
  openedYear: null,
  renovatedYear: null,
  suitsFor: ['families'],
  amenities: { outdoor_pool: 2 },
  topAmenities: [],
  beachLine: '',
  beachType: '',
  beachM: null,
  territoryHa: null,
  photos: [],
  texts: { ru: { short: 'Отель на холме над Наама Бэй', about: '' } },
  archivedAt: null,
  ...changes,
})

describe('importItemsOf', () => {
  it('reads an array, a hotels wrapper, one object and a fenced block', () => {
    expect(importItemsOf('[{"name":"A"},{"name":"B"}]')).toHaveLength(2)
    expect(importItemsOf('{"hotels":[{"name":"A"}]}')).toHaveLength(1)
    expect(importItemsOf('{"name":"A"}')).toEqual([{ name: 'A' }])
    expect(importItemsOf('```json\n[{"name":"A"}]\n```')).toEqual([{ name: 'A' }])
  })

  it('throws on broken JSON', () => {
    expect(() => importItemsOf('{"name": ')).toThrow()
  })
})

describe('countryOf', () => {
  it('takes a slug, a Russian label or a common English name', () => {
    expect(countryOf('egypt')).toBe('egypt')
    expect(countryOf('Египет')).toBe('egypt')
    expect(countryOf('ОАЭ')).toBe('uae')
    expect(countryOf('United Arab Emirates')).toBe('uae')
    expect(countryOf('Türkiye')).toBe('turkey')
    expect(countryOf('Atlantis')).toBeNull()
  })
})

describe('readImportItem', () => {
  it('cleans values and explains what it dropped', () => {
    const item = readImportItem({
      name: ' Sunrise  Grand Select ',
      country: 'Египет',
      stars: '5*',
      kind: 'resort',
      beachLine: 1,
      check_in: '14.00',
      check_out: 'noon',
      amenities: { spa: true, outdoor_pool: 4, minibar: true },
      suits_for: ['families', 'pets'],
      texts: { ru: { short: 'x'.repeat(200), about: 'Описание' }, de: { short: 'Hallo' } },
      photos: ['https://example.com/1.jpg'],
      rating: 9.1,
    })

    expect(item.errors).toEqual([])
    expect(item.patch).toMatchObject({ name: 'Sunrise Grand Select', country: 'egypt', stars: 5, beachLine: '1', checkIn: '14:00', suitsFor: ['families'] })
    expect(item.patch.kind).toBeUndefined()
    expect(item.patch.amenities).toEqual({ spa: true, outdoor_pool: 4 })
    expect(item.patch.texts?.ru?.short).toHaveLength(160)

    const codes = item.warnings.map(note => `${note.code}:${note.field ?? ''}:${(note.values ?? []).join(',')}`)

    expect(codes).toEqual(expect.arrayContaining([
      'photos_ignored::',
      'unknown_fields::rating',
      'invalid:kind:resort',
      'invalid:checkOut:noon',
      'dropped:suitsFor:pets',
      'dropped:amenities:minibar',
      'dropped:texts:de',
      'clipped:texts.ru.short:',
    ]))
  })

  it('accepts amenities as a list and texts as plain strings', () => {
    const item = readImportItem({ name: 'A', country: 'egypt', amenities: ['spa', 'gym'], texts: { ru: 'Длинное описание' } })

    expect(item.patch.amenities).toEqual({ spa: true, gym: true })
    expect(item.patch.texts).toEqual({ ru: { short: '', about: 'Длинное описание' } })
  })

  it('rejects an unknown country and a broken id', () => {
    expect(readImportItem({ name: 'A', country: 'Atlantis' }).errors).toEqual([{ code: 'bad_country', values: ['Atlantis'] }])
    expect(readImportItem({ id: 'abc', name: 'A' }).errors).toEqual([{ code: 'bad_id', values: ['abc'] }])
  })
})

describe('planImport', () => {
  it('creates new hotels, updates matched ones and flags problems', () => {
    const plans = planImport([
      { name: 'Panorama Naama Heights Hotel', country: 'egypt', stars: 4, airport_km: 12 },
      { name: 'Brand New Resort', country: 'egypt', stars: 5 },
      { name: 'Brand New Resort', country: 'egypt', stars: 5 },
      { country: 'egypt' },
      'not a hotel',
    ], [card()])

    expect(plans.map(plan => plan.action)).toEqual(['update', 'create', 'invalid', 'invalid', 'invalid'])
    expect(plans[0]!.target?.id).toBe(card().id)
    expect(plans[2]!.errors).toEqual([{ code: 'duplicate', row: 2 }])
    expect(plans[3]!.errors).toEqual([{ code: 'no_name' }])
    expect(plans[4]!.errors).toEqual([{ code: 'not_object' }])
  })

  it('updates by id even without a country', () => {
    const [plan] = planImport([{ id: card().id, airport: 'SSH' }], [card()])

    expect(plan!.action).toBe('update')
    expect(plan!.entries).toEqual([{ field: 'airport', from: null, to: 'SSH', overwrite: false }])
  })

  it('offers a similar card instead of a silent duplicate', () => {
    const [plan] = planImport([{ name: 'Panorama Naama Heights Resort', country: 'egypt', stars: 4, resort: 'Наама Бэй' }], [card()])

    expect(plan!.action).toBe('create')
    expect(plan!.similar?.hotel.id).toBe(card().id)
  })

  it('flags an archived match', () => {
    const [plan] = planImport([{ name: 'Panorama Naama Heights', country: 'egypt' }], [card({ archivedAt: new Date() })])

    expect(plan!.action).toBe('update')
    expect(plan!.warnings).toEqual([{ code: 'archived' }])
  })
})

describe('entriesFor', () => {
  it('lists every field for a new card', () => {
    const { patch } = readImportItem({ name: 'A', country: 'egypt', stars: 4, amenities: { spa: true }, texts: { ru: { short: 'Коротко' } } })

    expect(entriesFor(patch, null).map(entry => entry.field)).toEqual(['name', 'stars', 'country', 'amenities.spa', 'texts.ru.short'])
  })

  it('fills empty fields, marks overwrites and keeps the card name', () => {
    const { patch } = readImportItem({
      name: 'Panorama Naama Heights Resort',
      country: 'egypt',
      stars: 5,
      airport: 'SSH',
      suits_for: ['couples'],
      amenities: { outdoor_pool: 3, spa: true },
      texts: { ru: { short: 'Новый текст', about: 'Описание' } },
    })
    const entries = entriesFor(patch, card())
    const byField = Object.fromEntries(entries.map(entry => [entry.field, entry]))

    expect(byField.name).toBeUndefined()
    expect(byField.country).toBeUndefined()
    expect(byField.altNames).toEqual({ field: 'altNames', from: [], to: ['Panorama Naama Heights Resort'], overwrite: false })
    expect(byField.stars).toMatchObject({ from: 4, to: 5, overwrite: true })
    expect(byField.airport).toMatchObject({ from: null, to: 'SSH', overwrite: false })
    expect(byField.suitsFor).toMatchObject({ to: ['families', 'couples'], overwrite: false })
    expect(byField['amenities.outdoor_pool']).toMatchObject({ from: 2, to: 3, overwrite: true })
    expect(byField['amenities.spa']).toMatchObject({ from: null, to: true, overwrite: false })
    expect(byField['texts.ru.short']).toMatchObject({ overwrite: true })
    expect(byField['texts.ru.about']).toMatchObject({ from: null, overwrite: false })

    expect(applicable(entries, false).some(entry => entry.overwrite)).toBe(false)
    expect(applicable(entries, true)).toHaveLength(entries.length)
  })
})

describe('patchOf and entryConflicts', () => {
  it('merges amenities and texts into the current card', () => {
    const current = card()
    const patch = patchOf(current, [
      { field: 'amenities.spa', from: null, to: true, overwrite: false },
      { field: 'texts.ru.about', from: null, to: 'Описание', overwrite: false },
      { field: 'texts.en.short', from: null, to: 'On a hill', overwrite: false },
      { field: 'airport', from: null, to: 'SSH', overwrite: false },
    ])

    expect(patch.amenities).toEqual({ outdoor_pool: 2, spa: true })
    expect(patch.texts).toEqual({ ru: { short: 'Отель на холме над Наама Бэй', about: 'Описание' }, en: { short: 'On a hill', about: '' } })
    expect(patch.airport).toBe('SSH')
    expect(current.texts.en).toBeUndefined()
  })

  it('reports fields someone changed after the preview', () => {
    const entries = [
      { field: 'airport', from: null, to: 'SSH', overwrite: false },
      { field: 'stars', from: 4, to: 5, overwrite: true },
    ]

    expect(entryConflicts(card({ airport: 'HRG' }), entries)).toEqual(['airport'])
    expect(entryConflicts(card(), entries)).toEqual([])
  })

  it('treats empty lists as unchanged when updating a similar card', () => {
    const current = card({ name: 'Consul Hotel', country: 'azerbaijan', resort: 'г. Баку', lat: null, lng: null, altNames: [], suitsFor: [], amenities: {}, texts: {} })
    const [plan] = planImport([{ name: 'Consul Hotel Baku', country: 'azerbaijan', stars: 4, resort: 'г. Баку', suits_for: ['business'], amenities: { gym: true } }], [current])
    const entries = plan!.similar!.entries

    expect(plan!.action).toBe('create')

    expect(entries.map(entry => entry.field)).toEqual(expect.arrayContaining(['altNames', 'suitsFor', 'amenities.gym']))
    expect(entryConflicts(current, entries)).toEqual([])
  })
})
