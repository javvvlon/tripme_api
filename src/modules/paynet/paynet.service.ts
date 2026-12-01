import { Injectable, Logger } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Between, DataSource, Repository } from 'typeorm'
import { FinanceService } from '~/modules/finance/finance.service'
import { PaymentMethod } from '~/modules/finance/finance.rules'
import { OrderStatus } from '~/modules/orders/order.entity'
import { ORDER_PREFIX, reference } from '~/shared/helpers/reference'
import { PaynetTransactionEntity } from './paynet-transaction.entity'
import { PAYNET_ORDER_FIELD, PAYNET_SERVICE_NAME, paynetConfig } from './paynet.config'
import {
  PaynetError,
  PaynetFault,
  PaynetState,
  maskName,
  orderNumberOf,
  parseStamp,
  paynetIdOf,
  sumOf,
  tashkentDay,
  tashkentStamp,
  tiyinFromSum,
  tiyinOf,
} from './paynet.rules'
import type { IRpcRequest } from './paynet.rules'

type Params = Record<string, unknown>

interface IPayableOrder {
  id: string
  orderNo: number
  ref: string
  name: string
  balanceTiyin: number
  depositTiyin: number
}

export interface IPaynetRow {
  uuid: string
  paynet_id: string
  provider_trn_id: number
  order: { uuid: string, ref: string }
  amount_uzs: number
  state: 'performed' | 'cancelled'
  performed_at: string
  cancelled_at: string | null
}

export interface IPaynetReport {
  enabled: boolean
  service: string
  service_id: number
  field: string
  from: string
  to: string
  received_uzs: number
  cancelled_uzs: number
  count: number
  rows: IPaynetRow[]
}

const CLOSED: string[] = [OrderStatus.Cancelled, OrderStatus.Completed]

const REPORT_LIMIT = 1000

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Injectable()
export class PaynetService {
  private readonly logger = new Logger(PaynetService.name)

  constructor(
    @InjectRepository(PaynetTransactionEntity) private readonly transactions: Repository<PaynetTransactionEntity>,
    private readonly finance: FinanceService,
    private readonly dataSource: DataSource,
  ) {}

  async handle(request: IRpcRequest): Promise<Record<string, unknown>> {
    switch (request.method) {
      case 'GetInformation': return this.information(request.params)
      case 'PerformTransaction': return this.perform(request.params)
      case 'CheckTransaction': return this.check(request.params)
      case 'CancelTransaction': return this.cancel(request.params)
      case 'GetStatement': return this.statement(request.params)
      default: throw new PaynetFault(PaynetError.MethodNotFound)
    }
  }

  async report(fromDay: string, toDay: string): Promise<IPaynetReport> {
    const config = paynetConfig()
    const from = new Date(`${fromDay}T00:00:00+05:00`)
    const to = new Date(`${toDay}T23:59:59.999+05:00`)
    const rows = await this.transactions.find({ where: { performedAt: Between(from, to) }, order: { performedAt: 'DESC' }, take: REPORT_LIMIT })
    const refs: Array<{ id: string, order_no: string, created_at: Date }> = rows.length
      ? await this.dataSource.query(`select id, order_no, created_at from orders where id = any($1::uuid[])`, [[...new Set(rows.map(row => row.orderId))]])
      : []
    const refOf = new Map(refs.map(row => [row.id, reference(ORDER_PREFIX, row.order_no, row.created_at)]))
    const sum = (state: PaynetState) => rows.filter(row => row.state === state).reduce((total, row) => total + sumOf(Number(row.amountTiyin)), 0)

    return {
      enabled: config.enabled,
      service: PAYNET_SERVICE_NAME,
      service_id: config.orderServiceId,
      field: PAYNET_ORDER_FIELD,
      from: fromDay,
      to: toDay,
      received_uzs: sum(PaynetState.Performed),
      cancelled_uzs: sum(PaynetState.Cancelled),
      count: rows.length,
      rows: rows.map(row => ({
        uuid: row.id,
        paynet_id: row.paynetId,
        provider_trn_id: Number(row.providerTrnId),
        order: { uuid: row.orderId, ref: refOf.get(row.orderId) ?? `#${row.orderNo}` },
        amount_uzs: sumOf(Number(row.amountTiyin)),
        state: row.state === PaynetState.Cancelled ? 'cancelled' : 'performed',
        performed_at: row.performedAt.toISOString(),
        cancelled_at: row.cancelledAt?.toISOString() ?? null,
      })),
    }
  }

