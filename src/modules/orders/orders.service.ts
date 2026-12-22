import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import type { OnModuleInit } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { DataSource, In, IsNull, Repository } from 'typeorm'
import type { EntityManager } from 'typeorm'
import { PointsService } from '~/modules/points/points.service'
import { LeadEntity, LeadStatus } from '~/modules/leads/lead.entity'
import { LeadsService } from '~/modules/leads/leads.service'
import { LeadEventKind } from '~/modules/leads/lead-event.entity'
import { canSeeLead, canSeeOrder, seesAllOrders, seesMoney } from '~/modules/leads/lead.access'
import { can } from '~/modules/auth/rules/access.rules'
import type { IViewer } from '~/modules/leads/lead.access'
import { ORDER_PREFIX, numberFromReference, reference } from '~/shared/helpers/reference'
import { assertArchived, orderHasMoney, paymentsBlock } from '~/shared/helpers/archive'
import {
  ORDER_STATUSES,
  ORDER_TRANSITIONS,
  OrderEntity,
  OrderStatus,
  PASSPORT_CHECKED_STATUSES,
  PASSPORT_MARGIN_MONTHS,
  COMMITTED_STATUSES,
} from './order.entity'
import { OrderEventEntity } from './order-event.entity'
import { CLOCK_STATUSES, clockPath, leadTriggerOf, tashkentDay } from './order-flow'
import { DocumentsService } from './documents/documents.service'
import { OrderItemsService, withoutCost } from './items/order-items.service'
import { isEsimOrder, isMainLine } from './items/item-kinds'
import { ESIM_CHECKS, TOUR_CHECKS, advanceTarget, confirmationOf } from './confirmation.rules'
import { assertOrderTakesServices } from './items/item-rules'
import { chosenTier, giftDueDay, giftEsimDueSql, giftLines, giftTierOf } from './gifts/gift.rules'
import type { GiftTier, IGiftLine } from './gifts/gift.rules'
import type { IOrderItemInput } from './items/item-rules'
import type { IConfirmation } from './confirmation.rules'
import type { IOrderItemPayload } from './items/order-items.service'
import { documentMoneyOf } from './documents/document-lines'
import type { IDocumentMoney } from './documents/document-lines'
import { MIN_DEPOSIT_PERCENT } from '~/modules/finance/finance.rules'
import { pageOf } from '~/shared/helpers/pagination'
import type { IPage, IPageRequest } from '~/shared/helpers/pagination'

export interface IOrderTripInput {
  hotel_name?: string
  supplier_name?: string
  check_in?: string
  nights?: number
  adults?: number
  children?: number
  price_amount?: number
  price_currency?: string
  [key: string]: unknown
}

export interface IOrderCreateInput {
  trip?: IOrderTripInput
  traveller_name?: string
  country?: string
  deal_date?: string
  return_date?: string
  branch?: string
  note?: string
  passport_id?: string
  passport_expires_at?: string
}

export interface IOrderPatchInput {
  status?: string
  traveller_name?: string
  country?: string
  hotel_name?: string
  supplier_name?: string
  deal_date?: string | null
  check_in?: string | null
  return_date?: string | null
  nights?: number
  adults?: number
  children?: number
  price_amount?: number | null
  price_currency?: string
  manager_id?: string | null
  branch?: string
  supplier_order_id?: string
  passport_id?: string
  passport_expires_at?: string | null
  note?: string
  cancel_reason?: string
}

export interface IOrderPayload {
  uuid: string
  order_no: number
  ref: string
  lead_id: string
  status: string
  traveller_name: string
  country: string
  deal_date: string | null
  return_date: string | null
  manager_id: string | null
  manager_name: string
  branch: string
  supplier_order_id: string
  passport_id: string
  passport_expires_at: string | null
  hotel_name: string
  supplier_name: string
  check_in: string | null
  nights: number
  adults: number
  children: number
  price_amount: number | null
  price_currency: string
  trip: Record<string, unknown>
  items: IOrderItemPayload[]
  payment_status: string
  balance_uzs: number
  rates_basis: 'operator' | 'contract' | 'cbu' | null
  deposit_percent: number | null
  legacy_paid: boolean
  contract_signed_at: string | null
  confirmation: IConfirmation
  note: string
  cancel_reason: string
  archived_at: string | null
  /** Only on the archive list: money was recorded, so the order can't be deleted. */
  has_payments?: boolean
  client_id: string | null
  created_at: string
  updated_at: string
}

const addDays = (day: string, count: number): string => {
  const at = new Date(`${day}T00:00:00Z`)

  at.setUTCDate(at.getUTCDate() + count)

  return at.toISOString().slice(0, 10)
}

const addMonths = (day: string, count: number): string => {
  const at = new Date(`${day}T00:00:00Z`)

  at.setUTCMonth(at.getUTCMonth() + count)

  return at.toISOString().slice(0, 10)
}

export function tripEnd(order: Pick<OrderEntity, 'returnDate' | 'checkIn' | 'nights'>): string | null {
  if (order.returnDate) return order.returnDate
  if (order.checkIn) return addDays(order.checkIn, order.nights || 0)

  return null
}

export function passportProblem(
  order: Pick<OrderEntity, 'returnDate' | 'checkIn' | 'nights' | 'passportExpiresAt'>,
): 'expired' | 'short' | null {
  const end = tripEnd(order)

  if (!order.passportExpiresAt || !end) return null
  if (order.passportExpiresAt <= end) return 'expired'
  if (order.passportExpiresAt < addMonths(end, PASSPORT_MARGIN_MONTHS)) return 'short'

  return null
}

const text = (value: unknown, limit = 160): string =>
  typeof value === 'string' ? value.trim().slice(0, limit) : ''

const count = (value: unknown): number =>
  Number.isFinite(Number(value)) ? Math.max(0, Math.trunc(Number(value))) : 0

const asDate = (value: unknown): string | null =>
  /^\d{4}-\d{2}-\d{2}$/.test(String(value ?? '')) ? String(value) : null

