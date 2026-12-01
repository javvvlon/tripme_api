import { Inject, Injectable, Logger } from '@nestjs/common'
import type { OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { RatesService } from '~/modules/references/rates.service'
import type { IUzsRates } from '~/modules/references/rates.service'
import { SUPPLIERS } from '~/modules/suppliers/base/tokens'
import type { ISupplier } from '~/modules/suppliers/base/contracts'
import { OperatorEntity } from '~/modules/operators/operator.entity'
import { OperatorRateEntity } from '~/modules/operators/operator-rate.entity'
import { cleanContractRates, dayMinus } from '~/modules/operators/operator-rates.rules'
import { operatorTable } from './finance.rules'
import type { IRateTable, RateTable } from './finance.rules'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export const OPERATOR_WAIT_MS = 3000

export const FRESH_SNAPSHOT_DAYS = 2

export const PAST_LOOKBACK_DAYS = 3

export const CAPTURE_EVERY_MS = 60 * 60 * 1000

export const FIRST_CAPTURE_MS = 90 * 1000

export interface IOrderRates extends IRateTable {
  date: string | null
}

const utcDay = (): string => new Date().toISOString().slice(0, 10)

const hasRates = (table: RateTable): boolean => Object.keys(table).length > 0

@Injectable()
export class OperatorRatesService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(OperatorRatesService.name)

  private timers: NodeJS.Timeout[] = []

  private capturing = false

  constructor(
    @Inject(SUPPLIERS) private readonly suppliers: ISupplier[],
    private readonly cbu: RatesService,
    @InjectRepository(OperatorRateEntity) private readonly history: Repository<OperatorRateEntity>,
    @InjectRepository(OperatorEntity) private readonly operators: Repository<OperatorEntity>,
  ) {}

  onApplicationBootstrap(): void {
    if (process.env.NODE_ENV === 'test' || process.env.OPERATOR_RATES_CAPTURE === 'off') return

    const first = setTimeout(() => void this.capture(), FIRST_CAPTURE_MS)
    const every = setInterval(() => void this.capture(), CAPTURE_EVERY_MS)

    first.unref()
    every.unref()
    this.timers = [first, every]
  }

  onModuleDestroy(): void {
    for (const timer of this.timers) clearTimeout(timer)
  }

  async today(supplierId: string | null): Promise<IOrderRates> {
    const [current, live, contract] = await Promise.all([
      this.cbu.current().catch(() => null),
      this.live(supplierId),
      this.contractOf(supplierId),
    ])
    const operator = hasRates(live) ? live : await this.stored(supplierId, utcDay(), FRESH_SNAPSHOT_DAYS)
    const table = operatorTable(operator, current?.rates ?? {}, contract)

    return { ...table, date: table.operator.length || table.contract.length ? utcDay() : current?.date ?? null }
  }

  async past(day: string, supplierId: string | null = null): Promise<IOrderRates> {
    const [source, operator, contract] = await Promise.all([
      this.cbuOn(day),
      this.stored(supplierId, day, PAST_LOOKBACK_DAYS),
      this.contractOf(supplierId),
    ])
    const table = operatorTable(operator, source?.rates ?? {}, contract)

    return { ...table, date: table.operator.length || table.contract.length ? day : source?.date ?? day }
  }

  async capture(): Promise<number> {
    if (this.capturing) return 0

    this.capturing = true

    try {
      const taken = await Promise.all(this.suppliers.filter(supplier => supplier.uzsRates).map(supplier => this.live(supplier.ref.id)))

      return taken.filter(hasRates).length
    }
    finally {
      this.capturing = false
    }
  }

  private async cbuOn(day: string): Promise<IUzsRates | null> {
    try {
      return await this.cbu.on(day) ?? await this.cbu.current()
    }
    catch {
      return null
    }
  }

  private async live(supplierId: string | null): Promise<RateTable> {
    const rates = await this.operatorRates(supplierId)

    if (supplierId && hasRates(rates)) await this.remember(supplierId, rates)

    return rates
  }

  private async remember(supplierId: string, rates: RateTable): Promise<void> {
    const day = utcDay()
    const capturedAt = new Date()
    const rows = Object.entries(rates)
      .filter(([currency, rate]) => currency !== 'UZS' && Number.isFinite(rate) && rate > 0)
      .map(([currency, rate]) => ({ operator: supplierId, day, currency, rate: String(rate), capturedAt }))

    if (!rows.length) return

    try {
      await this.history.upsert(rows, ['operator', 'day', 'currency'])
    }
    catch (error) {
      this.logger.warn(`${supplierId} rates not stored: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  private async stored(supplierId: string | null, day: string, lookbackDays: number): Promise<RateTable> {
    if (!supplierId) return {}

    try {
      const rows: Array<{ currency: string, rate: string }> = await this.history
        .createQueryBuilder('r')
        .select(['r.currency AS currency', 'r.rate AS rate'])
        .distinctOn(['r.currency'])
        .where('r.operator = :supplierId', { supplierId })
        .andWhere('r.day <= :day', { day })
        .andWhere('r.day > :from', { from: dayMinus(day, lookbackDays) })
        .orderBy('r.currency')
        .addOrderBy('r.day', 'DESC')
        .addOrderBy('r.captured_at', 'DESC')
        .getRawMany()

      return Object.fromEntries(rows.map(row => [row.currency, Number(row.rate)]).filter(([, rate]) => Number(rate) > 0))
    }
    catch (error) {
      this.logger.warn(`${supplierId} stored rates unavailable: ${error instanceof Error ? error.message : String(error)}`)

      return {}
    }
  }

  private async contractOf(supplierId: string | null): Promise<RateTable> {
    if (!supplierId) return {}

    try {
      const row = await this.operators.findOne({ where: { slug: supplierId }, select: { id: true, contractRates: true } })

      return cleanContractRates(row?.contractRates) as RateTable
    }
    catch {
      return {}
    }
  }

  private async operatorRates(supplierId: string | null): Promise<RateTable> {
    const supplier = supplierId ? this.suppliers.find(item => item.ref.id === supplierId) : undefined

    if (!supplier?.uzsRates) return {}

    let timer: NodeJS.Timeout | undefined

    try {
      return await Promise.race([
        supplier.uzsRates(),
        new Promise<RateTable>((resolve) => {
          timer = setTimeout(() => resolve({}), OPERATOR_WAIT_MS)
          timer.unref()
        }),
      ])
    }
    catch (error) {
      this.logger.warn(`${supplierId} rates unavailable: ${String(error)}`)

      return {}
    }
    finally {
      clearTimeout(timer)
    }
  }
}
