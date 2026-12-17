import { createHash } from 'node:crypto'
import { UzumReceiptType } from './uzum.config'
import type { IUzumConfig } from './uzum.config'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export enum UzumPayKind {
  Deposit = 'deposit',
  Balance = 'balance',
}

export const UZUM_PAY_KINDS = Object.values(UzumPayKind)

export enum UzumRemoteStatus {
  Registered = 'REGISTERED',
  Authorized = 'AUTHORIZED',
  Completed = 'COMPLETED',
  Refunded = 'REFUNDED',
  Reversed = 'REVERSED',
  Declined = 'DECLINED',
}

export enum UzumPaymentState {
  New = 'new',
  Registered = 'registered',
  Authorized = 'authorized',
  Paid = 'paid',
  Refunded = 'refunded',
  Reversed = 'reversed',
  Declined = 'declined',
  Failed = 'failed',
}

export const UZUM_CURRENCY = 860

export const UZUM_METHOD = 'uzum'

const CLOSED_ORDERS = ['cancelled', 'completed']

const NUMBER_LIMIT = 36

const LOCALES: Record<string, string> = { ru: 'ru-RU', uz: 'uz-UZ', en: 'en-EN' }

export interface IPayableOrder {
  orderNo: number
  status: string
  legacyPaid: boolean
  balanceUzs: number
  receivedUzs: number
  depositUzs: number
  depositMet: boolean
  missingRates: number
}

export interface IUzumOffer {
  deposit_due_uzs: number
  balance_uzs: number
}

export type UzumUnavailable = 'off' | 'closed' | 'settled' | 'rates' | 'receipts' | 'tin'

export interface IUzumRemote {
  status: string
  amount: number
  completedAmount: number
  refundedAmount: number
  reversedAmount: number
}

export interface IUzumSyncState {
  amountUzs: number
  paymentId: string | null
  refundedUzs: number
  reversalId: string | null
}

export interface IUzumSyncPlan {
  state: UzumPaymentState
  recordUzs: number
  refundUzs: number
  reverse: boolean
}

export interface IUzumCallback {
  orderId: string
  orderNumber: string
  operationType: string
  operationState: string
}

export interface IUzumCartItem {
  title: string
  productId: string
  quantity: number
  unitPrice: number
  total: number
  receiptParams: Record<string, string | number>
}

export interface IUzumCart {
  cartId: string
  receiptType: UzumReceiptType
  items: IUzumCartItem[]
  total: number
}

export const toTiyin = (uzs: number): number => Math.round(uzs * 100)

export const fromTiyin = (tiyin: number): number => Math.round(tiyin) / 100

export const localeOf = (locale: string): string => LOCALES[locale] ?? LOCALES.ru

export const orderRef = (orderNo: number): string => `ORD-${orderNo}`

export function paymentNumber(orderNo: number, sequence: number): string {
  return `${orderRef(orderNo)}-${sequence}`.slice(0, NUMBER_LIMIT)
}

export function depositDue(order: IPayableOrder): number {
  if (order.depositMet) return 0

  return Math.min(order.balanceUzs, Math.max(0, Math.ceil(order.depositUzs - order.receivedUzs)))
}

export function unavailableReason(order: IPayableOrder, config: IUzumConfig, tin: string, receiptsOk: boolean): UzumUnavailable | null {
  if (!config.enabled) return 'off'
  if (CLOSED_ORDERS.includes(order.status)) return 'closed'
  if (order.legacyPaid || order.balanceUzs <= 0) return 'settled'
  if (order.missingRates > 0) return 'rates'
  if (config.receipts && !receiptsOk) return 'receipts'
  if (config.receipts && !tin) return 'tin'

  return null
}

export function offerOf(order: IPayableOrder): IUzumOffer {
  return {
    deposit_due_uzs: depositDue(order),
    balance_uzs: Math.ceil(order.balanceUzs),
  }
}

export function amountFor(kind: UzumPayKind, order: IPayableOrder): number {
  return kind === UzumPayKind.Deposit ? depositDue(order) : Math.ceil(order.balanceUzs)
}

