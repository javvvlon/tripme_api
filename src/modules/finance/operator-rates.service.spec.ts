import { afterEach, describe, expect, it, vi } from 'vitest'
import { OperatorRatesService } from './operator-rates.service'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
interface IRow { operator: string, day: string, currency: string, rate: string, capturedAt: Date }

class History {
  rows: IRow[] = []

  async upsert(rows: IRow[]): Promise<void> {
    for (const row of rows) {
      const index = this.rows.findIndex(item => item.operator === row.operator && item.day === row.day && item.currency === row.currency)

      if (index >= 0) this.rows[index] = row
      else this.rows.push(row)
    }
  }

  createQueryBuilder() {
    const params: Record<string, string> = {}
    const builder = {
      select: () => builder,
      distinctOn: () => builder,
      where: (_: string, value: Record<string, string>) => (Object.assign(params, value), builder),
      andWhere: (_: string, value: Record<string, string>) => (Object.assign(params, value), builder),
      orderBy: () => builder,
      addOrderBy: () => builder,
      getRawMany: async () => {
        const matching = this.rows
          .filter(row => row.operator === params.supplierId && row.day <= params.day && row.day > params.from)
          .sort((a, b) => b.day.localeCompare(a.day) || b.capturedAt.getTime() - a.capturedAt.getTime())
        const latest = new Map<string, IRow>()

        for (const row of matching) if (!latest.has(row.currency)) latest.set(row.currency, row)

        return [...latest.values()].map(row => ({ currency: row.currency, rate: row.rate }))
      },
    }

    return builder
  }
}

const TODAY = '2026-12-01'

function setup(options: { live?: Record<string, number> | Error, contract?: Record<string, number>, cbu?: Record<string, number> | null } = {}) {
  const history = new History()
  const supplier = {
    ref: { id: 'crystalbay' },
    uzsRates: vi.fn(async () => {
      if (options.live instanceof Error) throw options.live

      return options.live ?? {}
    }),
  }
  const cbu = {
    current: vi.fn(async () => (options.cbu === null ? Promise.reject(new Error('blocked')) : { base: 'UZS', date: TODAY, rates: options.cbu ?? { USD: 12_000, EUR: 13_000 }, source: 'cbu' })),
    on: vi.fn(async (day: string) => (options.cbu === null ? null : { base: 'UZS', date: day, rates: options.cbu ?? { USD: 11_900, EUR: 12_900 }, source: 'cbu' })),
  }
  const operators = { findOne: vi.fn(async () => ({ id: 'o1', contractRates: options.contract ?? {} })) }
  const service = new OperatorRatesService([supplier] as never, cbu as never, history as never, operators as never)

  return { service, history, supplier }
}

describe('operator rates over time', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('keeps the live operator rate as today\'s snapshot', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(`${TODAY}T09:00:00Z`))
    const { service, history } = setup({ live: { USD: 12_200 } })

    const table = await service.today('crystalbay')

    expect(table.rates.USD).toBe(12_200)
    expect(table.operator).toEqual(['USD'])
    expect(table.date).toBe(TODAY)
    expect(history.rows).toEqual([expect.objectContaining({ operator: 'crystalbay', day: TODAY, currency: 'USD', rate: '12200' })])
  })

  it('falls back to the latest snapshot when the operator site is down, then to the contract rate', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(`${TODAY}T09:00:00Z`))
    const { service, history } = setup({ live: new Error('timeout'), contract: { EUR: 13_450 } })

    history.rows.push({ operator: 'crystalbay', day: '2026-11-30', currency: 'USD', rate: '12180', capturedAt: new Date('2026-11-30T20:00:00Z') })

    const table = await service.today('crystalbay')

    expect(table.rates).toEqual({ USD: 12_180, EUR: 13_450 })
    expect(table.operator).toEqual(['USD'])
    expect(table.contract).toEqual(['EUR'])
  })

  it('credits a back-dated payment at the operator rate of that day', async () => {
    const { service, history } = setup({ contract: { USD: 12_000 } })

    history.rows.push(
      { operator: 'crystalbay', day: '2026-11-20', currency: 'USD', rate: '12150', capturedAt: new Date('2026-11-20T08:00:00Z') },
      { operator: 'crystalbay', day: '2026-11-20', currency: 'USD', rate: '12150', capturedAt: new Date('2026-11-20T08:00:00Z') },
      { operator: 'crystalbay', day: '2026-11-25', currency: 'USD', rate: '12300', capturedAt: new Date('2026-11-25T08:00:00Z') },
    )

    const table = await service.past('2026-11-21', 'crystalbay')

    expect(table.rates.USD).toBe(12_150)
    expect(table.operator).toEqual(['USD'])
    expect(table.date).toBe('2026-11-21')
  })

  it('uses the contract rate for an old day without snapshots, and the central bank buffer only as the last resort', async () => {
    const withContract = setup({ contract: { USD: 12_050 } })
    const bare = setup({})

    expect((await withContract.service.past('2026-10-01', 'crystalbay')).rates.USD).toBe(12_050)

    const last = await bare.service.past('2026-10-01', 'crystalbay')

    expect(last.rates.USD).toBe(12_138)
    expect(last.operator).toEqual([])
    expect(last.contract).toEqual([])
  })

  it('captures every operator that publishes rates', async () => {
    const { service, history } = setup({ live: { USD: 12_200, EUR: 13_500 } })

    expect(await service.capture()).toBe(1)
    expect(history.rows.map(row => row.currency).sort()).toEqual(['EUR', 'USD'])
  })
})
