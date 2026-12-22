import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CacheService } from '~/shared/cache/cache.service'
import { Sup022Adapter, sup022Plan } from './sup022.provider'
import { FixtureSup022Source } from './sup022.source'
import type { ISup022Source } from './sup022.source'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const fixtures = new FixtureSup022Source(join(__dirname, 'fixtures', 'sup-022'))

describe('SUP-022 eSIM catalog', () => {
  it('lists only countries that have tariffs, priced in their own sums', async () => {
    const provider = new Sup022Adapter(fixtures)

    expect(await provider.countries()).toEqual([{ code: 'TR', plans: 7, fromUsd: 1.61, fromUzs: 19550 }])
  })

  it('keeps volume, days, networks and the retail price of a tariff', async () => {
    const plans = await new Sup022Adapter(fixtures).plans('TR')
    const ten = plans.find(plan => plan.id === 'globi:tr-010gb-030d')

    expect(plans).toHaveLength(7)
    expect(ten).toEqual({
      id: 'globi:tr-010gb-030d',
      country: 'TR',
      title: '10GB - 30 days',
      dataMb: 10240,
      days: 30,
      wholesaleUsd: 8.51,
      retailUzs: 103040,
      networks: ['Turk Telekom (Avea)'],
    })
  })

  it('treats an «Unlim» tariff as unlimited', async () => {
    const plan = await new Sup022Adapter(fixtures).plan('globi:tr-unlim-010d')

    expect(plan?.dataMb).toBeNull()
    expect(plan?.days).toBe(10)
  })

  it('drops tariffs without a price or a period', () => {
    expect(sup022Plan({ id: 'x:tr-1', name: '1GB', validity: 0, price_usd: '2' }, 'tr')).toBeNull()
    expect(sup022Plan({ id: 'x:tr-1', name: '1GB', validity: 7, price_usd: '0' }, 'tr')).toBeNull()
  })

  it('never issues an eSIM itself', async () => {
    const provider = new Sup022Adapter(fixtures)

    expect(provider.canIssue).toBe(false)
    await expect(provider.issue()).rejects.toThrow('partner cabinet')
  })

  it('asks the supplier once and serves the rest from the cache', async () => {
    let calls = 0
    const counting: ISup022Source = { get: async (path, query) => { calls++; return fixtures.get(path, query) } }
    const provider = new Sup022Adapter(counting, new CacheService())

    await provider.plans('tr')
    await provider.plans('tr')

    expect(calls).toBe(1)
  })
})
