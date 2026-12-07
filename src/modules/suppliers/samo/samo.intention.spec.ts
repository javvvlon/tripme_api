import { describe, expect, it } from 'vitest'
import { SamoSearchIntention } from './samo.intention'
import type { SearchCriteria } from '~/modules/search/contracts/search'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const criteria = (priceMin?: number, priceMax?: number, childrenAges: number[] = []): SearchCriteria => ({
  from: 'tashkent',
  to: 'turkey',
  dateFrom: '2026-12-01',
  dateTo: '2026-12-03',
  nightsFrom: 7,
  nightsTo: 7,
  adults: 2,
  childrenAges,
  currency: 'USD',
  filters: { stars: [], meals: [], resorts: [], hotels: [], suppliers: [], priceMin, priceMax },
})

const request = (rate: number | null, priceMin?: number, priceMax?: number) =>
  new SamoSearchIntention({ townFrom: '1', state: '2' }, 1, {}, rate).toRequest(criteria(priceMin, priceMax)) as Record<string, string>

describe('samo search request', () => {
  it('sends children ages the way the operator form does, youngest first', () => {
    const params = new SamoSearchIntention({ townFrom: '1', state: '2' }, 1).toRequest(criteria(undefined, undefined, [8, 3])) as Record<string, string>

    expect(params.CHILD).toBe('2')
    expect(params.AGES).toBe('3,8')
    expect(Object.keys(params).filter(key => /^AGE\d/.test(key))).toEqual([])
  })

  it('sends no ages for adults only', () => {
    const params = request(null)

    expect(params.CHILD).toBe('0')
    expect(params.AGES).toBeUndefined()
  })

  it('sends the sum range to the operator in its own currency at its own rate', () => {
    const params = request(12_100, 10_000_000, 12_000_000)

    expect([params.COSTMIN, params.COSTMAX]).toEqual(['826', '992'])
  })

  it('sends no price bounds without the operator rate, so the range is applied on our side', () => {
    const params = request(null, 10_000_000, 12_000_000)

    expect(params.COSTMIN).toBeUndefined()
    expect(params.COSTMAX).toBeUndefined()
  })
})

describe('samo search request pinned to one offer', () => {
  it('searches any room and meal unless codes are given', () => {
    const params = request(null)

    expect([params.ROOMS_ANY, params.ROOMS, params.MEALS_ANY, params.MEALS]).toEqual(['1', '', '1', ''])
  })

  it('sends the offer\'s own room and meal codes', () => {
    const base = criteria()
    const pinned: SearchCriteria = { ...base, filters: { ...base.filters, hotels: ['35770'], roomCodes: ['87418'], mealCodes: ['8'] } }
    const params = new SamoSearchIntention({ townFrom: '1', state: '2' }, 1).toRequest(pinned) as Record<string, string>

    expect([params.HOTELS_ANY, params.HOTELS]).toEqual(['0', '35770'])
    expect([params.ROOMS_ANY, params.ROOMS]).toEqual(['0', '87418'])
    expect([params.MEALS_ANY, params.MEALS]).toEqual(['0', '8'])
  })
})