  private serviceOf(params: Params): number {
    const id = Number(params.serviceId)

    if (!Number.isInteger(id)) throw new PaynetFault(PaynetError.MissingParams)
    if (id !== paynetConfig().orderServiceId) throw new PaynetFault(PaynetError.ServiceNotFound)

    return id
  }

  private async information(params: Params): Promise<Record<string, unknown>> {
    this.serviceOf(params)

    const order = await this.payable(this.numberOf(params))

    return {
      status: '0',
      timestamp: tashkentStamp(),
      fields: {
        name: order.name,
        order: order.ref,
        balance: order.balanceTiyin,
        deposit: order.depositTiyin,
      },
    }
  }

  private async perform(params: Params): Promise<Record<string, unknown>> {
    const serviceId = this.serviceOf(params)
    const paynetId = paynetIdOf(params.transactionId)
    const amount = tiyinOf(params.amount)

    if (!paynetId) throw new PaynetFault(PaynetError.MissingParams)
    if (!amount) throw new PaynetFault(PaynetError.WrongAmount)

    const number = this.numberOf(params)

    if (await this.transactions.exists({ where: { paynetId } })) throw new PaynetFault(PaynetError.TransactionExists)

    return this.dataSource.transaction(async (manager) => {
      const target = await this.payable(number)

      await manager.query('select pg_advisory_xact_lock(hashtext($1))', [`paynet:${target.id}`])

      const repository = manager.getRepository(PaynetTransactionEntity)

      if (await repository.exists({ where: { paynetId } })) throw new PaynetFault(PaynetError.TransactionExists)

      const fresh = await this.payable(number)

      if (amount > fresh.balanceTiyin) throw new PaynetFault(PaynetError.WrongAmount)

      const paymentId = await this.finance.recordSystem(fresh.id, {
        amountUzs: sumOf(amount),
        method: PaymentMethod.Paynet,
        note: `Paynet · транзакция ${paynetId}`,
      })

      try {
        const saved = await repository.save(repository.create({
          paynetId,
          serviceId,
          orderId: fresh.id,
          orderNo: String(fresh.orderNo),
          amountTiyin: String(amount),
          state: PaynetState.Performed,
          paymentId,
          reversalId: null,
          paynetTime: parseStamp(params.transactionTime ?? params.timestamp),
          cancelledAt: null,
          fields: this.fieldsOf(params),
        }))

        return {
          providerTrnId: Number(saved.providerTrnId),
          timestamp: tashkentStamp(saved.performedAt),
          fields: { order: fresh.ref },
        }
      }
      catch (error) {
        await this.finance.reverseSystem(paymentId, `Paynet · запись транзакции ${paynetId} не удалась, платёж снят`)
        throw error
      }
    })
  }

  private async check(params: Params): Promise<Record<string, unknown>> {
    this.serviceOf(params)

    const paynetId = paynetIdOf(params.transactionId)

    if (!paynetId) throw new PaynetFault(PaynetError.MissingParams)

    const found = await this.transactions.findOne({ where: { paynetId } })

    if (!found) return { providerTrnId: 0, timestamp: tashkentStamp(), transactionState: PaynetState.NotFound }

    return {
      providerTrnId: Number(found.providerTrnId),
      timestamp: tashkentStamp(found.cancelledAt ?? found.performedAt),
      transactionState: found.state,
    }
  }

