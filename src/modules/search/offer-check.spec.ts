import { describe, expect, it } from 'vitest'
import { Availability, SupplierState } from './contracts/search'
import type { SupplierStatus } from './contracts/search'
import type { IOffer } from './models/Offer'
import { judgeOffer, offerToShow, parseOfferId, pinOfferHotel, variantsOf } from './offer-check'
import type { SearchCriteria } from './contracts/search'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const ID = 'easybooking:25171:20261213:6:1:1683:853'

const offer = (id: string, uzs: number, overrides: Partial<IOffer> = {}): IOffer => {
  const [supplier, hotel, , nights] = id.split(':')

  return {
    id,
    supplier: { id: supplier!, name: 'Operator' },
    hotelName: 'Akka Alinda',
    hotelStars: 4,
    hotelSupplierCode: hotel!,
    hotelSlug: null,
    hotelUrl: null,
    bookingUrl: null,
    district: null,
    checkIn: '2026-12-13',
    nights: Number(nights),
    mealCode: null,
    mealName: null,
    roomName: null,
    adults: 2,
    children: 0,
    price: { source: { amount: uzs / 12000, currency: 'USD' }, uzs: { amount: uzs, rate: 12000, basis: 'operator' } },
    availability: Availability.Available,
    availabilityNote: null,
    flightNote: null,
    refundable: null,
    programme: null,
    fare: null,
    oldPrice: null,
    instantConfirm: false,
    bestPrice: false,
    ...overrides,
  } as IOffer
}

const done: SupplierStatus = { supplier: { id: 'easybooking', name: 'Operator' }, state: SupplierState.Done, offers: 3 }

describe('offer ids', () => {
  it('reads the operator, hotel, stay and choice from a search offer id', () => {
    expect(parseOfferId(ID)).toEqual({ id: ID, supplier: 'easybooking', hotel: '25171', checkIn: '2026-12-13', nights: 6, meal: '1', room: '1683', tour: '853' })
  })

  it('rejects anything that is not a search offer id', () => {
    for (const bad of [undefined, '', 'easybooking:25171', 'Easy Booking:25171:20261213:6:1:1683:853', 'easybooking::20261213:6:1:1683:853', 'easybooking:25171:2026-12-13:6:1:1683:853', 'easybooking:25171:20261213:0:1:1683:853', `easybooking:${'9'.repeat(60)}:20261213:6:1:1683:853`]) {
      expect(parseOfferId(bad)).toBeNull()
    }
  })
})

describe('re-checking an offer', () => {
  const ref = parseOfferId(ID)!
  const room = offer('easybooking:25171:20261213:6:1:1700:853', 13_600_000, { roomName: 'Superior' })
  const meal = offer('easybooking:25171:20261213:6:2:1683:853', 12_900_000, { mealName: 'BB' })
  const otherHotel = offer('easybooking:9:20261213:6:1:1683:853', 9_000_000)
  const otherDay = offer('easybooking:25171:20261214:6:1:1683:853', 9_000_000, { checkIn: '2026-12-14' })
  const stopped = offer('easybooking:25171:20261213:6:3:1683:853', 11_000_000, { availability: Availability.Stopped })

  it('keeps the same price within a thousand sums and lists the other rooms and meals, cheapest first', () => {
    const check = judgeOffer(ref, [room, offer(ID, 12_418_000), meal, otherHotel, otherDay, stopped], done, 12_418_400, '2026-12-03T10:00:00.000Z')

    expect(check.state).toBe('same')
    expect(check.previous).toBeNull()
    expect(check.offer?.id).toBe(ID)
    expect(check.variants.map(item => item.id)).toEqual([ID, meal.id, room.id])
    expect(check.checkedAt).toBe('2026-12-03T10:00:00.000Z')
  })

  it('reports a new price together with the one the traveller saw', () => {
    const check = judgeOffer(ref, [offer(ID, 12_655_000)], done, 12_418_000, null)

    expect(check).toMatchObject({ state: 'changed', previous: 12_418_000 })
  })

  it('says the tour is gone only when the operator answered without the hotel on those dates', () => {
    expect(judgeOffer(ref, [otherHotel, otherDay, stopped], done, 12_418_000, null)).toMatchObject({ state: 'gone', offer: null, replaced: false })
    expect(judgeOffer(ref, [room], { ...done, state: SupplierState.Failed }, 12_418_000, null)).toMatchObject({ state: 'unknown', offer: null })
    expect(judgeOffer(ref, [], undefined, null, null).state).toBe('unknown')
  })

  it('stands in a same-price room the operator now lists in place of the exact one', () => {
    const twin = offer('easybooking:25171:20261213:6:1:1701:853', 12_418_000, { roomName: 'Superior DBL' })
    const check = judgeOffer(ref, [twin, meal], done, 12_418_000, null)

    expect(check).toMatchObject({ state: 'same', previous: null, replaced: true })
    expect(check.offer?.id).toBe(twin.id)
  })

  it('prefers the same meal and tour over a cheaper offer, and shows the price change', () => {
    const otherTour = offer('easybooking:25171:20261213:6:1:1683:900', 11_000_000)
    const check = judgeOffer(ref, [otherTour, meal, room], done, 12_418_000, null)

    expect(check).toMatchObject({ state: 'changed', previous: 12_418_000, replaced: true })
    expect(check.offer?.id).toBe(room.id)
    expect(offerToShow(ref, variantsOf(ref, [otherTour, meal]), done)?.id).toBe(otherTour.id)
  })

  it('keeps the exact offer whenever the operator still lists it', () => {
    expect(offerToShow(ref, variantsOf(ref, [room, offer(ID, 14_000_000)]), done)?.id).toBe(ID)
    expect(judgeOffer(ref, [room, offer(ID, 14_000_000)], done, 14_000_000, null).replaced).toBe(false)
  })

  it('treats a sold-out offer as gone', () => {
    const sold = offer(ID, 12_418_000, { availability: Availability.Stopped })

    expect(judgeOffer(ref, [sold], done, null, null).state).toBe('gone')
    expect(variantsOf(ref, [sold, room]).map(item => item.id)).toEqual([room.id])
  })
})

describe('pinOfferHotel', () => {
  const criteria: SearchCriteria = {
    from: 'tashkent',
    to: 'georgia',
    dateFrom: '2026-12-15',
    dateTo: '2026-12-15',
    nightsFrom: 7,
    nightsTo: 7,
    adults: 2,
    childrenAges: [],
    currency: 'USD',
    filters: { stars: [4], meals: [], resorts: [], hotels: ['orbicityofficialapartment'], suppliers: ['kompastour'] },
  }

  it('asks the operator by its own hotel code, not by the hotel name', () => {
    const ref = parseOfferId('kompastour:35770:20261215:7:8:87418:2899')!
    const pinned = pinOfferHotel(criteria, ref)

    expect(pinned.filters.hotelCodes).toEqual(['35770'])
    expect(pinned.filters.hotels).toEqual([])
  })

  it('keeps every other filter and leaves the input alone', () => {
    const pinned = pinOfferHotel(criteria, parseOfferId(ID)!)

    expect(pinned.filters.stars).toEqual([4])
    expect(pinned.filters.suppliers).toEqual(['kompastour'])
    expect(criteria.filters.hotels).toEqual(['orbicityofficialapartment'])
    expect(criteria.filters.hotelCodes).toBeUndefined()
  })
})