export interface IOrderMoneyInput {
  id: string
  depositPercent: number | null
  legacyPaid: boolean
  supplierId: string | null
  currency: string
  items: IOrderItemPayload[]
}

export interface IOrderMoney {
  paymentStatus: string
  balanceUzs: number
  receivedUzs: number
  totalUzs: number
  depositUzs: number
  depositMet: boolean
  settled: boolean
  rates: Record<string, number>
  ratesDate: string | null
  ratesBasis: 'operator' | 'contract' | 'cbu' | null
  currency: string
}

export const supplierOf = (order: Pick<OrderEntity, 'trip'>): string | null =>
  typeof order.trip?.supplier_id === 'string' && order.trip.supplier_id ? order.trip.supplier_id : null

const valued = (items: IOrderItemPayload[], money: IOrderMoney | undefined): IOrderItemPayload[] => {
  if (!money || money.settled) return items

  return items.map((item) => {
    const rate = item.price_currency && item.price_currency !== 'UZS' ? money.rates[item.price_currency] : undefined

    if (!rate || item.price_amount === null) return item

    return { ...item, fx_rate: rate, fx_date: money.ratesDate ?? item.fx_date, price_uzs: Math.round(item.price_amount * rate) }
  })
}

export type OrderEvent =
  | { type: 'status', orderId: string, to: string }
  | { type: 'issued', orderId: string, itemId: string }
  | { type: 'payment', orderId: string, paymentId: string, amountUzs: number, method: string, paidAt: string, at: string, balanceUzs: number, receiptUrl: string | null }
  | { type: 'receipt', orderId: string, paymentId: string, amountUzs: number, kind: string, url: string }
  | { type: 'signature', orderId: string }

export interface IOrderQuery {
  q?: string
  status?: string
  manager?: string
  archived?: string
  gift?: string
}

export interface IGiftOffer {
  tier: GiftTier
  total_uzs: number
  adults: number
  added: boolean
  lines: Array<Pick<IGiftLine, 'kind' | 'title' | 'details'>>
}

export interface IGiftEsimRow {
  id: string
  status: string
  order_id: string
  order_ref: string
  traveller_name: string
  country: string
  check_in: string | null
  data_gb: number
  traveller: number
  manager_name: string
  due: boolean
}

interface IGiftEsimRaw {
  id: string
  status: string
  details: Record<string, unknown> | null
  order_id: string
  order_no: string | number | null
  order_created_at: Date
  traveller_name: string
  country: string
  check_in: string | null
  manager_name: string | null
}

const OPEN_GIFT: string[] = ['draft', 'requested', 'confirmed']

function giftEsimRowOf(row: IGiftEsimRaw, giftDay: string): IGiftEsimRow {
  const checkIn = row.check_in

  return {
    id: row.id,
    status: row.status,
    order_id: row.order_id,
    order_ref: reference(ORDER_PREFIX, Number(row.order_no ?? 0), row.order_created_at),
    traveller_name: row.traveller_name ?? '',
    country: row.country ?? '',
    check_in: checkIn,
    data_gb: Number(row.details?.data_gb ?? 0),
    traveller: Number(row.details?.traveller ?? 1),
    manager_name: row.manager_name ?? '',
    due: OPEN_GIFT.includes(row.status) && checkIn !== null && checkIn <= giftDay,
  }
}

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Injectable()
export class OrdersService implements OnModuleInit {
  constructor(
    @InjectRepository(OrderEntity)
    private readonly orders: Repository<OrderEntity>,
    @InjectRepository(OrderEventEntity)
    private readonly events: Repository<OrderEventEntity>,
    @InjectRepository(LeadEntity)
    private readonly leads: Repository<LeadEntity>,
    private readonly dataSource: DataSource,
    private readonly points: PointsService,
    private readonly documentFiles: DocumentsService,
    private readonly leadsService: LeadsService,
    private readonly itemsService: OrderItemsService,
  ) {}

  private readonly eventListeners: Array<(event: OrderEvent) => Promise<void>> = []

  onModuleInit(): void {
    this.leadsService.onRemove({
      check: async (leadId) => {
        if (await this.moneyIn(await this.orderIdsOf(leadId))) throw paymentsBlock()
      },
      purge: async leadId => this.purge(await this.orderIdsOf(leadId)),
    })
  }

  onEvent(listener: (event: OrderEvent) => Promise<void>): void {
    this.eventListeners.push(listener)
  }

  emit(event: OrderEvent): void {
    for (const listener of this.eventListeners) void listener(event).catch(() => undefined)
  }

  private paymentsOf: ((orders: IOrderMoneyInput[]) => Promise<Map<string, IOrderMoney>>) | null = null

  registerMoney(reader: (orders: IOrderMoneyInput[]) => Promise<Map<string, IOrderMoney>>): void {
    this.paymentsOf = reader
  }

  private signatureCheck: ((orderId: string) => Promise<void>) | null = null

  registerSignatureCheck(check: (orderId: string) => Promise<void>): void {
    this.signatureCheck = check
  }

  async recheckSignature(orderId: string): Promise<void> {
    await this.signatureCheck?.(orderId)
  }

  async signingMoney(orderId: string): Promise<{ totalUzs: number, depositUzs: number }> {
    const order = await this.orders.findOne({ where: { id: orderId } })

    if (!order) throw new NotFoundException('Order not found')

    const items = await this.itemsService.byOrder([orderId])
    const money = (await this.moneyOf([order], items)).get(orderId)
    const total = money?.totalUzs ?? documentMoneyOf(items.get(orderId) ?? []).totalUzs

    return { totalUzs: total, depositUzs: money?.depositUzs ?? 0 }
  }

  private documentGuard: ((documentId: string) => Promise<void>) | null = null

  private receiptsReader: ((orderId: string) => Promise<Set<string>>) | null = null

  registerReceipts(reader: (orderId: string) => Promise<Set<string>>): void {
    this.receiptsReader = reader
  }

