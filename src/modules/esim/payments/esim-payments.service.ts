import { Injectable, Logger } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { DataSource, In, IsNull, LessThan, MoreThan, Not, Repository } from 'typeorm'
import type { EntityManager } from 'typeorm'
import { esimError } from '../esim.errors'
import { EsimPaymentEntity } from './esim-payment.entity'
import { EsimPaymentState } from './gateway'
import type { IFiscalLine } from './gateway'
import { EsimGatewayHub } from './gateway.hub'
import { capturedUzs, nextPaymentNumber, sessionLive, settledState } from './payment.rules'

export interface IPayablePurchase {
  id: string
  number: string
  amountUzs: number
  details: string
  returnUrl: string
  locale: string
  fiscal: IFiscalLine | null
}

const RECHECK_MS = 60 * 1000

const RECEIPT_RECHECK_MS = 5 * 60 * 1000

const RECEIPT_WINDOW_MS = 24 * 60 * 60 * 1000

const BATCH = 20

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Injectable()
export class EsimPaymentsService {
  private readonly logger = new Logger(EsimPaymentsService.name)

  constructor(
    @InjectRepository(EsimPaymentEntity)
    private readonly rows: Repository<EsimPaymentEntity>,
    private readonly hub: EsimGatewayHub,
    private readonly dataSource: DataSource,
  ) {}

  registeredOf(purchaseId: string): Promise<EsimPaymentEntity[]> {
    return this.rows.find({ where: { purchaseId, state: EsimPaymentState.Registered }, order: { createdAt: 'DESC' } })
  }

  live(rows: EsimPaymentEntity[]): EsimPaymentEntity | null {
    return rows.find(row => sessionLive(row, this.hub.byCode(row.gateway)?.sessionSecs() ?? 0)) ?? null
  }

  async open(purchase: IPayablePurchase): Promise<string> {
    const gateway = this.hub.current()

    if (!gateway) throw esimError('esim_checkout_closed')

    const url = await this.dataSource.transaction(async (manager): Promise<string | null> => {
      await manager.query('select pg_advisory_xact_lock(hashtext($1))', [`esim:${purchase.id}`])

      const repository = manager.getRepository(EsimPaymentEntity)
      const taken = await repository.find({ where: { purchaseId: purchase.id } })
      const live = this.live(taken)

      if (live) return live.url

      const row = await repository.save(repository.create({
        purchaseId: purchase.id,
        number: nextPaymentNumber(purchase.number, taken.map(item => item.number)),
        gateway: gateway.code,
        amountUzs: String(purchase.amountUzs),
        fiscal: purchase.fiscal,
      }))

      try {
        const opened = await gateway.open({
          number: row.number,
          clientRef: purchase.id,
          amountUzs: purchase.amountUzs,
          details: purchase.details,
          successUrl: purchase.returnUrl,
          failureUrl: purchase.returnUrl,
          locale: purchase.locale,
          fiscal: purchase.fiscal,
        })

        await repository.update({ id: row.id }, { externalId: opened.externalId, url: opened.url, state: EsimPaymentState.Registered, updatedAt: new Date() })

        return opened.url
      }
      catch (error) {
        this.logger.warn(`payment ${row.number} was not opened: ${reasonOf(error)}`)
        await repository.update({ id: row.id }, { state: EsimPaymentState.Failed, error: reasonOf(error).slice(0, 500), updatedAt: new Date() })

        return null
      }
    })

    if (!url) throw esimError('esim_payment_page')

    return url
  }

