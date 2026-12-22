import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { In, Repository } from 'typeorm'
import type { EntityManager } from 'typeorm'
import { OrdersService } from '~/modules/orders/orders.service'
import type { IOrderMoney, IOrderMoneyInput } from '~/modules/orders/orders.service'
import type { IOrderItemPayload } from '~/modules/orders/items/order-items.service'
import { DocumentsService } from '~/modules/orders/documents/documents.service'
import { LeadsService } from '~/modules/leads/leads.service'
import { seesMoney } from '~/modules/leads/lead.access'
import type { IViewer } from '~/modules/leads/lead.access'
import type { IUploadedFile } from '~/shared/storage/storage.service'
import { PaymentEntity } from './payment.entity'
import { FiscalReceiptEntity } from './fiscal-receipt.entity'
import { FiscalKind, FiscalSource, expectedKinds, fiscalMissing, fiscalSince, kindAllowed, parseFiscalLink, takesFiscal } from './fiscal.rules'
import type { IFiscalLink } from './fiscal.rules'
import {
  CUSTOMER_DIRECTIONS, MANUAL_METHODS, PAYMENT_CURRENCIES, PAYMENT_DIRECTIONS, SYSTEM_METHODS,
  PaymentStatus, balanceDueOf, basisOf, rateFor, summarize, toUzs,
} from './finance.rules'
import type { IBalanceDue } from './finance.rules'
import { OperatorRatesService } from './operator-rates.service'
import type { IOrderRates } from './operator-rates.service'
import { PaymentDirection } from './finance.rules'
import type { ILedgerEntry, IPricedItem, RateBasis, RateTable } from './finance.rules'

export interface IPaymentInput {
  direction?: string
  amount?: string | number
  currency?: string
  fx_rate?: string | number
  method?: string
  paid_at?: string
  item_id?: string
  note?: string
  fiscal_url?: string
  fiscal_kind?: string
}

export interface IFiscalInput {
  kind?: string
  url?: string
}

export interface IFiscalPayload {
  kind: string
  url: string
  terminal_id: string
  receipt_number: string
  fiscal_sign: string
  issued_at: string | null
  source: string
}

export interface IPaymentPayload {
  uuid: string
  item_id: string | null
  direction: string
  amount: number
  currency: string
  fx_rate: number
  fx_date: string
  amount_uzs: number
  method: string
  paid_at: string
  note: string
  receipt: { id: string, name: string } | null
  reverses: string | null
  reversed: boolean
  system: boolean
  reference: string | null
  refunded_uzs: number | null
  refundable_uzs: number | null
  fiscal: IFiscalPayload | null
  fiscal_kind: string | null
  fiscal_missing: boolean
  recorded_by: string
  created_at: string
}

export interface IOrderStanding {
  orderNo: number
  status: string
  supplierId: string | null
  legacyPaid: boolean
  totalUzs: number
  receivedUzs: number
  balanceUzs: number
  depositUzs: number
  depositMet: boolean
  missingRates: number
}

export interface ISystemPaymentDetail {
  reference: string
  refundedUzs: number
  refundableUzs: number
}

export type SystemDetailsProvider = (paymentIds: string[]) => Promise<Map<string, ISystemPaymentDetail>>

export interface ISystemPayment {
  amountUzs: number
  method: string
  note: string
}

