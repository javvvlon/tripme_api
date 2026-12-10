import { describe, expect, it } from 'vitest'
import { GiftTier, chosenTier, giftDueDay, giftLines, giftTierOf } from './gift.rules'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const order = { adults: 2, children: 1, checkIn: '2026-12-20', returnDate: '2026-12-27', nights: 7, country: 'AE' }

describe('gift by order total', () => {
  it('picks the tier from the total in sums', () => {
    expect(giftTierOf(0)).toBe(GiftTier.Basic)
    expect(giftTierOf(11_999_999)).toBe(GiftTier.Basic)
    expect(giftTierOf(12_000_000)).toBe(GiftTier.Plus)
    expect(giftTierOf(34_999_999)).toBe(GiftTier.Plus)
    expect(giftTierOf(35_000_000)).toBe(GiftTier.Premium)
  })

  it('lets staff override the suggested tier, and refuses an unknown one', () => {
    expect(chosenTier(undefined, 20_000_000)).toBe(GiftTier.Plus)
    expect(chosenTier('', 40_000_000)).toBe(GiftTier.Premium)
    expect(chosenTier('basic', 40_000_000)).toBe(GiftTier.Basic)
    expect(() => chosenTier('gold', 1)).toThrow('Unknown gift tier')
  })

  it('gives one 1 GB eSIM per adult under 12M', () => {
    const lines = giftLines(GiftTier.Basic, order)

    expect(lines.map(line => line.kind)).toEqual(['esim', 'esim'])
    expect(lines[0]).toMatchObject({ title: 'eSIM 1 ГБ', serviceStart: '2026-12-20', serviceEnd: '2026-12-27' })
    expect(lines.map(line => line.details.traveller)).toEqual([1, 2])
    expect(lines[0]!.details).toMatchObject({ gift: 'basic', data_gb: 1, country: 'AE' })
  })

  it('adds cancellation insurance from 12M, and extended cover with a lounge from 35M', () => {
    const plus = giftLines(GiftTier.Plus, order)
    const premium = giftLines(GiftTier.Premium, order)

    expect(plus.map(line => line.kind)).toEqual(['esim', 'esim', 'insurance'])
    expect(plus[0]!.title).toBe('eSIM 2 ГБ')
    expect(plus[2]!.details).toMatchObject({ cover: 'cancellation', travellers: 3 })
    expect(premium.map(line => line.kind)).toEqual(['esim', 'esim', 'insurance', 'lounge'])
    expect(premium[0]!.title).toBe('eSIM 3 ГБ')
    expect(premium[2]!.details).toMatchObject({ cover: 'extended' })
    expect(premium[3]).toMatchObject({ serviceStart: '2026-12-20', serviceEnd: '2026-12-20' })
  })

  it('still gives one eSIM when the party has no adults on file', () => {
    expect(giftLines(GiftTier.Basic, { ...order, adults: 0 })).toHaveLength(1)
  })

  it('counts the 48 hours from the Tashkent day', () => {
    expect(giftDueDay(new Date('2026-12-08T10:00:00Z'))).toBe('2026-12-10')
    expect(giftDueDay(new Date('2026-12-08T20:30:00Z'))).toBe('2026-12-11')
  })
})
