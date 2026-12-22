import { Inject, Injectable, Logger } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { DataSource, In, Repository } from 'typeorm'
import type { FindOptionsWhere } from 'typeorm'
import type { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity'
import { OperatorsService } from '~/modules/operators/operators.service'
import { RatesService } from '~/modules/references/rates.service'
import { pageOf } from '~/shared/helpers/pagination'
import type { IPage, IPageRequest } from '~/shared/helpers/pagination'
import { EsimPurchaseEntity } from './purchase.entity'
import type { IPurchaseEvent } from './purchase.entity'
import { ESIM_ADAPTERS } from './provider/esim-provider'
import type { EsimProviderAdapter, IEsimCountry, IEsimPlan, IIssuedEsim } from './provider/esim-provider'
import { isAffiliateOnly } from './provider/provider.config'
import { esimFiscalCodes, isPrincipalTin } from './payments/fiscal'
import { EsimPaymentsService } from './payments/esim-payments.service'
import type { EsimPaymentEntity } from './payments/esim-payment.entity'
import { EsimPaymentState } from './payments/gateway'
import type { IFiscalLine } from './payments/gateway'
import { EsimGatewayHub } from './payments/gateway.hub'
import { purchaseRef } from './payments/payment.rules'
import { esimError } from './esim.errors'
import { esimoAffiliate, orderUrl } from './esim.links'
import { clientEsim, gigabytes } from './esim.client'
import type { IClientIssuedEsim } from './esim.client'
import type { IEsimAffiliate } from './esim.links'
import {
  ESIM_PAYMENT_METHOD,
  ISSUE_LIMIT_MS,
  IssueProblem,
  PURCHASE_STATUSES,
  PurchaseEvent,
  PurchaseStatus,
  checkoutOf,
  expired,
  idempotencyKeyOf,
  incomeUzs,
  issueOverdue,
  marginPercent,
  maskEmail,
  newToken,
  priceUzs,
  requestHashOf,
} from './esim.rules'
import type { ICheckout, ICheckoutInput } from './esim.rules'

export interface IEsimCountryPayload {
  code: string
  plans: number
  from_uzs: number
  from_usd: number
}

export interface IEsimPlanPayload {
  id: string
  country: string
  data_gb: number | null
  days: number
  networks: string[]
  price_uzs: number
  price_usd: number
}

export interface IEsimModePayload {
  mode: 'catalog' | 'checkout' | 'affiliate'
  sandbox: boolean
  affiliate?: IEsimAffiliate
}

export interface IEsimPurchasePayload {
  token: string
  number: number
  status: string
  country: string
  plan: IEsimPlanPayload
  price_uzs: number
  email: string
  method: string
  refunded: boolean
  receipt_url: string | null
  esim: IClientIssuedEsim | null
  created_at: string
}

export interface IEsimPurchaseRow {
  id: string
  number: number
  status: string
  country: string
  data_gb: number | null
  days: number
  price_uzs: number
  margin_uzs?: number
  email: string
  phone: string
  provider: string
  order_url: string
  receipt_url: string
  issue_error: string
  issue_attempts: number
  events: IPurchaseEventPayload[]
  paid_at: string | null
  refunded_at: string | null
  created_at: string
}

export interface IPurchaseEventPayload {
  kind: string
  at: string
  by: string
  note: string
}

export function withoutMargin(row: IEsimPurchaseRow): IEsimPurchaseRow {
  const { margin_uzs: _margin, ...rest } = row

  return rest
}

const RETRY_WAIT_MS = 15_000

const UNIQUE_VIOLATION = '23505'

const wait = <T>(ms: number, value: T): { done: Promise<T>, stop: () => void } => {
  let timer: NodeJS.Timeout | null = null
  const done = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(value), ms)
    timer.unref()
  })

  return { done, stop: () => { if (timer) clearTimeout(timer) } }
}