export interface IFinancePayload {
  total_uzs: number
  missing_rates: number
  received_uzs: number
  balance_uzs: number
  overpaid_uzs: number
  paid_to_suppliers_uzs?: number
  revenue_uzs?: number
  deposit_percent: number
  deposit_uzs: number
  deposit_met: boolean
  payment_status: string
  rates_date: string | null
  rates_basis: RateBasis | null
  rates: RateTable
  legacy_paid: boolean
  balance_due: IBalanceDue | null
  can_reverse: boolean
  can_replace_fiscal: boolean
  fiscal_missing: number
  payments: IPaymentPayload[]
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

const today = (): string => new Date().toISOString().slice(0, 10)

const TASHKENT_OFFSET_MS = 5 * 60 * 60 * 1000

const tashkentDate = (): string => new Date(Date.now() + TASHKENT_OFFSET_MS).toISOString().slice(0, 10)

const priced = (items: IOrderItemPayload[]): IPricedItem[] => items.map(item => ({
  status: item.status,
  priceAmount: item.price_amount,
  priceCurrency: item.price_currency,
  fxRate: item.agreed_rate,
}))

const ledgerOf = (rows: PaymentEntity[]): ILedgerEntry[] => rows.map(row => ({
  direction: row.direction,
  amountUzs: Number(row.amountUzs),
  paidAt: row.paidAt,
  rates: row.rates,
}))

const SETTLED: string[] = [PaymentStatus.Paid, PaymentStatus.Overpaid]

const fiscalPayload = (receipt: FiscalReceiptEntity | undefined): IFiscalPayload | null => receipt
  ? {
      kind: receipt.kind,
      url: receipt.url,
      terminal_id: receipt.terminalId,
      receipt_number: receipt.receiptNumber,
      fiscal_sign: receipt.fiscalSign,
      issued_at: receipt.issuedAt ? receipt.issuedAt.toISOString() : null,
      source: receipt.source,
    }
  : null

const mainCurrency = (currency: string, items: IOrderItemPayload[]): string =>
  currency || items.find(item => item.price_currency && item.price_currency !== 'UZS')?.price_currency || 'UZS'

const ratesWith = (table: IOrderRates, currency: string, rate: number): RateTable | null => {
  const rates: RateTable = { ...table.rates }

  if (currency !== 'UZS') rates[currency] = rate

  return Object.keys(rates).length ? rates : null
}

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Injectable()
export class FinanceService {
  private systemDetails: SystemDetailsProvider = async () => new Map()

  constructor(
    @InjectRepository(PaymentEntity)
    private readonly payments: Repository<PaymentEntity>,
    @InjectRepository(FiscalReceiptEntity)
    private readonly receipts: Repository<FiscalReceiptEntity>,
    private readonly orders: OrdersService,
    private readonly documents: DocumentsService,
    private readonly leads: LeadsService,
    private readonly operatorRates: OperatorRatesService,
  ) {}

  registerSystemDetails(provider: SystemDetailsProvider): void {
    this.systemDetails = provider
  }

  async overview(orderId: string, viewer: IViewer): Promise<IFinancePayload> {
    await this.orders.assertVisible(orderId, viewer)

    return this.build(orderId, viewer)
  }

  async record(orderId: string, input: IPaymentInput, file: IUploadedFile | undefined, viewer: IViewer): Promise<IFinancePayload> {
    await this.orders.assertVisible(orderId, viewer)

    const direction = String(input.direction ?? '') as PaymentDirection
    const currency = String(input.currency ?? 'UZS').toUpperCase()
    const amount = Number(String(input.amount ?? '').replace(/\s/g, '').replace(',', '.'))
    const method = String(input.method ?? '')
    const paidAt = ISO_DATE.test(String(input.paid_at ?? '')) ? String(input.paid_at) : today()

    if (!PAYMENT_DIRECTIONS.includes(direction)) throw new BadRequestException('Unknown payment direction')
    if (!PAYMENT_CURRENCIES.includes(currency as typeof PAYMENT_CURRENCIES[number])) throw new BadRequestException('Unsupported currency')
    if (!Number.isFinite(amount) || amount <= 0) throw new BadRequestException('The amount must be positive')
    if (SYSTEM_METHODS.includes(method)) throw new BadRequestException('This kind of payment is recorded automatically')
    if (!MANUAL_METHODS.includes(method)) throw new BadRequestException('Unknown payment method')
    if (paidAt > today()) throw new BadRequestException('A payment cannot be dated in the future')
    if (CUSTOMER_DIRECTIONS.includes(direction) && !file) throw new BadRequestException('A receipt is required for client money')

    const fiscalUrl = String(input.fiscal_url ?? '').trim()
    const fiscal = fiscalUrl ? parseFiscalLink(fiscalUrl) : null

    if (fiscalUrl && !CUSTOMER_DIRECTIONS.includes(direction)) throw new BadRequestException('A fiscal receipt belongs to client money only')
    if (fiscalUrl && !fiscal) throw new BadRequestException('Paste the link from the QR code on the fiscal receipt')

    const fiscalKind = String(input.fiscal_kind ?? '').trim()

    if (fiscal && fiscalKind && !kindAllowed(direction, fiscalKind)) throw new BadRequestException('This receipt kind does not match the payment')
    if (!CUSTOMER_DIRECTIONS.includes(direction) && !seesMoney(viewer)) {
      throw new ForbiddenException('Only administration and finance record money paid to suppliers')
    }

    const { supplierId } = await this.orders.moneyContextOf(orderId)
    const table = paidAt === today() ? await this.operatorRates.today(supplierId) : await this.operatorRates.past(paidAt, supplierId)
    const rate = this.rateOf(currency, input.fx_rate, table)
    const rates = ratesWith(table, currency, rate)
    const itemId = await this.itemOf(orderId, input.item_id)
    const receipt = file ? await this.documents.attach(orderId, file, viewer.id) : null

    const payment = await this.payments.save(this.payments.create({
      orderId,
      itemId,
      direction,
      amount: String(amount),
      currency,
      fxRate: String(rate),
      fxDate: paidAt,
      amountUzs: String(toUzs(amount, rate)),
      rates,
      method,
      paidAt,
      receiptDocumentId: receipt?.id ?? null,
      reversesPaymentId: null,
      note: String(input.note ?? '').trim().slice(0, 500),
      recordedBy: viewer.id,
    }))

    if (fiscal || direction === PaymentDirection.CustomerIn) {
      const { balanceUzs } = await this.standing(orderId)

      if (fiscal) {
        const kind = fiscalKind || ((await this.fiscalKindsOf(orderId)).get(payment.id) ?? FiscalKind.Advance)

        await this.receipts.save(this.receiptOf(payment, kind, fiscal, FiscalSource.Manual, viewer.id))
      }

      if (direction === PaymentDirection.CustomerIn) {
        this.emitPayment(payment, balanceUzs, fiscal?.url ?? null)
        await this.orders.advance(orderId, viewer.id)
      }
    }

    return this.build(orderId, viewer)
  }

