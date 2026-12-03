import { describe, expect, it } from 'vitest'
import type { IOffer } from './models/Offer'
import type { IFlightSegment, ISupplierOfferDetails } from './contracts/details'
import { presentDetails, transferKind } from './offer-details'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const offer = {
  checkIn: '2026-12-13',
  departureTime: '03:00',
  price: { source: { amount: 1000, currency: 'USD' }, uzs: { amount: 12_070_000, currency: 'UZS', basis: 'operator', rate: 12070 } },
} as unknown as IOffer

const flight = (date: string, departTime: string): IFlightSegment => ({
  date, route: 'Ташкент → Фукуок', airline: 'CENTRUM AIRLINES', number: 'C6535', aircraft: 'A321 Neo',
  departTime, departAirport: 'TAS', arriveTime: '12:00', arriveAirport: 'PQC', nextDay: false,
  seats: 'few', cabin: 'Эконом', baggageKg: 20, handLuggageKg: 7,
})

const raw: ISupplierOfferDetails = {
  included: [
    { kind: 'flight', text: 'Ташкент -> Фукуок, ECONOM', from: '2026-12-13', to: '2026-12-13' },
    { kind: 'hotel', text: 'Grand Liza Hotel 3*, Standard/2Adl, BB', from: '2026-12-13', to: '2026-12-20' },
    { kind: 'insurance', text: 'Вьетнам, NEO Insurance - 20 000/Silver', from: null, to: null },
    { kind: 'insurance', text: 'Вьетнам, NEO Insurance - COVID', from: null, to: null },
    { kind: 'transfer', text: 'Трансфер: ARRIVAL GROUP PQC AIRPORT TO HOTEL', from: null, to: null },
    { kind: 'service', text: 'Экскурсия: Discount voucher 5% (summer promo 5)', from: null, to: null },
    { kind: 'service', text: 'Экскурсия: Обзорная по острову (Kompas Tour) GDS', from: null, to: null },
  ],
  extras: [
    { group: 'Доплата', title: 'Fast Track по прилёте', date: '2026-12-13', amount: 110, currency: 'USD' },
    { group: 'eSIM', title: 'AIRALO Discover 3GB', date: null, amount: 9, currency: 'USD' },
    { group: 'Трансфер', title: '(Ind) Sharjah arpt. (Airport - Hotel - Airport) [Sedan] (Шарджа—>Шарджа)', date: null, amount: 950_000, currency: 'UZS' },
    { group: 'Доплата', title: 'Lounge', date: null, amount: 40, currency: 'EUR' },
  ],
  flights: [flight('2026-12-13', '03:00'), flight('2026-12-13', '09:50'), flight('2026-12-20', '13:30'), flight('2026-12-20', '18:00')],
}

describe('offer details for travellers', () => {
  const details = presentDetails(raw, offer, ['Kompas Tour', 'kompastour'])

  it('keeps what is included without hotel lines, insurer names, promo vouchers or operator names', () => {
    expect(details.included).toEqual([
      { kind: 'flight', text: 'Ташкент → Фукуок' },
      { kind: 'insurance', text: '' },
      { kind: 'transfer', text: '', transfer: 'group' },
      { kind: 'service', text: 'Экскурсия: Обзорная по острову' },
    ])
  })

  it('prices extras in sums at the operator rate, hides our own product and drops prices it cannot convert', () => {
    expect(details.extras).toEqual([
      { id: 'x0', group: 'Доплата', title: 'Fast Track по прилёте', date: '2026-12-13', uzs: 1_328_000 },
      { id: 'x2', group: 'Трансфер', title: 'Sharjah arpt. (Airport - Hotel - Airport) [Sedan]', date: null, uzs: 950_000 },
    ])
  })

  it('keeps the outbound flight that matches the departure time and every return option', () => {
    expect(details.flights.map(item => `${item.date} ${item.departTime}`)).toEqual(['2026-12-13 03:00', '2026-12-20 13:30', '2026-12-20 18:00'])
    expect(details.departureTime).toBe('03:00')
  })

  it('keeps all outbound options when the departure time is unknown', () => {
    const unknown = presentDetails(raw, { ...offer, departureTime: null } as IOffer, [])

    expect(unknown.flights).toHaveLength(4)
  })

  it('tells group from individual transfers', () => {
    expect(transferKind('(Grp) Dubai arpt.')).toBe('group')
    expect(transferKind('Individual transfer, VIP car')).toBe('individual')
    expect(transferKind('(Ind) Sharjah arpt. [Sedan]')).toBe('individual')
    expect(transferKind('Airport - Hotel')).toBe('other')
  })
})