type IssuedListener = (purchase: EsimPurchaseEntity) => Promise<boolean>

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Injectable()
export class EsimService {
  private readonly logger = new Logger(EsimService.name)

  private readonly issuedListeners: IssuedListener[] = []

  constructor(
    @InjectRepository(EsimPurchaseEntity)
    private readonly purchases: Repository<EsimPurchaseEntity>,
    @Inject(ESIM_ADAPTERS)
    private readonly adapters: EsimProviderAdapter[],
    private readonly payments: EsimPaymentsService,
    private readonly hub: EsimGatewayHub,
    private readonly operators: OperatorsService,
    private readonly rates: RatesService,
    private readonly dataSource: DataSource,
  ) {}

  onIssued(listener: IssuedListener): void {
    this.issuedListeners.push(listener)
  }

  async countries(): Promise<IEsimCountryPayload[]> {
    const lists = await Promise.all(this.adapters.map(adapter => adapter.countries()))
    const all = lists.flat()

    if (!all.length) return []

    const rate = await this.rateFor(all.some(country => !country.fromUzs))
    const byCode = new Map<string, IEsimCountryPayload>()

    for (const country of all) {
      const from = this.fromUzs(country, rate)
      const known = byCode.get(country.code)

      byCode.set(country.code, {
        code: country.code,
        plans: country.plans + (known?.plans ?? 0),
        from_uzs: known ? Math.min(known.from_uzs, from) : from,
        from_usd: this.affiliate() ? country.fromUsd : 0,
      })
    }

    return [...byCode.values()]
  }

  async plans(country: string): Promise<IEsimPlanPayload[]> {
    if (!/^[a-z]{2}$/i.test(country)) throw esimError('esim_country_missing')

    const plans = (await Promise.all(this.adapters.map(adapter => adapter.plans(country)))).flat()

    if (!plans.length) throw esimError('esim_country_missing')

    const rate = await this.rateFor(plans.some(plan => !plan.retailUzs))
    const margin = this.margin()

    return plans
      .map(plan => this.planPayload(plan, priceUzs(plan, rate, margin), this.affiliate() ? plan.wholesaleUsd : 0))
      .sort((a, b) => Number(a.data_gb === null) - Number(b.data_gb === null) || a.price_uzs - b.price_uzs)
  }

  async mode(): Promise<IEsimModePayload> {
    if (this.affiliate()) return { mode: 'affiliate', sandbox: false, affiliate: esimoAffiliate() }

    const open = await Promise.all(this.adapters.map(adapter => this.sells(adapter)))

    return { mode: open.length && open.every(Boolean) ? 'checkout' : 'catalog', sandbox: this.hub.current()?.sandbox ?? false }
  }

  async checkout(input: ICheckoutInput, key: unknown, userId: string | null = null): Promise<IEsimPurchasePayload> {
    const idempotencyKey = idempotencyKeyOf(key)
    const checkout = checkoutOf(input ?? {})
    const requestHash = requestHashOf(checkout)
    const earlier = await this.replay(idempotencyKey, requestHash)

    if (earlier) return this.payload(earlier)

    const { adapter, plan } = await this.planOf(checkout.planId)

    if (!await this.sells(adapter)) throw esimError('esim_checkout_closed')

    const rate = await this.rateFor(!plan.retailUzs)
    const saved = await this.create(checkout, adapter, plan, rate, { idempotencyKey, requestHash, userId })

    return this.payload(saved)
  }