  async attachFiscal(paymentId: string, input: IFiscalInput, viewer: IViewer): Promise<IFinancePayload> {
    const payment = await this.payments.findOne({ where: { id: paymentId } })

    if (!payment) throw new NotFoundException('Payment not found')

    await this.orders.assertVisible(payment.orderId, viewer)

    const reversed = await this.payments.exists({ where: { reversesPaymentId: payment.id } })

    if (!takesFiscal(payment, new Set(reversed ? [payment.id] : []))) throw new BadRequestException('A fiscal receipt belongs to client money only')

    const link = parseFiscalLink(input?.url)
    const kind = String(input?.kind ?? '')

    if (!link) throw new BadRequestException('Paste the link from the QR code on the fiscal receipt')
    if (!kindAllowed(payment.direction, kind)) throw new BadRequestException('This receipt kind does not match the payment')

    const existing = await this.receipts.findOne({ where: { paymentId } })

    if (existing && !seesMoney(viewer)) throw new ForbiddenException('Only administration and finance can replace a fiscal receipt')

    await this.receipts.save({ ...this.receiptOf(payment, kind, link, FiscalSource.Manual, viewer.id), ...(existing ? { id: existing.id, createdAt: existing.createdAt } : {}) })

    if (!existing && payment.direction === PaymentDirection.CustomerIn) {
      this.orders.emit({ type: 'receipt', orderId: payment.orderId, paymentId: payment.id, amountUzs: Number(payment.amountUzs), kind, url: link.url })
    }

    return this.build(payment.orderId, viewer)
  }

  async reverse(paymentId: string, note: unknown, viewer: IViewer): Promise<IFinancePayload> {
    if (!seesMoney(viewer)) throw new ForbiddenException('Only administration and finance can reverse a payment')

    const original = await this.payments.findOne({ where: { id: paymentId } })

    if (!original) throw new NotFoundException('Payment not found')

    await this.orders.assertVisible(original.orderId, viewer)

    if (original.reversesPaymentId) throw new BadRequestException('A reversal cannot be reversed')
    if (SYSTEM_METHODS.includes(original.method)) throw new ConflictException('This payment is refunded through the payment system, not by hand')
    if (await this.payments.exists({ where: { reversesPaymentId: original.id } })) {
      throw new ConflictException('This payment is already reversed')
    }

    await this.payments.save(this.payments.create({
      orderId: original.orderId,
      itemId: original.itemId,
      direction: original.direction,
      amount: String(-Number(original.amount)),
      currency: original.currency,
      fxRate: original.fxRate,
      fxDate: original.fxDate,
      amountUzs: String(-Number(original.amountUzs)),
      rates: original.rates,
      method: original.method,
      paidAt: today(),
      receiptDocumentId: null,
      reversesPaymentId: original.id,
      note: typeof note === 'string' ? note.trim().slice(0, 500) : '',
      recordedBy: viewer.id,
    }))

    return this.build(original.orderId, viewer)
  }

