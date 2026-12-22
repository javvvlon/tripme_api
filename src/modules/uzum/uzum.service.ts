import { BadGatewayException, BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { DataSource, In, Repository } from 'typeorm'
import type { EntityManager } from 'typeorm'
import { FinanceService } from '~/modules/finance/finance.service'
import type { IOrderStanding, ISystemPaymentDetail } from '~/modules/finance/finance.service'
import { OperatorsService } from '~/modules/operators/operators.service'
import { OrderEntity } from '~/modules/orders/order.entity'
import { LeadEntity } from '~/modules/leads/lead.entity'
import { seesMoney } from '~/modules/leads/lead.access'
import type { IViewer } from '~/modules/leads/lead.access'
import { siteUrl } from '~/modules/esim/esim.links'
import { EsimService } from '~/modules/esim/esim.service'
import { UzumPaymentEntity } from './uzum-payment.entity'
import { UzumClient, UzumError } from './uzum.client'
import { receiptsReady, uzumConfig } from './uzum.config'
import {
  UZUM_METHOD, UZUM_PAY_KINDS, UzumPayKind, UzumPaymentState,
  amountFor, callbackOf, cartOf, isPaid, localeOf, nextSequence, offerOf, orderRef, paymentNumber, planSync, refundOperation,
  registerOperation, reusablePayment, toTiyin, unavailableReason,
} from './uzum.rules'
import type { IUzumOffer, IUzumRemote, IUzumSyncPlan, UzumUnavailable } from './uzum.rules'

export interface IUzumOfferPayload {
  available: boolean
  reason: UzumUnavailable | null
  offer: IUzumOffer | null
}

export interface IUzumStartPayload {
  number: string
  url: string
}

export interface IUzumRefundablePayload {
  number: string
  state: string
  amount_uzs: number
  refunded_uzs: number
  refundable_uzs: number
}

export interface IUzumCheckPayload {
  number: string
  state: string
  paid: boolean
  amount_uzs: number
}

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Injectable()
export class UzumService {
  private readonly logger = new Logger(UzumService.name)

  constructor(
    @InjectRepository(UzumPaymentEntity)
    private readonly payments: Repository<UzumPaymentEntity>,
    @InjectRepository(OrderEntity)
    private readonly orders: Repository<OrderEntity>,
    @InjectRepository(LeadEntity)
    private readonly leads: Repository<LeadEntity>,
    private readonly finance: FinanceService,
    private readonly operators: OperatorsService,
    private readonly esim: EsimService,
    private readonly dataSource: DataSource,
  ) {}

  async offer(userId: string, orderId: string): Promise<IUzumOfferPayload> {
    await this.owned(userId, orderId)

    const config = uzumConfig()
    const standing = await this.finance.standing(orderId)
    const tin = await this.operators.tinOf(standing.supplierId)
    const reason = unavailableReason(standing, config, tin, receiptsReady(config))

    return { available: reason === null, reason, offer: reason === null ? offerOf(standing) : null }
  }

  async start(userId: string, orderId: string, kindInput: unknown, localeInput: unknown): Promise<IUzumStartPayload> {
    await this.owned(userId, orderId)

    const kind = String(kindInput ?? '') as UzumPayKind
    const locale = typeof localeInput === 'string' && ['ru', 'uz', 'en'].includes(localeInput) ? localeInput : 'ru'

    if (!UZUM_PAY_KINDS.includes(kind)) throw new BadRequestException('Choose the deposit or the full balance')

    const config = uzumConfig()
    const standing = await this.finance.standing(orderId)
    const tin = await this.operators.tinOf(standing.supplierId)
    const reason = unavailableReason(standing, config, tin, receiptsReady(config))

    if (reason) throw new ConflictException(`Online payment is not available for this order (${reason})`)

    const amountUzs = amountFor(kind, standing)

    if (amountUzs <= 0) throw new ConflictException('Nothing is due for this choice')

    const opened = await this.dataSource.transaction(async (manager): Promise<IUzumStartPayload | { failed: string }> => {
      await manager.query('select pg_advisory_xact_lock(hashtext($1))', [`uzum:${orderId}`])

      const repository = manager.getRepository(UzumPaymentEntity)
      const open = await repository.find({ where: { orderId, state: UzumPaymentState.Registered } })
      const reused = reusablePayment(open, kind, amountUzs, new Date(), config.sessionSecs)

      if (reused) return { number: reused.number, url: reused.redirectUrl }

      const row = await this.create(repository, orderId, userId, kind, amountUzs, standing)
      const amount = toTiyin(amountUzs)
      const back = `${siteUrl()}/${locale}/account/orders/${orderId}?uzum=${encodeURIComponent(row.number)}`

      try {
        const registered = await new UzumClient(config).register({
          amount,
          clientId: userId,
          orderNumber: row.number,
          details: `Оплата заказа ${orderRef(standing.orderNo)}`,
          successUrl: back,
          failureUrl: `${back}&result=fail`,
          sessionSecs: config.sessionSecs,
          locale: localeOf(locale),
          cart: config.receipts ? cartOf(config, tin, standing.orderNo, row.number, kind, amount) : null,
          operationId: registerOperation(row.number),
        })

        await repository.update({ id: row.id }, {
          uzumOrderId: registered.orderId,
          redirectUrl: registered.paymentRedirectUrl,
          state: UzumPaymentState.Registered,
          updatedAt: new Date(),
        })

        return { number: row.number, url: registered.paymentRedirectUrl }
      }
      catch (error) {
        const message = error instanceof Error ? error.message : String(error)

        await repository.update({ id: row.id }, { state: UzumPaymentState.Failed, error: message.slice(0, 500), updatedAt: new Date() })

        return { failed: `register ${row.number} failed: ${message}` }
      }
    })

    if ('failed' in opened) {
      this.logger.warn(opened.failed)

      throw new BadGatewayException('The payment page could not be opened. Please try again in a minute.')
    }

    return opened
  }

  async check(userId: string, orderId: string, number: string): Promise<IUzumCheckPayload> {
    await this.owned(userId, orderId)

    const row = await this.payments.findOne({ where: { orderId, number } })

    if (!row) throw new NotFoundException('Payment not found')

    const synced = await this.sync(row.id).catch((error) => {
      this.logger.warn(`check ${number}: ${error instanceof Error ? error.message : String(error)}`)

      return row
    })

    return { number: synced.number, state: synced.state, paid: isPaid(synced.state), amount_uzs: Number(synced.amountUzs) }
  }

  async callback(body: unknown): Promise<void> {
    const callback = callbackOf(body)

    if (!callback) return

    const row = callback.orderId
      ? await this.payments.findOne({ where: { uzumOrderId: callback.orderId } })
      : await this.payments.findOne({ where: { number: callback.orderNumber } })

    if (!row && await this.esim.paymentChanged(callback.orderId, callback.orderNumber)) return

    if (!row) {
      this.logger.warn(`callback for unknown payment ${callback.orderNumber || callback.orderId}`)

      return
    }

    await this.sync(row.id)
  }

  async refund(paymentId: string, amountInput: unknown, viewer: IViewer): Promise<void> {
    if (!seesMoney(viewer)) throw new ForbiddenException('Only administration and finance can refund a card payment')

    const amountUzs = Math.round(Number(String(amountInput ?? '').replace(/\s/g, '')))

    const config = uzumConfig()

    const done = await this.dataSource.transaction(async (manager): Promise<{ id: string, synced: boolean }> => {
      const repository = manager.getRepository(UzumPaymentEntity)
      const row = await repository.findOne({ where: { paymentId }, lock: { mode: 'pessimistic_write' } })

      if (!row || !row.uzumOrderId) throw new NotFoundException('This is not an Uzum payment')

      const refunded = Number(row.refundedUzs)

      if (!Number.isFinite(amountUzs) || amountUzs <= 0) throw new BadRequestException('The refund must be a positive amount')
      if (amountUzs > Number(row.amountUzs) - refunded) throw new BadRequestException('The refund is larger than what is left of this payment')
      if (!config.enabled) throw new ConflictException('Uzum is switched off')

      const standing = await this.finance.standing(row.orderId)
      const tin = await this.operators.tinOf(standing.supplierId)
      const cart = config.receipts && tin ? cartOf(config, tin, standing.orderNo, row.number, row.kind as UzumPayKind, toTiyin(amountUzs)) : null

      const client = new UzumClient(config)

      try {
        await client.refund(row.uzumOrderId, toTiyin(amountUzs), cart, refundOperation(row.number, refunded, amountUzs))
      }
      catch (error) {
        const message = error instanceof UzumError ? `${error.code}: ${error.message}` : String(error)

        this.logger.warn(`refund ${row.number} failed: ${message}`)

        throw new BadGatewayException('Uzum did not accept the refund. Check the payment in the Uzum cabinet.')
      }

      const remote = await client.status(row.uzumOrderId).catch(() => null)

      if (!remote) return { id: row.id, synced: false }

      await this.apply(manager, row, remote)

      return { id: row.id, synced: true }
    })

    if (!done.synced) await this.sync(done.id)
  }

  async sync(id: string): Promise<UzumPaymentEntity> {
    const row = await this.payments.findOne({ where: { id } })

    if (!row) throw new NotFoundException('Payment not found')
    if (!row.uzumOrderId || row.state === UzumPaymentState.Failed) return row

    const config = uzumConfig()

    if (!config.enabled) return row

    const remote = await new UzumClient(config).status(row.uzumOrderId)

    const { saved, plan } = await this.dataSource.transaction(async (manager) => {
      const locked = await manager.getRepository(UzumPaymentEntity).findOne({ where: { id }, lock: { mode: 'pessimistic_write' } })

      if (!locked) throw new NotFoundException('Payment not found')

      return this.apply(manager, locked, remote)
    })

    if (plan.recordUzs > 0) await this.finance.afterSystemPayment(saved.orderId, saved.paymentId)

    return saved
  }

  private async apply(manager: EntityManager, locked: UzumPaymentEntity, remote: IUzumRemote): Promise<{ saved: UzumPaymentEntity, plan: IUzumSyncPlan }> {
    const plan = planSync({
      amountUzs: Number(locked.amountUzs),
      paymentId: locked.paymentId,
      refundedUzs: Number(locked.refundedUzs),
      reversalId: locked.reversalId,
    }, remote)

    const note = `Uzum ${locked.number}`

    if (plan.recordUzs > 0) {
      locked.paymentId = await this.finance.recordSystem(locked.orderId, { amountUzs: plan.recordUzs, method: UZUM_METHOD, note }, manager)
    }

    if (plan.refundUzs > 0) {
      await this.finance.refundSystem(locked.orderId, { amountUzs: plan.refundUzs, method: UZUM_METHOD, note: `${note}: возврат` }, manager)
      locked.refundedUzs = String(Number(locked.refundedUzs) + plan.refundUzs)
    }

    if (plan.reverse && locked.paymentId) {
      locked.reversalId = await this.finance.reverseSystem(locked.paymentId, `${note}: отмена`, manager)
    }

    locked.state = plan.state
    locked.updatedAt = new Date()

    return { saved: await manager.getRepository(UzumPaymentEntity).save(locked), plan }
  }

  async refundable(paymentId: string): Promise<IUzumRefundablePayload> {
    const row = await this.payments.findOne({ where: { paymentId } })

    if (!row) throw new NotFoundException('This is not an Uzum payment')

    const amount = Number(row.amountUzs)
    const refunded = Number(row.refundedUzs)

    return { number: row.number, state: row.state, amount_uzs: amount, refunded_uzs: refunded, refundable_uzs: Math.max(0, amount - refunded) }
  }

  async detailsOf(paymentIds: string[]): Promise<Map<string, ISystemPaymentDetail>> {
    const details = new Map<string, ISystemPaymentDetail>()

    if (!paymentIds.length) return details

    const rows = await this.payments.find({ where: { paymentId: In(paymentIds) } })

    for (const row of rows) {
      if (!row.paymentId) continue

      const amount = Number(row.amountUzs)
      const refunded = Number(row.refundedUzs)

      details.set(row.paymentId, { reference: row.number, refundedUzs: refunded, refundableUzs: row.reversalId ? 0 : Math.max(0, amount - refunded) })
    }

    return details
  }

  byPayment(paymentId: string): Promise<UzumPaymentEntity | null> {
    return this.payments.findOne({ where: { paymentId } })
  }

  private async create(repository: Repository<UzumPaymentEntity>, orderId: string, userId: string, kind: UzumPayKind, amountUzs: number, standing: IOrderStanding): Promise<UzumPaymentEntity> {
    const taken = await repository.find({ where: { orderId }, select: { number: true } })

    return repository.save(repository.create({
      orderId,
      number: paymentNumber(standing.orderNo, nextSequence(taken.map(item => item.number), standing.orderNo)),
      kind,
      amountUzs: String(amountUzs),
      userId,
    }))
  }

  private async owned(userId: string, orderId: string): Promise<void> {
    const order = await this.orders.findOne({ where: { id: orderId }, select: { id: true, leadId: true, archivedAt: true } })

    if (!order || order.archivedAt) throw new NotFoundException('Order not found')

    const lead = await this.leads.findOne({ where: { id: order.leadId }, select: { id: true, userId: true, archivedAt: true } })

    if (!lead || lead.userId !== userId || lead.archivedAt) throw new NotFoundException('Order not found')
  }
}