  async receiptsOf(orderId: string): Promise<Set<string>> {
    return await this.receiptsReader?.(orderId) ?? new Set()
  }

  async responsibleFor(orderId: string): Promise<string | null> {
    const order = await this.orders.findOne({ where: { id: orderId }, select: { id: true, managerId: true, leadId: true } })

    if (!order || order.managerId) return order?.managerId ?? null

    return (await this.leads.findOne({ where: { id: order.leadId }, select: { id: true, managerId: true } }))?.managerId ?? null
  }

  registerDocumentGuard(guard: (documentId: string) => Promise<void>): void {
    this.documentGuard = guard
  }

  async assertDocumentRemovable(documentId: string): Promise<void> {
    await this.documentGuard?.(documentId)
  }

  async itemsOf(orderId: string): Promise<IOrderItemPayload[]> {
    return (await this.itemsService.byOrder([orderId])).get(orderId) ?? []
  }

  async headOf(orderId: string): Promise<{ orderNo: number, status: string, leadId: string }> {
    const order = await this.orders.findOne({ where: { id: orderId }, select: { id: true, orderNo: true, status: true, leadId: true } })

    if (!order) throw new NotFoundException('Order not found')

    return { orderNo: Number(order.orderNo), status: order.status, leadId: order.leadId }
  }

  async moneyContextOf(orderId: string): Promise<{ depositPercent: number | null, legacyPaid: boolean, supplierId: string | null, currency: string, checkIn: string | null, balanceDueDate: string | null }> {
    const order = await this.orders.findOne({ where: { id: orderId } })

    return {
      depositPercent: order?.depositPercent ?? null,
      legacyPaid: order?.legacyPaid ?? false,
      supplierId: order ? supplierOf(order) : null,
      currency: order?.priceCurrency ?? '',
      checkIn: order?.checkIn ?? null,
      balanceDueDate: order?.balanceDueDate ?? null,
    }
  }


  async confirmItem(orderId: string, itemId: string, supplierRef: unknown, viewer: IViewer): Promise<IOrderPayload> {
    await this.visible(orderId, viewer)

    const ref = text(supplierRef, 80)

    if (!ref) throw new BadRequestException('The supplier booking number is required')

    const order = await this.dataSource.transaction(async (manager) => {
      const item = await this.itemsService.confirm(manager, orderId, itemId, ref)
      const orders = manager.getRepository(OrderEntity)
      const found = await orders.findOne({ where: { id: orderId } })

      if (!found) throw new NotFoundException('Order not found')

      if (isMainLine(item)) {
        found.supplierOrderId = ref
        found.updatedAt = new Date()
        await orders.save(found)
      }

      return found
    })

    await this.advance(order.id, viewer.id)

    return this.one(order.id, viewer)
  }

  async advance(orderId: string, actorId: string | null): Promise<boolean> {
    await this.recheckSignature(orderId)

    const order = await this.orders.findOne({ where: { id: orderId } })

    if (!order) return false

    const items = await this.itemsService.byOrder([orderId])
    const money = await this.moneyOf([order], items)
    const confirmation = this.confirmationFor(order, items.get(orderId) ?? [], money.get(orderId))
    const target = advanceTarget(order.status, confirmation, isEsimOrder(order) ? null : passportProblem(order))

    if (!target) return false

    const path = target === 'confirmed' && order.status === OrderStatus.Draft
      ? [OrderStatus.Requested, OrderStatus.Confirmed]
      : [target as OrderStatus]

    const moved = await this.dataSource.transaction(async (manager) => {
      const repository = manager.getRepository(OrderEntity)
      const fresh = await repository.findOne({ where: { id: orderId } })

      if (!fresh || fresh.status !== order.status) return false

      for (const next of path) await this.moveTo(manager, fresh, next, actorId)

      fresh.updatedAt = new Date()
      await repository.save(fresh)
      await this.itemsService.syncPackage(manager, fresh)
      await this.itemsService.syncExtras(manager, fresh)

      return true
    })

    if (moved) this.emit({ type: 'status', orderId, to: path.at(-1)! })

    return moved
  }

  private async moveTo(manager: EntityManager, order: OrderEntity, next: OrderStatus, actorId: string | null): Promise<void> {
    await manager.getRepository(OrderEventEntity).save({
      orderId: order.id,
      fromStatus: order.status,
      toStatus: next,
      actorId,
    })

    order.status = next

    if (actorId) await this.followOrder(manager, order, next, actorId)
  }

  async addItem(orderId: string, input: IOrderItemInput, viewer: IViewer): Promise<IOrderPayload> {
    return this.changeItems(orderId, viewer, async (manager, order) => {
      assertOrderTakesServices(order.status)
      await this.itemsService.add(manager, order, input ?? {})
    })
  }

  async giftOffer(orderId: string, viewer: IViewer): Promise<IGiftOffer> {
    const order = await this.visible(orderId, viewer)

    if (isEsimOrder(order)) throw new BadRequestException('eSIM orders take no gift')

    const { totalUzs } = await this.signingMoney(orderId)
    const tier = giftTierOf(totalUzs)

    return {
      tier,
      total_uzs: Math.round(totalUzs),
      adults: order.adults,
      added: await this.itemsService.hasGift(orderId),
      lines: giftLines(tier, order).map(({ kind, title, details }) => ({ kind, title, details })),
    }
  }

  async addGift(orderId: string, tier: unknown, viewer: IViewer): Promise<IOrderPayload> {
    const order = await this.visible(orderId, viewer)

    if (isEsimOrder(order)) throw new BadRequestException('eSIM orders take no gift')
    if (await this.itemsService.hasGift(orderId)) {
      throw new ConflictException({ statusCode: 409, code: 'gift_added', message: 'This order already has its gift' })
    }

    const chosen = chosenTier(tier, (await this.signingMoney(orderId)).totalUzs)

    return this.changeItems(orderId, viewer, async (manager, found) => {
      assertOrderTakesServices(found.status)
      await this.itemsService.addGift(manager, found, giftLines(chosen, found))
    })
  }