  async standing(orderId: string): Promise<IOrderStanding> {
    const [items, rows, context, order] = await Promise.all([
      this.orders.itemsOf(orderId),
      this.payments.find({ where: { orderId } }),
      this.orders.moneyContextOf(orderId),
      this.orders.headOf(orderId),
    ])
    const table = await this.operatorRates.today(context.supplierId)
    const summary = summarize(priced(items), ledgerOf(rows), context.depositPercent, context.legacyPaid, table.rates)

    return {
      orderNo: order.orderNo,
      status: order.status,
      supplierId: context.supplierId,
      legacyPaid: context.legacyPaid,
      totalUzs: summary.totalUzs,
      receivedUzs: summary.receivedUzs,
      balanceUzs: context.legacyPaid ? 0 : Math.max(0, summary.balanceUzs),
      depositUzs: summary.depositUzs,
      depositMet: summary.depositMet,
      missingRates: summary.missingRates,
    }
  }

  async recordSystem(orderId: string, entry: ISystemPayment, manager?: EntityManager): Promise<string> {
    return this.saveSystem(orderId, PaymentDirection.CustomerIn, entry, null, manager)
  }

  async refundSystem(orderId: string, entry: ISystemPayment, manager?: EntityManager): Promise<string> {
    return this.saveSystem(orderId, PaymentDirection.CustomerRefund, entry, null, manager)
  }

  async reverseSystem(paymentId: string, note: string, manager?: EntityManager): Promise<string | null> {
    const repository = manager ? manager.getRepository(PaymentEntity) : this.payments
    const original = await repository.findOne({ where: { id: paymentId } })

    if (!original || await repository.exists({ where: { reversesPaymentId: original.id } })) return null

    const saved = await repository.save(repository.create({
      orderId: original.orderId,
      itemId: original.itemId,
      direction: original.direction,
      amount: String(-Number(original.amount)),
      currency: original.currency,
      fxRate: original.fxRate,
      fxDate: original.fxDate,
      amountUzs: String(-Number(original.amountUzs)),
      rates: original.rates,
      method: original.method,
      paidAt: tashkentDate(),
      receiptDocumentId: null,
      reversesPaymentId: original.id,
      note: note.slice(0, 500),
      recordedBy: null,
    }))

    return saved.id
  }

  async setBalanceDue(orderId: string, date: unknown, viewer: IViewer): Promise<IFinancePayload> {
    await this.orders.setBalanceDue(orderId, date, viewer)

    return this.build(orderId, viewer)
  }

  async setDeposit(orderId: string, percent: unknown, viewer: IViewer): Promise<IFinancePayload> {
    await this.orders.setDepositPercent(orderId, percent, viewer)

    return this.build(orderId, viewer)
  }

  async moneyOf(orders: IOrderMoneyInput[]): Promise<Map<string, IOrderMoney>> {
    const money = new Map<string, IOrderMoney>()

    if (!orders.length) return money

    const suppliers = [...new Set(orders.map(order => order.supplierId))]
    const [rows, tables] = await Promise.all([
      this.payments.find({ where: { orderId: In(orders.map(order => order.id)) }, order: { createdAt: 'ASC' } }),
      Promise.all(suppliers.map(async supplierId => [supplierId, await this.operatorRates.today(supplierId)] as const)),
    ])
    const tableOf = new Map<string | null, IOrderRates>(tables)

    for (const order of orders) {
      const today = tableOf.get(order.supplierId)!
      const entries = ledgerOf(rows.filter(row => row.orderId === order.id))
      const summary = summarize(priced(order.items), entries, order.depositPercent, order.legacyPaid, today.rates)

      money.set(order.id, {
        paymentStatus: summary.paymentStatus,
        balanceUzs: summary.balanceUzs,
        receivedUzs: summary.receivedUzs,
        totalUzs: summary.totalUzs,
        depositUzs: summary.depositUzs,
        depositMet: summary.depositMet,
        settled: order.legacyPaid || SETTLED.includes(summary.paymentStatus),
        rates: today.rates,
        ratesDate: today.date,
        ratesBasis: basisOf(today, mainCurrency(order.currency, order.items)),
        currency: mainCurrency(order.currency, order.items),
      })
    }

    return money
  }