export function cartOf(config: IUzumConfig, tin: string, orderNo: number, number: string, kind: UzumPayKind, amountTiyin: number): IUzumCart {
  const receiptParams: Record<string, string | number> = {
    spic: config.spic,
    packageCode: config.packageCode,
    vatPercent: config.vatPercent ?? 0,
  }

  if (tin.length === 14) receiptParams.PINFL = tin
  else receiptParams.TIN = tin

  return {
    cartId: number,
    receiptType: kind === UzumPayKind.Deposit ? config.depositReceipt : UzumReceiptType.Purchase,
    items: [{
      title: `Туристические услуги, заказ ${orderRef(orderNo)}`,
      productId: orderRef(orderNo),
      quantity: 1,
      unitPrice: amountTiyin,
      total: amountTiyin,
      receiptParams,
    }],
    total: amountTiyin,
  }
}

export function callbackOf(body: unknown): IUzumCallback | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null

  const fields = body as Record<string, unknown>
  const text = (key: string): string => (typeof fields[key] === 'string' ? (fields[key] as string).trim() : '')
  const callback = {
    orderId: text('orderId'),
    orderNumber: text('orderNumber'),
    operationType: text('operationType'),
    operationState: text('operationState'),
  }

  return callback.orderId || callback.orderNumber ? callback : null
}

const stateOf = (status: string): UzumPaymentState => {
  switch (status) {
    case UzumRemoteStatus.Registered: return UzumPaymentState.Registered
    case UzumRemoteStatus.Authorized: return UzumPaymentState.Authorized
    case UzumRemoteStatus.Completed: return UzumPaymentState.Paid
    case UzumRemoteStatus.Refunded: return UzumPaymentState.Refunded
    case UzumRemoteStatus.Reversed: return UzumPaymentState.Reversed
    case UzumRemoteStatus.Declined: return UzumPaymentState.Declined
    default: return UzumPaymentState.Registered
  }
}

export function planSync(local: IUzumSyncState, remote: IUzumRemote): IUzumSyncPlan {
  const state = stateOf(remote.status)
  const captured = fromTiyin(remote.completedAmount)
  const refunded = fromTiyin(remote.refundedAmount)
  const wasCaptured = [UzumRemoteStatus.Completed, UzumRemoteStatus.Refunded].includes(remote.status as UzumRemoteStatus)

  const recordUzs = !local.paymentId && wasCaptured && captured > 0 ? captured : 0
  const hasPayment = Boolean(local.paymentId) || recordUzs > 0
  const refundUzs = hasPayment && refunded > local.refundedUzs ? refunded - local.refundedUzs : 0
  const reverse = Boolean(local.paymentId) && !local.reversalId && remote.status === UzumRemoteStatus.Reversed

  return { state, recordUzs, refundUzs, reverse }
}

export const isPaid = (state: string): boolean => state === UzumPaymentState.Paid || state === UzumPaymentState.Refunded

export const REUSE_MARGIN_SECS = 60

export interface IOpenPayment {
  kind: string
  amountUzs: string
  state: string
  redirectUrl: string
  uzumOrderId: string | null
  createdAt: Date
}

export function reusablePayment<T extends IOpenPayment>(rows: T[], kind: UzumPayKind, amountUzs: number, now: Date, sessionSecs: number): T | null {
  const freshSince = now.getTime() - Math.max(0, sessionSecs - REUSE_MARGIN_SECS) * 1000

  return rows
    .filter(row => row.kind === kind
      && Number(row.amountUzs) === amountUzs
      && row.state === UzumPaymentState.Registered
      && Boolean(row.redirectUrl)
      && Boolean(row.uzumOrderId)
      && row.createdAt.getTime() > freshSince)
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0] ?? null
}

export function nextSequence(numbers: string[], orderNo: number): number {
  const prefix = `${orderRef(orderNo)}-`
  const used = numbers
    .filter(number => number.startsWith(prefix))
    .map(number => Number(number.slice(prefix.length)))
    .filter(Number.isInteger)

  return Math.max(0, ...used) + 1
}

export function operationId(seed: string): string {
  const hex = createHash('sha256').update(`tripme:uzum:${seed}`).digest('hex')
  const variant = ((Number.parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16)

  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

export const registerOperation = (number: string): string => operationId(`register:${number}`)

export const refundOperation = (number: string, refundedUzs: number, amountUzs: number): string =>
  operationId(`refund:${number}:${refundedUzs}:${amountUzs}`)
