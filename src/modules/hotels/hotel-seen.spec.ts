import { describe, expect, it } from 'vitest'
import { Offer } from '~/modules/search/models/Offer'
import type { IOffer } from '~/modules/search/models/Offer'
import { collectHits, daysAgo, demandOf, hotelDemand, suggestedName } from './hotel-seen'
import type { ISupplierHit } from './hotel-seen'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const offer = (changes: Partial<IOffer> = {}) => new Offer({
  id: 'x',
  supplier: { id: 'kompas', name: 'Kompas' },
  hotelName: 'SANTA SOPHIA HOTEL 3*',
  hotelStars: 3,
  hotelSupplierCode: '20086',
  hotelSlug: null,
  hotelUrl: null,
  hotelGeo: { lat: 41.0, lng: 28.97 },
  bookingUrl: null,
  district: 'Султанахмет',
  checkIn: '2026-08-22',
  nights: 7,
  mealCode: 'BB',
  mealName: 'BB',
  roomName: 'Standard',
  adults: 2,
  children: 0,
  price: { source: { amount: 1340, currency: 'USD' }, uzs: { amount: 16_800_000, basis: 'cbu' } },
  availability: 'available',
  availabilityNote: null,
  flightNote: null,
  refundable: null,
  programme: null,
  fare: null,
  ...changes,
} as IOffer)

describe('collectHits', () => {
  it('counts one impression per hotel per search, however many offers it has', () => {
    const buffer = new Map<string, ISupplierHit>()

    collectHits(buffer, { to: 'turkey' }, [offer(), offer({ roomName: 'Family', mealName: 'HB' })], true)

    const hit = buffer.get('kompas:20086')!

    expect(hit.hits).toBe(1)
    expect(hit.country).toBe('turkey')
    expect(hit.resort).toBe('Султанахмет')
    expect([...hit.rooms]).toEqual(['Standard', 'Family'])
    expect(hit.lat).toBe(41.0)
  })

  it('records hotels without counting when the search was not a person', () => {
    const buffer = new Map<string, ISupplierHit>()

    collectHits(buffer, { to: 'turkey' }, [offer()], false)

    expect(buffer.get('kompas:20086')?.hits).toBe(0)
  })

  it('keeps the cheapest sum price', () => {
    const buffer = new Map<string, ISupplierHit>()

    collectHits(buffer, { to: 'turkey' }, [offer(), offer({ price: { source: { amount: 1000, currency: 'USD' }, uzs: { amount: 12_000_000, basis: 'cbu' } } as IOffer['price'] })], true)

    expect(buffer.get('kompas:20086')?.price).toBe(12_000_000)
  })

  it('skips excursions', () => {
    const buffer = new Map<string, ISupplierHit>()

    collectHits(buffer, { to: 'turkey', mode: 'excursions' }, [offer()], true)
    collectHits(buffer, { to: 'turkey' }, [offer({ product: 'excursion' })], true)

    expect(buffer.size).toBe(0)
  })
})

describe('demandOf', () => {
  it('sums only the recent days', () => {
    const now = new Date('2026-12-05T10:00:00Z')

    expect(demandOf({ '2026-12-05': 3, '2026-12-01': 2, '2026-11-20': 9 }, daysAgo(7, now))).toBe(5)
    expect(demandOf(null, daysAgo(7, now))).toBe(0)
  })

  it('counts a hotel sold by several operators once per search', () => {
    const now = new Date('2026-12-05T10:00:00Z')

    expect(hotelDemand([{ '2026-12-05': 3, '2026-12-04': 1 }, { '2026-12-05': 2, '2026-12-03': 4 }, null], daysAgo(7, now))).toBe(8)
  })
})

describe('suggestedName', () => {
  it('drops star marks, notes in brackets and category tails', () => {
    expect(suggestedName('Red Castle Hotel* 4*')).toBe('Red Castle Hotel')
    expect(suggestedName('Parrotel Aqua Park Resort SSH ****')).toBe('Parrotel Aqua Park Resort SSH')
    expect(suggestedName('Orchid Hotel Al Barsha (ex.Golden Tulip Al Barsha)* 4*')).toBe('Orchid Hotel Al Barsha')
    expect(suggestedName('MOUNT ROYAL HOTEL ** (Dubai (Deira))')).toBe('Mount Royal Hotel')
    expect(suggestedName('Movenpick Hotel Apartments Al Mamzar Dubai. APARTMENT')).toBe('Movenpick Hotel Apartments Al Mamzar Dubai')
    expect(suggestedName('Rove City Centre (direct booking) 3*')).toBe('Rove City Centre')
  })

  it('keeps a word that is part of an all-caps name', () => {
    expect(suggestedName('SEA VIEW APARTMENTS')).toBe('Sea View Apartments')
    expect(suggestedName('Golden Sands 5 Hotel Apartments APARTMENT')).toBe('Golden Sands 5 Hotel Apartments')
  })
})