  async firstClientPayments(orderIds: string[]): Promise<Map<string, Date>> {
    const first = new Map<string, Date>()

    if (!orderIds.length) return first

    const rows = await this.payments.find({
      where: { orderId: In(orderIds), direction: PaymentDirection.CustomerIn },
      order: { createdAt: 'ASC' },
    })
    const reversed = new Set(rows.map(row => row.reversesPaymentId).filter(Boolean))

    for (const row of rows) {
      if (row.reversesPaymentId || reversed.has(row.id)) continue
      if (!first.has(row.orderId)) first.set(row.orderId, row.createdAt)
    }

    return first
  }

  async receiptsOf(orderId: string): Promise<Set<string>> {
    const rows = await this.payments.find({ where: { orderId }, select: { id: true, receiptDocumentId: true } })

    return new Set(rows.map(row => row.receiptDocumentId).filter((id): id is string => Boolean(id)))
  }

  async assertNotReceipt(documentId: string): Promise<void> {
    if (await this.payments.exists({ where: { receiptDocumentId: documentId } })) {
      throw new ConflictException('A payment receipt cannot be deleted')
    }
  }

  private async build(orderId: string, viewer: IViewer): Promise<IFinancePayload> {
    const [items, rows, context, documents, fiscalRows] = await Promise.all([
      this.orders.itemsOf(orderId),
      this.payments.find({ where: { orderId }, order: { createdAt: 'ASC' } }),
      this.orders.moneyContextOf(orderId),
      this.documents.list(orderId),
      this.receipts.find({ where: { orderId } }),
    ])
    const today = await this.operatorRates.today(context.supplierId)

    const summary = summarize(priced(items), ledgerOf(rows), context.depositPercent, context.legacyPaid, today.rates)
    const elevated = seesMoney(viewer)
    const reversed = new Set(rows.map(row => row.reversesPaymentId).filter(Boolean))
    const receipts = new Map(documents.map(document => [document.id, { id: document.id, name: document.name }]))
    const names = await this.leads.namesOf(rows.map(row => row.recordedBy))
    const details = await this.systemDetails(rows.filter(row => SYSTEM_METHODS.includes(row.method)).map(row => row.id))
    const fiscal = new Map(fiscalRows.map(receipt => [receipt.paymentId, receipt]))
    const kinds = this.kindsFor(items, rows, context.depositPercent, today.rates, context.legacyPaid || SETTLED.includes(summary.paymentStatus))
    const since = fiscalSince()
    const missing = (row: PaymentEntity): boolean => kinds.has(row.id) && fiscalMissing(row, fiscal.has(row.id), context.legacyPaid, since)

    return {
      total_uzs: summary.totalUzs,
      missing_rates: summary.missingRates,
      received_uzs: summary.receivedUzs,
      balance_uzs: summary.balanceUzs,
      overpaid_uzs: summary.overpaidUzs,
      ...(elevated ? { paid_to_suppliers_uzs: summary.paidToSuppliersUzs, revenue_uzs: summary.revenueUzs } : {}),
      deposit_percent: summary.depositPercent,
      deposit_uzs: summary.depositUzs,
      deposit_met: summary.depositMet,
      payment_status: summary.paymentStatus,
      rates_date: today.date,
      rates_basis: basisOf(today, mainCurrency(context.currency, items)),
      rates: today.rates,
      legacy_paid: context.legacyPaid,
      balance_due: balanceDueOf(context.balanceDueDate, context.checkIn, tashkentDate()),
      can_reverse: elevated,
      can_replace_fiscal: elevated,
      fiscal_missing: rows.filter(missing).length,
      payments: rows
        .filter(row => elevated || CUSTOMER_DIRECTIONS.includes(row.direction as PaymentDirection))
        .map(row => ({
          uuid: row.id,
          item_id: row.itemId,
          direction: row.direction,
          amount: Number(row.amount),
          currency: row.currency,
          fx_rate: Number(row.fxRate),
          fx_date: row.fxDate,
          amount_uzs: Number(row.amountUzs),
          method: row.method,
          paid_at: row.paidAt,
          note: row.note,
          receipt: row.receiptDocumentId ? receipts.get(row.receiptDocumentId) ?? null : null,
          reverses: row.reversesPaymentId,
          reversed: reversed.has(row.id),
          system: SYSTEM_METHODS.includes(row.method),
          reference: details.get(row.id)?.reference ?? null,
          refunded_uzs: details.get(row.id)?.refundedUzs ?? null,
          refundable_uzs: details.get(row.id)?.refundableUzs ?? null,
          fiscal: fiscalPayload(fiscal.get(row.id)),
          fiscal_kind: kinds.get(row.id) ?? null,
          fiscal_missing: missing(row),
          recorded_by: row.recordedBy ? names.get(row.recordedBy) ?? '' : '',
          created_at: row.createdAt.toISOString(),
        })),
    }
  }