  async sync(id: string): Promise<EsimPaymentEntity> {
    const row = await this.rows.findOneOrFail({ where: { id } })
    const gateway = this.hub.byCode(row.gateway)

    if (!gateway || !row.externalId || row.state === EsimPaymentState.Failed) return row

    const remote = await gateway.standing(row.externalId)
    const receiptUrl = capturedUzs(Number(row.amountUzs), remote) && !row.receiptUrl
      ? await gateway.receiptUrl(row.externalId).catch(() => null)
      : null

    return this.dataSource.transaction(async (manager) => {
      const repository = manager.getRepository(EsimPaymentEntity)
      const locked = await repository.findOneOrFail({ where: { id }, lock: { mode: 'pessimistic_write' } })
      const captured = capturedUzs(Number(locked.amountUzs), remote)
      const claimed = [EsimPaymentState.Paid, EsimPaymentState.Refunded].includes(remote.state)

      if (claimed && !captured) this.logger.error(`payment ${locked.number} captured ${remote.paidUzs} of ${locked.amountUzs}`)

      if (locked.state !== EsimPaymentState.Refunded && (captured || !claimed)) locked.state = settledState(locked, remote, gateway.sessionSecs())
      if (remote.refundedUzs > Number(locked.refundedUzs)) locked.refundedUzs = String(Math.round(remote.refundedUzs))
      if (receiptUrl) locked.receiptUrl = receiptUrl

      locked.updatedAt = new Date()

      return repository.save(locked)
    })
  }

  async refundAll(purchaseId: string, manager: EntityManager): Promise<number> {
    const repository = manager.getRepository(EsimPaymentEntity)
    const paid = await repository.find({ where: { purchaseId, state: EsimPaymentState.Paid }, order: { createdAt: 'ASC' }, lock: { mode: 'pessimistic_write' } })
    let total = 0

    for (const row of paid) {
      const refunded = Number(row.refundedUzs)
      const left = Number(row.amountUzs) - refunded
      const gateway = this.hub.byCode(row.gateway)

      if (left > 0) {
        try {
          if (!gateway || !row.externalId) throw new Error('the gateway of this payment is switched off')

          await gateway.refund({ externalId: row.externalId, number: row.number, amountUzs: left, refundedUzs: refunded, fiscal: row.fiscal })
        }
        catch (error) {
          this.logger.warn(`refund ${row.number} failed: ${reasonOf(error)}`)

          throw esimError('esim_refund_failed')
        }
      }

      total += left

      await repository.update({ id: row.id }, { state: EsimPaymentState.Refunded, refundedUzs: row.amountUzs, updatedAt: new Date() })
    }

    if (!paid.length) throw esimError('esim_refund_payment')

    return total
  }

  async find(externalId: string, number: string): Promise<EsimPaymentEntity | null> {
    if (externalId) return this.rows.findOne({ where: { externalId } })

    return number ? this.rows.findOne({ where: { number } }) : null
  }

  async receiptsOf(purchaseIds: string[]): Promise<Map<string, string>> {
    const rows = purchaseIds.length ? await this.rows.find({ where: { purchaseId: In(purchaseIds) } }) : []

    return new Map(rows.filter(row => row.receiptUrl).map(row => [row.purchaseId, row.receiptUrl]))
  }

  async dueForSync(now = Date.now()): Promise<EsimPaymentEntity[]> {
    const [open, bare] = await Promise.all([
      this.rows.find({
        where: { state: EsimPaymentState.Registered, updatedAt: LessThan(new Date(now - RECHECK_MS)) },
        order: { updatedAt: 'ASC' },
        take: BATCH,
      }),
      this.rows.find({
        where: {
          state: EsimPaymentState.Paid,
          receiptUrl: '',
          fiscal: Not(IsNull()),
          updatedAt: LessThan(new Date(now - RECEIPT_RECHECK_MS)),
          createdAt: MoreThan(new Date(now - RECEIPT_WINDOW_MS)),
        },
        order: { updatedAt: 'ASC' },
        take: BATCH,
      }),
    ])

    return [...open, ...bare]
  }

  async touch(id: string): Promise<void> {
    await this.rows.update({ id }, { updatedAt: new Date() })
  }

  async unclaimedPaid(): Promise<string[]> {
    const rows = await this.dataSource.query(
      `select distinct p.purchase_id as id from esim_payments p join esim_purchases e on e.id = p.purchase_id
        where p.state = 'paid' and e.paid_at is null limit ${BATCH}`,
    ) as Array<{ id: string }>

    return rows.map(row => row.id)
  }

  settleSandbox(externalId: string, paid: boolean): void {
    this.hub.sandbox.settle(externalId, paid)
  }
}
