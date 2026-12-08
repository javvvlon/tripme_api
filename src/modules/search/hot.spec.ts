import { describe, expect, it } from 'vitest'
import { daysUntil, earliestDeparture, isSupplierPromo, tashkentToday } from './hot'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
describe('«горящий» tours', () => {
  it('counts whole days to departure', () => {
    expect(daysUntil('2026-10-30', '2026-10-20')).toBe(10)
    expect(daysUntil('2026-10-20', '2026-10-20')).toBe(0)
  })

  it('starts departures at least 18 hours away and never today', () => {
    expect(earliestDeparture(new Date('2026-10-26T06:18:00Z'))).toBe('2026-10-27')
    expect(earliestDeparture(new Date('2026-10-26T15:00:00Z'))).toBe('2026-10-27')
    expect(earliestDeparture(new Date('2026-10-26T19:30:00Z'))).toBe('2026-10-28')
  })

  it('uses the Tashkent date, not UTC', () => {
    expect(tashkentToday(new Date('2026-10-20T20:30:00Z'))).toBe('2026-10-21')
  })
})

describe('operator promotions', () => {
  it('trusts the operator\'s own promo marks in the programme or fare', () => {
    expect(isSupplierPromo({ programme: 'Стамбул из Ташкента (GDS) .SPO45', price: 900 })).toBe(true)
    expect(isSupplierPromo({ programme: 'Измир из Ташкента (GDS) SPO', price: 900 })).toBe(true)
    expect(isSupplierPromo({ programme: 'Отдых в Стамбуле из Ташкента(GDS) Promo', price: 900 })).toBe(true)
    expect(isSupplierPromo({ fare: 'BASE_635_promo+ GDS/1597148', price: 900 })).toBe(true)
    expect(isSupplierPromo({ programme: 'Анталья. Акция раннего бронирования', price: 900 })).toBe(true)
    expect(isSupplierPromo({ programme: 'СПО Горящие туры ОАЭ', price: 900 })).toBe(true)
    expect(isSupplierPromo({ programme: 'Тур (спо)', price: 900 })).toBe(true)
    expect(isSupplierPromo({ programme: 'Испания, Госпожа Барселона', price: 900 })).toBe(false)
  })

  it('counts the operator\'s crossed-out price as a promotion', () => {
    expect(isSupplierPromo({ oldPrice: 1000, price: 900 })).toBe(true)
    expect(isSupplierPromo({ oldPrice: 900, price: 900 })).toBe(false)
  })

  it('ignores look-alike words and plain programmes', () => {
    expect(isSupplierPromo({ programme: 'Sport & Spa Resort', fare: 'BASE GDS/1597148', price: 900 })).toBe(false)
    expect(isSupplierPromo({ programme: 'Анталья из Ташкента', price: 900 })).toBe(false)
    expect(isSupplierPromo({ price: 900 })).toBe(false)
  })
})