  async giftEsims(request: IPageRequest, state?: string): Promise<IPage<IGiftEsimRow, { open: number, issued: number, due: number }>> {
    const giftDay = giftDueDay()
    const from = `from order_items i
      join orders o on o.id = i.order_id
      join leads l on l.id = o.lead_id`
    const scope = `i.kind = 'esim' and i.details ? 'gift' and o.archived_at is null and l.archived_at is null`
    const open = `i.status not in ('issued', 'cancelled', 'rejected') and o.status not in ('cancelled', 'completed')`
    const issued = `i.status = 'issued'`
    const filter = state === 'issued' ? issued : state === 'all' ? 'true' : open
    const [rows, counts] = await Promise.all([
      this.dataSource.query(
        `select i.id, i.status, i.details, o.id as order_id, o.order_no, o.created_at as order_created_at,
            o.traveller_name, o.country, to_char(o.check_in, 'YYYY-MM-DD') as check_in,
            trim(concat(u.first_name, ' ', u.last_name)) as manager_name
          ${from}
          left join users u on u.id = coalesce(o.manager_id, l.manager_id)
          where ${scope} and ${filter}
          order by o.check_in asc nulls last, o.order_no asc, (i.details->>'traveller')::int asc nulls last
          limit $1 offset $2`,
        [request.perPage, request.skip],
      ) as Promise<IGiftEsimRaw[]>,
      this.dataSource.query(
        `select count(*) filter (where ${filter})::int as total,
            count(*) filter (where ${open})::int as open,
            count(*) filter (where ${issued})::int as issued,
            count(*) filter (where ${open} and o.check_in is not null and o.check_in <= $1)::int as due
          ${from}
          where ${scope}`,
        [giftDay],
      ) as Promise<Array<{ total: number, open: number, issued: number, due: number }>>,
    ])
    const count = counts[0] ?? { total: 0, open: 0, issued: 0, due: 0 }
    const items = rows.map(row => giftEsimRowOf(row, giftDay))

    return pageOf(items, count.total, request, { open: count.open, issued: count.issued, due: count.due })
  }

  async updateItem(orderId: string, itemId: string, input: IOrderItemInput, viewer: IViewer): Promise<IOrderPayload> {
    return this.changeItems(orderId, viewer, async (manager) => {
      await this.itemsService.update(manager, orderId, itemId, input ?? {})
    })
  }

  async removeItem(orderId: string, itemId: string, viewer: IViewer): Promise<IOrderPayload> {
    return this.changeItems(orderId, viewer, async (manager) => {
      await this.itemsService.remove(manager, orderId, itemId)
    })
  }

  async assertItemIssuable(orderId: string, itemId: string, viewer: IViewer): Promise<void> {
    await this.visible(orderId, viewer)
    await this.itemsService.assertIssuable(orderId, itemId)
  }

  async issueItem(orderId: string, itemId: string, documentId: string | null, viewer: IViewer): Promise<IOrderPayload> {
    const payload = await this.changeItems(orderId, viewer, async (manager) => {
      await this.itemsService.issue(manager, orderId, itemId, documentId)
    })

    this.emit({ type: 'issued', orderId, itemId })

    return payload
  }

  private async changeItems(
    orderId: string,
    viewer: IViewer,
    work: (manager: EntityManager, order: OrderEntity) => Promise<void>,
  ): Promise<IOrderPayload> {
    await this.visible(orderId, viewer)

    const order = await this.dataSource.transaction(async (manager) => {
      const orders = manager.getRepository(OrderEntity)
      const found = await orders.findOne({ where: { id: orderId } })

      if (!found) throw new NotFoundException('Order not found')

      await work(manager, found)

      found.updatedAt = new Date()
      await orders.save(found)

      return found
    })

    await this.recheckSignature(orderId)

    return (await this.payloads([order], viewer))[0]!
  }

  async customerMoney(orderId: string): Promise<IDocumentMoney & { paymentStatus: string }> {
    const order = await this.orders.findOne({ where: { id: orderId } })

    if (!order) throw new NotFoundException('Order not found')

    const items = await this.itemsService.byOrder([orderId])
    const money = (await this.moneyOf([order], items)).get(orderId)

    return {
      ...documentMoneyOf(valued(items.get(orderId) ?? [], money), money),
      paymentStatus: money?.paymentStatus ?? 'unpaid',
    }
  }

  async documentMoney(orderId: string): Promise<IDocumentMoney> {
    const order = await this.orders.findOne({ where: { id: orderId } })

    if (!order) throw new NotFoundException('Order not found')

    const items = await this.itemsService.byOrder([orderId])
    const money = (await this.moneyOf([order], items)).get(orderId)

    return documentMoneyOf(valued(items.get(orderId) ?? [], money), money)
  }

  async markContract(orderId: string, documentId: string): Promise<void> {
    await this.orders.update({ id: orderId }, { contractSignedAt: new Date(), contractDocumentId: documentId, updatedAt: new Date() })
  }

  async documentRemoved(documentId: string): Promise<void> {
    await this.orders.update({ contractDocumentId: documentId }, { contractSignedAt: null, contractDocumentId: null, updatedAt: new Date() })
    await this.itemsService.forgetDocument(documentId)
  }

  async setDepositPercent(orderId: string, percent: unknown, viewer: IViewer): Promise<void> {
    const order = await this.visible(orderId, viewer)
    const value = percent === null ? null : Number(percent)

    if (value !== null && (!Number.isInteger(value) || value < MIN_DEPOSIT_PERCENT || value > 100)) {
      throw new BadRequestException(`The deposit must be a whole percent from ${MIN_DEPOSIT_PERCENT} to 100`)
    }

    order.depositPercent = value
    order.updatedAt = new Date()

    await this.orders.save(order)
    await this.recheckSignature(orderId)
  }