  private async saveSystem(orderId: string, direction: PaymentDirection, entry: ISystemPayment, reverses: string | null, manager?: EntityManager): Promise<string> {
    const repository = manager ? manager.getRepository(PaymentEntity) : this.payments
    const { supplierId } = await this.orders.moneyContextOf(orderId)
    const table = await this.operatorRates.today(supplierId)
    const paidAt = tashkentDate()

    const saved = await repository.save(repository.create({
      orderId,
      itemId: null,
      direction,
      amount: String(entry.amountUzs),
      currency: 'UZS',
      fxRate: '1',
      fxDate: paidAt,
      amountUzs: String(entry.amountUzs),
      rates: ratesWith(table, 'UZS', 1),
      method: entry.method,
      paidAt,
      receiptDocumentId: null,
      reversesPaymentId: reverses,
      note: entry.note.slice(0, 500),
      recordedBy: null,
    }))

    return saved.id
  }

  async afterSystemPayment(orderId: string, paymentId: string | null = null): Promise<void> {
    const payment = paymentId ? await this.payments.findOne({ where: { id: paymentId } }) : null

    if (payment?.direction === PaymentDirection.CustomerIn) {
      const { balanceUzs } = await this.standing(orderId)

      this.emitPayment(payment, balanceUzs, null)
    }

    await this.orders.advance(orderId, null)
  }

  private kindsFor(items: IOrderItemPayload[], rows: PaymentEntity[], depositPercent: number | null, rates: RateTable, settledNow: boolean): Map<string, FiscalKind> {
    const settledBy = (prefix: PaymentEntity[]): boolean =>
      SETTLED.includes(summarize(priced(items), ledgerOf(prefix), depositPercent, false, rates).paymentStatus)

    return expectedKinds(rows, settledBy, settledNow)
  }

  private async fiscalKindsOf(orderId: string): Promise<Map<string, FiscalKind>> {
    const [items, rows, context] = await Promise.all([
      this.orders.itemsOf(orderId),
      this.payments.find({ where: { orderId } }),
      this.orders.moneyContextOf(orderId),
    ])
    const today = await this.operatorRates.today(context.supplierId)
    const summary = summarize(priced(items), ledgerOf(rows), context.depositPercent, context.legacyPaid, today.rates)

    return this.kindsFor(items, rows, context.depositPercent, today.rates, context.legacyPaid || SETTLED.includes(summary.paymentStatus))
  }

  private emitPayment(payment: PaymentEntity, balanceUzs: number, receiptUrl: string | null): void {
    this.orders.emit({
      type: 'payment',
      orderId: payment.orderId,
      paymentId: payment.id,
      amountUzs: Number(payment.amountUzs),
      method: payment.method,
      paidAt: payment.paidAt,
      at: new Date(payment.createdAt ?? Date.now()).toISOString(),
      balanceUzs,
      receiptUrl,
    })
  }

  private receiptOf(payment: PaymentEntity, kind: string, link: IFiscalLink, source: FiscalSource, recordedBy: string | null): FiscalReceiptEntity {
    return this.receipts.create({
      paymentId: payment.id,
      orderId: payment.orderId,
      kind,
      url: link.url,
      terminalId: link.terminalId,
      receiptNumber: link.receiptNumber,
      fiscalSign: link.fiscalSign,
      issuedAt: link.issuedAt,
      source,
      recordedBy,
      updatedAt: new Date(),
    })
  }

  private rateOf(currency: string, given: unknown, table: IOrderRates): number {
    if (currency === 'UZS') return 1

    const typed = Number(String(given ?? '').replace(/\s/g, '').replace(',', '.'))

    if (given !== undefined && given !== '' && Number.isFinite(typed) && typed > 0) return typed

    const rate = rateFor(currency, table.rates)

    if (!rate) throw new BadRequestException('No exchange rate available — enter the rate used')

    return rate
  }

  private async itemOf(orderId: string, itemId: unknown): Promise<string | null> {
    if (typeof itemId !== 'string' || !itemId) return null

    const items = await this.orders.itemsOf(orderId)

    if (!items.some(item => item.uuid === itemId)) throw new BadRequestException('That service is not part of this order')

    return itemId
  }
}