  private async cancel(params: Params): Promise<Record<string, unknown>> {
    this.serviceOf(params)

    const paynetId = paynetIdOf(params.transactionId)

    if (!paynetId) throw new PaynetFault(PaynetError.MissingParams)

    return this.dataSource.transaction(async (manager) => {
      const repository = manager.getRepository(PaynetTransactionEntity)
      const found = await repository.findOne({ where: { paynetId }, lock: { mode: 'pessimistic_write' } })

      if (!found) throw new PaynetFault(PaynetError.TransactionNotFound)
      if (found.state === PaynetState.Cancelled) throw new PaynetFault(PaynetError.AlreadyCancelled)

      const now = new Date()

      if (tashkentDay(found.performedAt) !== tashkentDay(now)) throw new PaynetFault(PaynetError.CannotCancel)
      if (await this.finance.paidSupplierSince(found.orderId, found.performedAt)) throw new PaynetFault(PaynetError.CannotCancel)

      const reversalId = found.paymentId
        ? await this.finance.reverseSystem(found.paymentId, `Paynet · транзакция ${paynetId} отменена`)
        : null

      found.state = PaynetState.Cancelled
      found.cancelledAt = now
      found.reversalId = reversalId

      await repository.save(found)

      return {
        providerTrnId: Number(found.providerTrnId),
        timestamp: tashkentStamp(now),
        transactionState: PaynetState.Cancelled,
      }
    })
  }

  private async statement(params: Params): Promise<Record<string, unknown>> {
    const serviceId = this.serviceOf(params)
    const from = parseStamp(params.dateFrom)
    const to = parseStamp(params.dateTo)

    if (!from || !to || from > to) throw new PaynetFault(PaynetError.WrongDate)

    const rows = await this.transactions.find({
      where: { serviceId, state: PaynetState.Performed, performedAt: Between(from, to) },
      order: { performedAt: 'ASC' },
    })

    return {
      statements: rows.map(row => ({
        amount: Number(row.amountTiyin),
        providerTrnId: Number(row.providerTrnId),
        transactionId: Number(row.paynetId),
        timestamp: tashkentStamp(row.performedAt),
      })),
    }
  }

  private numberOf(params: Params): number {
    const number = orderNumberOf(params.fields, PAYNET_ORDER_FIELD)

    if (!number) throw new PaynetFault(PaynetError.MissingFields)

    return number
  }

  private fieldsOf(params: Params): Record<string, unknown> {
    return params.fields && typeof params.fields === 'object' ? params.fields as Record<string, unknown> : {}
  }

  private async payable(number: number): Promise<IPayableOrder> {
    const [row]: Array<{
      id: string
      order_no: string
      status: string
      created_at: Date
      archived_at: Date | null
      lead_archived_at: Date | null
      first_name: string
      last_name: string
    }> = await this.dataSource.query(
      `select o.id, o.order_no, o.status, o.created_at, o.archived_at, l.archived_at as lead_archived_at, l.first_name, l.last_name
         from orders o join leads l on l.id = o.lead_id
        where o.order_no = $1`,
      [number],
    )

    if (!row) throw new PaynetFault(PaynetError.NumberNotFound)
    if (row.archived_at || row.lead_archived_at || CLOSED.includes(row.status)) throw new PaynetFault(PaynetError.PaymentsForbidden)

    const standing = await this.finance.standing(row.id)

    if (standing.balanceUzs <= 0) throw new PaynetFault(PaynetError.PaymentsForbidden)

    const balanceTiyin = tiyinFromSum(Math.ceil(standing.balanceUzs))

    return {
      id: row.id,
      orderNo: Number(row.order_no),
      ref: reference(ORDER_PREFIX, row.order_no, row.created_at),
      name: maskName(row.first_name, row.last_name),
      balanceTiyin,
      depositTiyin: Math.min(balanceTiyin, tiyinFromSum(Math.ceil(Math.max(0, standing.depositUzs - standing.receivedUzs)))),
    }
  }

  logFailure(error: unknown): void {
    this.logger.error(error instanceof Error ? error.stack ?? error.message : String(error))
  }
}