  async pay(token: string): Promise<{ url: string }> {
    const purchase = await this.foundByToken(token)

    if (purchase.status !== PurchaseStatus.AwaitingPayment) throw esimError('esim_not_payable')

    const open = await this.payments.registeredOf(purchase.id)
    const live = this.payments.live(open)

    if (live) return { url: live.url }

    for (const row of open) await this.settle(row.id)

    const fresh = await this.purchases.findOneOrFail({ where: { id: purchase.id } })

    if (fresh.status !== PurchaseStatus.AwaitingPayment) throw esimError('esim_not_payable')

    const adapter = this.adapters.find(entry => entry.code === purchase.provider)

    if (!adapter || !await this.sells(adapter)) throw esimError('esim_checkout_closed')

    const title = this.titleOf(purchase)

    return {
      url: await this.payments.open({
        id: purchase.id,
        number: purchase.number,
        amountUzs: Number(purchase.priceUzs),
        details: `${purchaseRef(purchase.number)}: ${title}`,
        returnUrl: orderUrl(purchase.locale, purchase.token),
        locale: purchase.locale,
        fiscal: this.hub.current()?.sandbox ? null : await this.fiscalLine(purchase.provider, purchaseRef(purchase.number), title),
      }),
    }
  }

  async byToken(token: string): Promise<IEsimPurchasePayload> {
    return this.payload(await this.foundByToken(token))
  }

  async sandboxPay(token: string, outcome: unknown): Promise<IEsimPurchasePayload> {
    const purchase = await this.foundByToken(token)
    const row = (await this.payments.registeredOf(purchase.id)).find(entry => entry.gateway === this.hub.sandbox.code)

    if (!row?.externalId) throw esimError('esim_not_payable')

    this.payments.settleSandbox(row.externalId, outcome === 'paid')
    await this.settle(row.id)

    return this.byToken(token)
  }

  async paymentChanged(externalId: string, number: string): Promise<boolean> {
    const row = await this.payments.find(externalId, number)

    if (!row) return false

    await this.settle(row.id)

    return true
  }

  async page(request: IPageRequest, status?: string, q?: string): Promise<IPage<IEsimPurchaseRow, Record<string, number>>> {
    const builder = this.purchases.createQueryBuilder('p').orderBy('p.number', 'DESC')

    if (status && PURCHASE_STATUSES.includes(status as PurchaseStatus)) builder.andWhere('p.status = :status', { status })

    const needle = (q ?? '').trim().toLowerCase()

    if (needle) {
      builder.andWhere('(lower(p.email) like :like or p.phone like :like or cast(p.number as text) like :like or lower(p.country) like :like)', { like: `%${needle.replace(/^esim-/, '')}%` })
    }

    const [rows, total] = await builder.skip(request.skip).take(request.perPage).getManyAndCount()
    const counted = await this.purchases.createQueryBuilder('p').select('p.status', 'status').addSelect('count(*)', 'n').groupBy('p.status').getRawMany<{ status: string, n: string }>()
    const counts: Record<string, number> = Object.fromEntries(counted.map(row => [row.status, Number(row.n)]))

    return pageOf(await this.present(rows), total, request, counts)
  }

  async retry(id: string, by: string): Promise<IEsimPurchaseRow> {
    const moved = await this.move({ id, status: PurchaseStatus.IssueFailed }, {
      status: PurchaseStatus.Paid,
      issueStartedAt: new Date(),
      issueError: '',
    }, { kind: PurchaseEvent.Retried, by })

    if (!moved) throw await this.missingOr(id, 'esim_retry_state')

    const pause = wait(RETRY_WAIT_MS, undefined)

    await Promise.race([this.fulfil(id), pause.done])
    pause.stop()

    return this.rowOf(id)
  }

  async cancel(id: string, by: string): Promise<IEsimPurchaseRow> {
    for (const row of await this.payments.registeredOf(id)) await this.settle(row.id)

    const moved = await this.move({ id, status: PurchaseStatus.AwaitingPayment }, { status: PurchaseStatus.Cancelled }, { kind: PurchaseEvent.Cancelled, by })

    if (!moved) throw await this.missingOr(id, 'esim_cancel_state')

    return this.rowOf(id)
  }

  async resend(id: string, by: string): Promise<IEsimPurchaseRow> {
    const purchase = await this.purchases.findOne({ where: { id } })

    if (!purchase) throw esimError('esim_not_found')
    if (purchase.status !== PurchaseStatus.Issued) throw esimError('esim_resend_state')
    if (!await this.announce(purchase)) throw esimError('esim_resend_closed')

    await this.move({ id, status: PurchaseStatus.Issued }, {}, { kind: PurchaseEvent.Resent, by })

    return this.rowOf(id)
  }