  async setBalanceDue(orderId: string, date: unknown, viewer: IViewer): Promise<void> {
    const order = await this.visible(orderId, viewer)
    const value = date === null || date === '' ? null : String(date ?? '')

    if (value !== null && !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new BadRequestException('Pick a date for the balance')
    if (value !== null && order.checkIn && value > order.checkIn) throw new BadRequestException('The balance must be due before departure')

    order.balanceDueDate = value
    order.updatedAt = new Date()

    await this.orders.save(order)
    await this.recheckSignature(orderId)
  }

  async forLead(leadId: string, viewer: IViewer): Promise<IOrderPayload[]> {
    const lead = await this.leads.findOne({ where: { id: leadId } })

    if (!lead || !canSeeLead(viewer, lead)) throw new NotFoundException('Lead not found')

    const rows = (await this.orders.find({ where: { leadId }, order: { createdAt: 'ASC' } }))
      .filter(row => canSeeOrder(viewer, row, lead))

    return this.payloads(rows, viewer)
  }

  async list(query: IOrderQuery, viewer: IViewer): Promise<IOrderPayload[]> {
    const rows = await this.filtered(query, viewer).take(500).getMany()

    return this.payloads(rows, viewer)
  }

  async page(
    query: IOrderQuery,
    request: IPageRequest,
    viewer: IViewer,
  ): Promise<IPage<IOrderPayload, { all: number, live: number, mine: number, free: number }>> {
    const [rows, total] = await this.filtered(query, viewer).skip(request.skip).take(request.perPage).getManyAndCount()
    const scope = { archived: query.archived }
    const [all, done, mine, free, payloads, paid] = await Promise.all([
      this.filtered(scope, viewer).getCount(),
      this.filtered({ ...scope, status: OrderStatus.Completed }, viewer).getCount(),
      this.filtered({ ...scope, manager: 'me' }, viewer).getCount(),
      this.filtered({ ...scope, manager: 'none' }, viewer).getCount(),
      this.payloads(rows, viewer),
      query.archived === '1' ? this.paidOrderIds(rows.map(row => row.id)) : Promise.resolve(null),
    ])
    const items = paid ? payloads.map(item => ({ ...item, has_payments: paid.has(item.uuid) })) : payloads

    return pageOf(items, total, request, { all, live: all - done, mine, free })
  }

  private filtered(query: IOrderQuery, viewer: IViewer) {
    const builder = this.orders.createQueryBuilder('o').leftJoin(LeadEntity, 'lead', 'lead.id = o.leadId')

    builder.andWhere(query.archived === '1'
      ? '(o.archivedAt is not null or lead.archivedAt is not null)'
      : 'o.archivedAt is null and lead.archivedAt is null')

    if (!seesAllOrders(viewer)) {
      builder.andWhere('(o.managerId = :viewer or (o.managerId is null and lead.managerId = :viewer))', { viewer: viewer.id })
    }

    if (query.manager === 'me') builder.andWhere('o.managerId = :me', { me: viewer.id })
    else if (query.manager === 'none') builder.andWhere('o.managerId is null')
    else if (query.manager && /^[0-9a-f-]{36}$/i.test(query.manager)) {
      builder.andWhere('o.managerId = :manager', { manager: query.manager })
    }

    if (query.status && ORDER_STATUSES.includes(query.status as OrderStatus)) {
      builder.andWhere('o.status = :status', { status: query.status })
    }

    if (query.gift === 'due') builder.andWhere(giftEsimDueSql('o'), { giftDay: giftDueDay() })

    const needle = (query.q ?? '').trim()

    const byRef = numberFromReference(needle, ORDER_PREFIX)

    if (byRef !== null) {
      builder.andWhere('o.orderNo = :number', { number: byRef })
    }
    else if (needle) {
      const like = `%${needle.toLowerCase()}%`

      builder.andWhere(
        `(lower(o.travellerName) like :like or lower(o.hotelName) like :like
          or lower(o.supplierName) like :like or lower(o.country) like :like
          or lower(o.supplierOrderId) like :like or cast(o.orderNo as text) like :like)`,
        { like },
      )
    }

    return builder.orderBy('o.orderNo', 'DESC')
  }

  async one(id: string, viewer: IViewer): Promise<IOrderPayload> {
    const order = await this.visible(id, viewer)

    return (await this.payloads([order], viewer))[0]!
  }

  async assertVisible(id: string, viewer: IViewer): Promise<void> {
    await this.visible(id, viewer)
  }

  async history(id: string, viewer: IViewer) {
    await this.visible(id, viewer)

    const rows = await this.events.find({ where: { orderId: id }, order: { createdAt: 'ASC' } })
    const names = await this.leadsService.namesOf(rows.map(row => row.actorId))

    return rows.map(row => ({
      from: row.fromStatus,
      to: row.toStatus,
      actor_id: row.actorId,
      actor_name: row.actorId ? names.get(row.actorId) ?? null : null,
      at: row.createdAt.toISOString(),
    }))
  }

  async create(leadId: string, input: IOrderCreateInput, viewer: IViewer): Promise<IOrderPayload> {
    const lead = await this.leads.findOne({ where: { id: leadId } })

    if (!lead || !canSeeLead(viewer, lead)) throw new NotFoundException('Lead not found')

    if (lead.status === LeadStatus.Rejected) {
      throw new ConflictException('A rejected lead cannot take new orders')
    }

    if (lead.archivedAt) throw new ConflictException('Restore the lead before creating an order')

    const trip = input.trip ?? {}
    const amount = Number(trip.price_amount)

    if (!text(trip.hotel_name, 240) && !text(lead.hotelName, 240)) {
      throw new ConflictException('Pick a tour for the lead before creating an order')
    }

    const order = this.orders.create({
      leadId,
      status: OrderStatus.Draft,
      note: text(input.note, 2000),
      passportId: text(input.passport_id, 40),
      passportExpiresAt: asDate(input.passport_expires_at),
      travellerName: text(input.traveller_name, 240),
      country: text(input.country, 120) || text(trip.route_to_label, 120) || text(trip.route_to, 120),
      dealDate: asDate(input.deal_date),
      returnDate: asDate(input.return_date),
      managerId: null,
      branch: text(input.branch, 120),
      hotelName: text(trip.hotel_name, 240),
      supplierName: text(trip.supplier_name, 120),
      checkIn: asDate(trip.check_in),
      nights: count(trip.nights),
      adults: count(trip.adults),
      children: count(trip.children),
      priceAmount: Number.isFinite(amount) && amount > 0 ? String(amount) : null,
      priceCurrency: text(trip.price_currency, 8),
      trip: trip as Record<string, unknown>,
      ...(trip.product === 'esim' ? { depositPercent: 100 } : {}),
    })

    const saved = await this.dataSource.transaction(async (manager) => {
      await this.leadsService.orderPlaced(manager, lead, viewer)

      order.managerId = lead.managerId

      const stored = await manager.getRepository(OrderEntity).save(order)

      await this.itemsService.syncPackage(manager, stored)

      await manager.getRepository(OrderEventEntity).save({
        orderId: stored.id,
        fromStatus: null,
        toStatus: OrderStatus.Draft,
        actorId: viewer.id,
      })

      return stored
    })

    return this.one(saved.id, viewer)
  }

  async patch(id: string, input: IOrderPatchInput, viewer: IViewer): Promise<IOrderPayload> {
    await this.visible(id, viewer)
    await this.recheckSignature(id)

    const actorId = viewer.id

    const saved = await this.dataSource.transaction(async (manager) => {
      const orders = manager.getRepository(OrderEntity)
      const order = await orders.findOne({ where: { id } })

      if (!order) throw new NotFoundException('Order not found')

      let completed = false
      let movedTo: string | null = null

      if (input.supplier_order_id !== undefined) order.supplierOrderId = text(input.supplier_order_id, 80)
      if (input.passport_id !== undefined) order.passportId = text(input.passport_id, 40)
      if (input.passport_expires_at !== undefined) order.passportExpiresAt = asDate(input.passport_expires_at)
      if (input.note !== undefined) order.note = text(input.note, 2000)
      if (input.traveller_name !== undefined) order.travellerName = text(input.traveller_name, 240)
      if (input.country !== undefined) order.country = text(input.country, 120)
      if (input.hotel_name !== undefined) order.hotelName = text(input.hotel_name, 240)
      if (input.supplier_name !== undefined) order.supplierName = text(input.supplier_name, 120)
      if (input.deal_date !== undefined) order.dealDate = asDate(input.deal_date)
      if (input.check_in !== undefined) order.checkIn = asDate(input.check_in)
      if (input.return_date !== undefined) order.returnDate = asDate(input.return_date)
      if (input.nights !== undefined) order.nights = count(input.nights)
      if (input.adults !== undefined) order.adults = count(input.adults)
      if (input.children !== undefined) order.children = count(input.children)
      if (input.price_currency !== undefined) order.priceCurrency = text(input.price_currency, 8)
      if (input.manager_id !== undefined && (input.manager_id || null) !== order.managerId) {
        if (!can(viewer.role, 'leads.assign')) throw new ForbiddenException('Only a manager can reassign an order')

        const target = input.manager_id || null

        if (target) await this.leadsService.assertStaff(target)

        await this.leadsService.record(manager, order.leadId, LeadEventKind.OrderAssigned, {
          from: order.managerId,
          to: target,
          subject: reference(ORDER_PREFIX, Number(order.orderNo ?? 0), order.createdAt),
          actorId,
        })

        order.managerId = target
      }
      if (input.branch !== undefined) order.branch = text(input.branch, 120)

      if (input.price_amount !== undefined) {
        order.priceAmount = input.price_amount === null ? null : String(input.price_amount)
      }

      if (input.status !== undefined && input.status !== order.status) {
        const next = this.assertTransition(order.status, input.status)

        this.assertMayEnter(order, next, input.cancel_reason)

        if (next === OrderStatus.Requested && order.status === OrderStatus.Draft) await this.assertRequestable(order)
        if (next === OrderStatus.Confirmed) await this.assertConfirmable(order)

        await this.moveTo(manager, order, next, actorId)

        if (next === OrderStatus.Cancelled) order.cancelReason = text(input.cancel_reason, 500)

        completed = next === OrderStatus.Completed
        movedTo = next
      }

      order.updatedAt = new Date()

      await orders.save(order)
      await this.itemsService.syncPackage(manager, order)
      await this.itemsService.syncExtras(manager, order)

      if (completed) await this.points.awardFor(order, manager)

      return { order, movedTo }
    })

    if (saved.movedTo) this.emit({ type: 'status', orderId: id, to: saved.movedTo })

    await this.recheckSignature(id)

    const passportTouched = input.passport_expires_at !== undefined || input.passport_id !== undefined

    if (passportTouched && input.status === undefined && await this.advance(id, actorId)) return this.one(id, viewer)

    return (await this.payloads([saved.order], viewer))[0]!
  }

  async archive(id: string, viewer: IViewer): Promise<IOrderPayload> {
    return this.setArchived(id, viewer, true)
  }

  async restore(id: string, viewer: IViewer): Promise<IOrderPayload> {
    return this.setArchived(id, viewer, false)
  }

  private async setArchived(id: string, viewer: IViewer, archived: boolean): Promise<IOrderPayload> {
    const order = await this.visible(id, viewer)

    if (Boolean(order.archivedAt) !== archived) {
      order.archivedAt = archived ? new Date() : null
      order.archivedBy = archived ? viewer.id : null
      order.updatedAt = new Date()

      await this.orders.save(order)
    }

    return (await this.payloads([order], viewer))[0]!
  }

  async remove(id: string, viewer: IViewer): Promise<void> {
    const order = await this.visible(id, viewer)
    const lead = order.archivedAt ? null : await this.leads.findOne({ where: { id: order.leadId }, select: { id: true, archivedAt: true } })

    assertArchived(order.archivedAt ?? lead?.archivedAt)

    await this.purge([order.id])
  }

  private async orderIdsOf(leadId: string): Promise<string[]> {
    return (await this.orders.find({ where: { leadId }, select: { id: true } })).map(row => row.id)
  }

  private async moneyIn(orderIds: string[], manager: EntityManager = this.dataSource.manager): Promise<boolean> {
    if (!orderIds.length) return false

    const [row] = await manager.query<Array<{ paid: boolean }>>(
      `select exists (select 1 from orders o where o.id = any($1::uuid[]) and ${orderHasMoney('o.id')}) as paid`,
      [orderIds],
    )

    return Boolean(row?.paid)
  }

  private async paidOrderIds(orderIds: string[]): Promise<Set<string>> {
    if (!orderIds.length) return new Set()

    const rows = await this.dataSource.query<Array<{ id: string }>>(
      `select o.id from orders o where o.id = any($1::uuid[]) and ${orderHasMoney('o.id')}`,
      [orderIds],
    )

    return new Set(rows.map(row => row.id))
  }

  private async purge(orderIds: string[]): Promise<void> {
    if (!orderIds.length) return

    const files = await this.documentFiles.filesOf(orderIds)

    await this.dataSource.transaction(async (manager) => {
      await manager.query(`select id from orders where id = any($1::uuid[]) for update`, [orderIds])

      if (await this.moneyIn(orderIds, manager)) throw paymentsBlock()

      await manager.query(`delete from uzum_payments where order_id = any($1::uuid[])`, [orderIds])
      await manager.query(`delete from order_signatures where order_id = any($1::uuid[])`, [orderIds])
      await manager.query(`delete from order_travellers where order_id = any($1::uuid[])`, [orderIds])
      await manager.query(`delete from orders where id = any($1::uuid[])`, [orderIds])
    })

    await this.documentFiles.dropFiles(files)
  }

  async refsOfLead(leadId: string): Promise<Array<{ ref: string, status: string, createdAt: Date }>> {
    const rows = await this.orders.find({ where: { leadId, archivedAt: IsNull() }, order: { createdAt: 'ASC' } })

    return rows.map(row => ({
      ref: reference(ORDER_PREFIX, Number(row.orderNo ?? 0), row.createdAt),
      status: row.status,
      createdAt: row.createdAt,
    }))
  }

  async assertLeadMayBecome(leadId: string, next: string): Promise<void> {
    if (next !== LeadStatus.Rejected) return

    const settled = await this.orders
      .createQueryBuilder('o')
      .where('o.leadId = :leadId', { leadId })
      .andWhere('o.status in (:...statuses)', { statuses: COMMITTED_STATUSES })
      .getCount()

    if (settled) {
      throw new ConflictException('This lead has a confirmed order and cannot be rejected')
    }
  }

  private async assertRequestable(order: OrderEntity): Promise<void> {
    const items = await this.itemsService.byOrder([order.id])
    const money = await this.moneyOf([order], items)
    const { request } = this.confirmationFor(order, items.get(order.id) ?? [], money.get(order.id))

    if (request.ready) return

    throw new ConflictException({
      message: `The booking cannot be sent to the operator yet: ${request.missing.join(', ')}`,
      code: 'request_unsecured',
      missing: request.missing,
    })
  }

  private async assertConfirmable(order: OrderEntity): Promise<void> {
    const items = await this.itemsService.byOrder([order.id])
    const money = await this.moneyOf([order], items)
    const confirmation = this.confirmationFor(order, items.get(order.id) ?? [], money.get(order.id))

    if (confirmation.ready || confirmation.mode !== 'enforce') return

    throw new ConflictException({
      message: `The order cannot be confirmed yet: ${confirmation.missing.join(', ')}`,
      code: 'confirmation_incomplete',
      missing: confirmation.missing,
    })
  }

  private assertMayEnter(order: OrderEntity, next: OrderStatus, cancelReason?: string): void {
    if (next === OrderStatus.Cancelled && !text(cancelReason, 500)) {
      throw new BadRequestException('A cancelled order needs a reason')
    }

    if (!PASSPORT_CHECKED_STATUSES.includes(next)) return

    const problem = passportProblem(order)

    if (problem === 'expired') {
      throw new ConflictException('The passport expires before the trip ends')
    }

    if (problem === 'short') {
      throw new ConflictException(`The passport must stay valid ${PASSPORT_MARGIN_MONTHS} months after the trip ends`)
    }
  }

  private assertTransition(from: string, to: string): OrderStatus {
    if (!ORDER_STATUSES.includes(to as OrderStatus)) {
      throw new BadRequestException('Unknown order status')
    }

    const allowed = ORDER_TRANSITIONS[from as OrderStatus] ?? []

    if (!allowed.includes(to as OrderStatus)) {
      throw new ConflictException(`An order cannot go from ${from} to ${to}`)
    }

    return to as OrderStatus
  }

  private async followOrder(manager: EntityManager, order: OrderEntity, status: OrderStatus, actorId: string): Promise<void> {
    const trigger = leadTriggerOf(status)

    if (!trigger) return

    const leads = manager.getRepository(LeadEntity)
    const lead = await leads.findOne({ where: { id: order.leadId } })

    if (!lead) return

    if (trigger === 'reopened') {
      const live = await manager.getRepository(OrderEntity)
        .createQueryBuilder('o')
        .where('o.leadId = :leadId', { leadId: lead.id })
        .andWhere('o.id != :id', { id: order.id })
        .andWhere('o.status != :cancelled', { cancelled: OrderStatus.Cancelled })
        .getCount()

      if (live) return
    }

    const fresh = lead.status === LeadStatus.New

    if (!(await this.leadsService.follow(manager, lead, trigger, actorId))) return

    if (fresh && !lead.firstResponseAt) lead.firstResponseAt = new Date()

    lead.updatedAt = new Date()

    await leads.save(lead)
  }

  async tickClock(now = new Date()): Promise<number> {
    const today = tashkentDay(now)
    const due = await this.orders
      .createQueryBuilder('o')
      .select(['o.id'])
      .where('o.status in (:...statuses)', { statuses: CLOCK_STATUSES })
      .andWhere('o.archivedAt is null')
      .andWhere('o.checkIn is not null')
      .andWhere('o.checkIn <= :today', { today })
      .getMany()

    let moved = 0

    for (const { id } of due) {
      if (await this.clock(id, today)) moved += 1
    }

    return moved
  }

  private async clock(orderId: string, today: string): Promise<boolean> {
    const to = await this.dataSource.transaction(async (manager) => {
      const repository = manager.getRepository(OrderEntity)
      const order = await repository.findOne({ where: { id: orderId }, lock: { mode: 'pessimistic_write' } })

      if (!order || order.archivedAt) return null

      const path = clockPath(order, today)

      if (!path.length) return null

      for (const next of path) await this.moveTo(manager, order, next, null)

      order.updatedAt = new Date()

      await repository.save(order)
      await this.itemsService.syncPackage(manager, order)
      await this.itemsService.syncExtras(manager, order)

      if (order.status === OrderStatus.Completed) await this.points.awardFor(order, manager)

      return path.at(-1)!
    })

    if (to) this.emit({ type: 'status', orderId, to })

    return Boolean(to)
  }

  private async visible(id: string, viewer: IViewer): Promise<OrderEntity> {
    const order = await this.orders.findOne({ where: { id } })

    if (!order) throw new NotFoundException('Order not found')

    if (seesAllOrders(viewer) || order.managerId === viewer.id) return order

    const lead = order.managerId ? null : await this.leads.findOne({ where: { id: order.leadId } })

    if (!canSeeOrder(viewer, order, lead)) throw new NotFoundException('Order not found')

    return order
  }

  private async payloads(rows: OrderEntity[], viewer: IViewer): Promise<IOrderPayload[]> {
    const ids = rows.map(row => row.id)
    const leadIds = [...new Set(rows.map(row => row.leadId))]
    const [names, items, leads] = await Promise.all([
      this.leadsService.namesOf(rows.map(row => row.managerId)),
      this.itemsService.byOrder(ids),
      leadIds.length ? this.leads.find({ where: { id: In(leadIds) }, select: { id: true, userId: true } }) : Promise.resolve([]),
    ])
    const clients = new Map(leads.map(lead => [lead.id, lead.userId]))

    const money = await this.moneyOf(rows, items)

    return rows.map((row) => {
      const payload = this.toPayload(row, names, items.get(row.id) ?? [], money.get(row.id))

      return { ...payload, items: seesMoney(viewer) ? payload.items : payload.items.map(withoutCost), client_id: clients.get(row.leadId) ?? null }
    })
  }

  private async moneyOf(rows: OrderEntity[], items: Map<string, IOrderItemPayload[]>): Promise<Map<string, IOrderMoney>> {
    if (!this.paymentsOf) return new Map()

    return this.paymentsOf(rows.map(row => ({
      id: row.id,
      depositPercent: row.depositPercent,
      legacyPaid: row.legacyPaid,
      supplierId: supplierOf(row),
      currency: row.priceCurrency,
      items: items.get(row.id) ?? [],
    })))
  }

  private confirmationFor(row: OrderEntity, items: IOrderItemPayload[], money: IOrderMoney | undefined): IConfirmation {
    return confirmationOf({
      items: items.map(item => ({ title: item.title, kind: item.kind, status: item.status, required: item.required_for_confirmation })),
      contractSignedAt: row.contractSignedAt,
      depositMet: money?.depositMet ?? false,
      receivedUzs: money?.receivedUzs ?? 0,
      depositUzs: money?.depositUzs ?? 0,
      legacyPaid: row.legacyPaid,
      passportExpiresAt: row.passportExpiresAt,
      passportProblem: passportProblem(row),
    }, undefined, isEsimOrder(row) ? ESIM_CHECKS : TOUR_CHECKS)
  }

  private toPayload(
    row: OrderEntity,
    names: Map<string, string>,
    items: IOrderItemPayload[],
    money: IOrderMoney | undefined,
  ): IOrderPayload {
    return {
      uuid: row.id,
      order_no: Number(row.orderNo ?? 0),
      ref: reference(ORDER_PREFIX, Number(row.orderNo ?? 0), row.createdAt),
      lead_id: row.leadId,
      status: row.status,
      traveller_name: row.travellerName ?? '',
      country: row.country ?? '',
      deal_date: row.dealDate,
      return_date: row.returnDate,
      manager_id: row.managerId,
      manager_name: row.managerId ? names.get(row.managerId) ?? '' : '',
      branch: row.branch ?? '',
      supplier_order_id: row.supplierOrderId ?? '',
      passport_id: row.passportId ?? '',
      passport_expires_at: row.passportExpiresAt,
      hotel_name: row.hotelName,
      supplier_name: row.supplierName,
      check_in: row.checkIn,
      nights: row.nights,
      adults: row.adults,
      children: row.children,
      price_amount: row.priceAmount === null ? null : Number(row.priceAmount),
      price_currency: row.priceCurrency,
      trip: row.trip ?? {},
      items: valued(items, money),
      payment_status: money?.paymentStatus ?? 'unpaid',
      balance_uzs: money?.balanceUzs ?? 0,
      rates_basis: money?.ratesBasis ?? null,
      deposit_percent: row.depositPercent,
      legacy_paid: row.legacyPaid,
      contract_signed_at: row.contractSignedAt ? row.contractSignedAt.toISOString() : null,
      confirmation: this.confirmationFor(row, items, money),
      note: row.note ?? '',
      cancel_reason: row.cancelReason ?? '',
      archived_at: row.archivedAt ? row.archivedAt.toISOString() : null,
      client_id: null,
      created_at: row.createdAt.toISOString(),
      updated_at: row.updatedAt.toISOString(),
    }
  }
}
