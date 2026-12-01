import { describe, expect, it } from 'vitest'
import { BadRequestException } from '@nestjs/common'
import { cleanContractRates, contractRatesOf, dayMinus, siteRatesOf } from './operator-rates.rules'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
describe('contract rates', () => {
  it('accepts sums with spaces or a comma and keeps the other currency', () => {
    expect(contractRatesOf({ USD: '12 150,5' }, { EUR: 13_400 })).toEqual({ USD: 12_150.5, EUR: 13_400 })
    expect(contractRatesOf({ EUR: 13_520 }, {})).toEqual({ EUR: 13_520 })
  })

  it('clears a currency with an empty value and ignores unknown ones', () => {
    expect(contractRatesOf({ USD: '', RUB: 140 }, { USD: 12_100, EUR: 13_400 })).toEqual({ EUR: 13_400 })
    expect(contractRatesOf({ EUR: null }, { EUR: 13_400 })).toEqual({})
  })

  it('refuses rates outside a believable sum range', () => {
    for (const value of [0, 12.15, '12a', 2_000_000]) {
      expect(() => contractRatesOf({ USD: value })).toThrow(BadRequestException)
    }
    expect(() => contractRatesOf('12000')).toThrow(BadRequestException)
  })

  it('reads stored rates defensively', () => {
    expect(cleanContractRates({ USD: '12100', EUR: -1, KZT: 25 })).toEqual({ USD: 12_100 })
    expect(cleanContractRates(null)).toEqual({})
  })
})

describe('site rates', () => {
  it('reports the latest capture and every currency', () => {
    expect(siteRatesOf([
      { currency: 'USD', rate: '12160.0000', day: '2026-12-01', captured_at: '2026-12-01T08:00:00Z' },
      { currency: 'EUR', rate: '13430.0000', day: '2026-12-01', captured_at: '2026-12-01T09:00:00Z' },
    ])).toEqual({ day: '2026-12-01', captured_at: '2026-12-01T09:00:00.000Z', rates: { USD: 12_160, EUR: 13_430 } })
    expect(siteRatesOf([])).toBeNull()
  })

  it('reads the day whether the driver returns text or a date', () => {
    expect(siteRatesOf([{ currency: 'USD', rate: 12_000, day: new Date(2026, 11, 1), captured_at: new Date('2026-12-01T09:00:00Z') }])?.day).toBe('2026-12-01')
  })

  it('counts days back across month ends', () => {
    expect(dayMinus('2026-12-01', 3)).toBe('2026-11-28')
  })
})