  async refund(id: string, by: string): Promise<IEsimPurchaseRow> {
    await this.dataSource.transaction(async (manager) => {
      const repository = manager.getRepository(EsimPurchaseEntity)
      const purchase = await repository.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } })

      if (!purchase) throw esimError('esim_not_found')
      if (purchase.status !== PurchaseStatus.IssueFailed) throw esimError('esim_refund_state')

      const refunded = await this.payments.refundAll(id, manager)
      const now = new Date()

      await repository.update({ id }, {
        status: PurchaseStatus.Cancelled,
        refundedAt: now,
        updatedAt: now,
        events: [...purchase.events, { kind: PurchaseEvent.Refunded, at: now.toISOString(), by, note: String(refunded) }],
      })
    })

    return this.rowOf(id)
  }

  async tick(): Promise<number> {
    const overdue = await this.purchases
      .createQueryBuilder('p')
      .select('p.id', 'id')
      .where('p.status = :status and p.issue_started_at < :before', { status: PurchaseStatus.Paid, before: new Date(Date.now() - ISSUE_LIMIT_MS) })
      .getRawMany<{ id: string }>()

    for (const { id } of overdue) await this.failIssue(id, null, IssueProblem.Timeout)

    for (const row of await this.payments.dueForSync()) {
      await this.settle(row.id).catch(async (error: unknown) => {
        this.logger.warn(`payment ${row.number} not checked: ${error instanceof Error ? error.message : String(error)}`)
        await this.payments.touch(row.id)
      })
    }

    for (const id of await this.payments.unclaimedPaid()) await this.markPaid(id)

    return overdue.length
  }

  private async settle(paymentId: string): Promise<void> {
    const row = await this.payments.sync(paymentId)

    if (row.state === EsimPaymentState.Paid) await this.markPaid(row.purchaseId)
    if (row.state === EsimPaymentState.Refunded) await this.closeRefunded(row)
  }

  private async markPaid(id: string): Promise<void> {
    const now = new Date()
    const paid = await this.move({ id, status: PurchaseStatus.AwaitingPayment }, {
      status: PurchaseStatus.Paid,
      paidAt: now,
      issueStartedAt: now,
    }, { kind: PurchaseEvent.Paid })

    if (paid) {
      void this.fulfil(id).catch((error: unknown) => this.logger.error(`eSIM ${id}: ${error instanceof Error ? error.message : String(error)}`))

      return
    }

    const late = await this.purchases.findOne({ where: { id, status: PurchaseStatus.Cancelled } })

    if (!late || late.paidAt || late.refundedAt) return

    this.logger.error(`${purchaseRef(late.number)} was paid after it was cancelled`)

    await this.move({ id, status: PurchaseStatus.Cancelled }, {
      status: PurchaseStatus.IssueFailed,
      paidAt: now,
      issueError: IssueProblem.PaidAfterCancel,
    }, { kind: PurchaseEvent.Paid, note: IssueProblem.PaidAfterCancel })
  }

  private async closeRefunded(row: EsimPaymentEntity): Promise<void> {
    await this.move({ id: row.purchaseId, status: In([PurchaseStatus.Paid, PurchaseStatus.IssueFailed]) }, {
      status: PurchaseStatus.Cancelled,
      refundedAt: new Date(),
    }, { kind: PurchaseEvent.Refunded, note: row.refundedUzs })
  }

  private async fulfil(id: string): Promise<void> {
    await this.purchases.increment({ id, status: PurchaseStatus.Paid }, 'issueAttempts', 1)

    const purchase = await this.purchases.findOne({ where: { id, status: PurchaseStatus.Paid } })

    if (!purchase) return

    const adapter = this.adapters.find(entry => entry.code === purchase.provider)

    if (!adapter) {
      await this.failIssue(id, purchase.issueAttempts, IssueProblem.ProviderOff)

      return
    }

    const plan = (await adapter.plan(purchase.planId).catch(() => null)) ?? (purchase.plan as unknown as IEsimPlan)
    const attempt = adapter.issue(plan, purchaseRef(purchase.number)).then(
      esim => ({ esim, problem: '' }),
      (error: unknown) => ({ esim: null, problem: error instanceof Error ? error.message : String(error) }),
    )
    const left = Math.max(0, ISSUE_LIMIT_MS - (Date.now() - (purchase.issueStartedAt ?? new Date()).getTime()))
    const limit = wait(left, null)
    const outcome = await Promise.race([attempt, limit.done])

    limit.stop()

    if (outcome?.esim) {
      await this.saveIssued(id, outcome.esim)

      return
    }

    await this.failIssue(id, purchase.issueAttempts, outcome ? outcome.problem : IssueProblem.Timeout)

    if (!outcome) {
      void attempt
        .then(late => (late.esim ? this.saveIssued(id, late.esim) : undefined))
        .catch((error: unknown) => this.logger.error(`${purchaseRef(purchase.number)} late answer not saved: ${String(error)}`))
    }
  }

  private async saveIssued(id: string, esim: IIssuedEsim): Promise<void> {
    const saved = await this.move({ id, status: In([PurchaseStatus.Paid, PurchaseStatus.IssueFailed]) }, {
      status: PurchaseStatus.Issued,
      esim: { ...esim },
      issueError: '',
    } as QueryDeepPartialEntity<EsimPurchaseEntity>, { kind: PurchaseEvent.Issued })

    const purchase = await this.purchases.findOneOrFail({ where: { id } })

    if (!saved) {
      this.logger.error(`${purchaseRef(purchase.number)} got a profile while ${purchase.status}: ${esim.providerRef}`)

      return
    }

    await this.announce(purchase)
  }

  private async failIssue(id: string, attempt: number | null, problem: string): Promise<void> {
    const failed = await this.move({ id, status: PurchaseStatus.Paid, ...(attempt === null ? {} : { issueAttempts: attempt }) }, {
      status: PurchaseStatus.IssueFailed,
      issueError: problem.slice(0, 500),
    }, { kind: PurchaseEvent.IssueFailed, note: problem.slice(0, 200) })

    if (failed) this.logger.error(`eSIM purchase ${id} was paid but not issued: ${problem}`)
  }

  private async announce(purchase: EsimPurchaseEntity): Promise<boolean> {
    let sent = false

    for (const listener of this.issuedListeners) sent = await listener(purchase).catch(() => false) || sent

    return sent
  }

  private async move(where: FindOptionsWhere<EsimPurchaseEntity>, set: QueryDeepPartialEntity<EsimPurchaseEntity>, event: Omit<IPurchaseEvent, 'at'>): Promise<boolean> {
    const at = new Date()

    const result = await this.purchases
      .createQueryBuilder()
      .update(EsimPurchaseEntity)
      .set({ ...set, updatedAt: at, events: () => 'events || cast(:event as jsonb)' })
      .where(where)
      .setParameter('event', JSON.stringify([{ ...event, at: at.toISOString() }]))
      .execute()

    return Boolean(result.affected)
  }

  private async missingOr(id: string, code: 'esim_retry_state' | 'esim_cancel_state') {
    return esimError(await this.purchases.existsBy({ id }) ? code : 'esim_not_found')
  }

  private async replay(idempotencyKey: string, requestHash: string): Promise<EsimPurchaseEntity | null> {
    const earlier = await this.purchases.findOne({ where: { idempotencyKey } })

    if (earlier && earlier.requestHash !== requestHash) throw esimError('esim_key_reused')

    return earlier
  }

  private async create(
    checkout: ICheckout,
    adapter: EsimProviderAdapter,
    plan: IEsimPlan,
    rate: number | null,
    extra: { idempotencyKey: string, requestHash: string, userId: string | null },
  ): Promise<EsimPurchaseEntity> {
    const margin = this.margin()
    const now = new Date()

    try {
      const saved = await this.purchases.save(this.purchases.create({
        ...extra,
        token: newToken(),
        status: PurchaseStatus.AwaitingPayment,
        country: plan.country,
        planId: plan.id,
        plan: { ...plan },
        provider: adapter.code,
        wholesaleUsd: String(plan.wholesaleUsd),
        fxRate: String(rate ?? 0),
        marginPercent: String(margin),
        commissionPercent: String(adapter.commissionPercent),
        priceUzs: String(priceUzs(plan, rate, margin)),
        email: checkout.email,
        phone: checkout.phone,
        locale: checkout.locale,
        paymentMethod: ESIM_PAYMENT_METHOD,
        offerAcceptedAt: now,
        finalAcceptedAt: now,
        events: [{ kind: PurchaseEvent.Created, at: now.toISOString() }],
      }))

      return await this.purchases.findOneOrFail({ where: { id: saved.id } })
    }
    catch (error) {
      const twin = (error as { code?: string }).code === UNIQUE_VIOLATION ? await this.replay(extra.idempotencyKey, extra.requestHash) : null

      if (twin) return twin

      throw error
    }
  }

  private async planOf(id: string): Promise<{ adapter: EsimProviderAdapter, plan: IEsimPlan }> {
    if (!this.adapters.length) throw esimError('esim_unavailable')

    for (const adapter of this.adapters) {
      const plan = await adapter.plan(id)

      if (plan) return { adapter, plan }
    }

    throw esimError('esim_plan_gone')
  }

  private async sells(adapter: EsimProviderAdapter): Promise<boolean> {
    const gateway = this.hub.current()

    if (!adapter.canIssue || !gateway || process.env.ESIM_MODE === 'catalog') return false

    return gateway.sandbox || await this.fiscalLine(adapter.code, '', '') !== null
  }

  private async fiscalLine(provider: string, productId: string, title: string): Promise<IFiscalLine | null> {
    const codes = esimFiscalCodes()

    if (!codes) return null

    const principalTin = await this.operators.tinOf(provider)

    return isPrincipalTin(principalTin) ? { ...codes, productId, title, principalTin } : null
  }

  private affiliate(): boolean {
    return isAffiliateOnly(this.adapters.map(adapter => adapter.code))
  }

  private margin(): number {
    return this.affiliate() ? 0 : marginPercent()
  }

  private fromUzs(country: IEsimCountry, rate: number | null): number {
    return priceUzs({ wholesaleUsd: country.fromUsd, retailUzs: country.fromUzs }, rate, this.margin())
  }

  private async foundByToken(token: string): Promise<EsimPurchaseEntity> {
    const purchase = /^[\w-]{16,64}$/.test(token) ? await this.purchases.findOne({ where: { token } }) : null

    if (!purchase) throw esimError('esim_not_found')
    if (!expired(purchase.status, purchase.createdAt)) return purchase

    await this.move({ id: purchase.id, status: PurchaseStatus.AwaitingPayment }, { status: PurchaseStatus.Cancelled }, { kind: PurchaseEvent.Cancelled })

    return this.purchases.findOneOrFail({ where: { id: purchase.id } })
  }

  private async rateFor(needed: boolean): Promise<number | null> {
    if (!needed) return null

    const rate = (await this.rates.display()).rates.USD

    if (!rate) throw esimError('esim_rate_missing')

    return rate
  }

  private titleOf(purchase: EsimPurchaseEntity): string {
    const plan = purchase.plan as unknown as IEsimPlan
    const country = new Intl.DisplayNames(['ru'], { type: 'region' }).of(purchase.country) ?? purchase.country
    const volume = plan.dataMb === null || plan.dataMb === undefined ? 'безлимит' : `${gigabytes(plan.dataMb)} ГБ`

    return `eSIM ${country}, ${volume}, дней: ${plan.days}`
  }

  private planPayload(plan: IEsimPlan, price: number, priceUsd = 0): IEsimPlanPayload {
    return {
      id: plan.id,
      country: plan.country,
      data_gb: gigabytes(plan.dataMb ?? null),
      days: plan.days,
      networks: plan.networks ?? [],
      price_uzs: price,
      price_usd: priceUsd,
    }
  }

  private async payload(row: EsimPurchaseEntity): Promise<IEsimPurchasePayload> {
    const price = Number(row.priceUzs)
    const receipts = row.paidAt ? await this.payments.receiptsOf([row.id]) : null

    return {
      token: row.token,
      number: Number(row.number),
      status: row.status,
      country: row.country,
      plan: this.planPayload(row.plan as unknown as IEsimPlan, price),
      price_uzs: price,
      email: maskEmail(row.email),
      method: ESIM_PAYMENT_METHOD,
      refunded: row.refundedAt !== null,
      receipt_url: receipts?.get(row.id) ?? null,
      esim: row.status === PurchaseStatus.Issued ? clientEsim(row.esim) : null,
      created_at: row.createdAt.toISOString(),
    }
  }

  private async rowOf(id: string): Promise<IEsimPurchaseRow> {
    return (await this.present([await this.purchases.findOneOrFail({ where: { id } })]))[0]!
  }

  private async present(rows: EsimPurchaseEntity[]): Promise<IEsimPurchaseRow[]> {
    const receipts = await this.payments.receiptsOf(rows.map(row => row.id))
    const names = await this.namesOf(rows.flatMap(row => row.events.map(event => event.by ?? '')).filter(Boolean))

    return rows.map(row => this.row(row, receipts.get(row.id) ?? '', names))
  }

  private async namesOf(ids: string[]): Promise<Map<string, string>> {
    const rows = ids.length
      ? await this.dataSource.query('select id, first_name, last_name from users where id = any($1::uuid[])', [[...new Set(ids)]]) as Array<{ id: string, first_name: string | null, last_name: string | null }>
      : []

    return new Map(rows.map(row => [row.id, [row.first_name, row.last_name].filter(Boolean).join(' ')]))
  }

  private row(row: EsimPurchaseEntity, receiptUrl: string, names: Map<string, string>): IEsimPurchaseRow {
    const plan = row.plan as unknown as IEsimPlan
    const overdue = issueOverdue(row.status, row.issueStartedAt)
    const events = row.events.length ? row.events : [{ kind: PurchaseEvent.Created, at: row.createdAt.toISOString() } as IPurchaseEvent]

    return {
      id: row.id,
      number: Number(row.number),
      status: overdue ? PurchaseStatus.IssueFailed : expired(row.status, row.createdAt) ? PurchaseStatus.Cancelled : row.status,
      country: row.country,
      data_gb: gigabytes(plan.dataMb ?? null),
      days: plan.days,
      price_uzs: Number(row.priceUzs),
      margin_uzs: incomeUzs({
        priceUzs: Number(row.priceUzs),
        wholesaleUsd: Number(row.wholesaleUsd),
        fxRate: Number(row.fxRate),
        marginPercent: Number(row.marginPercent),
        commissionPercent: Number(row.commissionPercent),
      }),
      email: row.email,
      phone: row.phone,
      provider: row.provider,
      order_url: orderUrl(row.locale, row.token),
      receipt_url: receiptUrl,
      issue_error: overdue ? IssueProblem.Timeout : row.issueError,
      issue_attempts: row.issueAttempts,
      events: events.map(event => ({ kind: event.kind, at: event.at, by: names.get(event.by ?? '') ?? '', note: event.note ?? '' })),
      paid_at: row.paidAt ? row.paidAt.toISOString() : null,
      refunded_at: row.refundedAt ? row.refundedAt.toISOString() : null,
      created_at: row.createdAt.toISOString(),
    }
  }
}
