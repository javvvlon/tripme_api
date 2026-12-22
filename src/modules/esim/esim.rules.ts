import { createHash, randomBytes } from 'node:crypto'
import { esimError } from './esim.errors'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export enum PurchaseStatus {
  AwaitingPayment = 'awaiting_payment',
  Paid = 'paid',
  Issued = 'issued',
  IssueFailed = 'issue_failed',
  Cancelled = 'cancelled',
}

export const PURCHASE_STATUSES = Object.values(PurchaseStatus)

export enum PurchaseEvent {
  Created = 'created',
  Paid = 'paid',
  Issued = 'issued',
  IssueFailed = 'issue_failed',
  Retried = 'retried',
  Resent = 'resent',
  Cancelled = 'cancelled',
  Refunded = 'refunded',
}

export enum IssueProblem {
  Timeout = 'timeout',
  Interrupted = 'interrupted',
  ProviderOff = 'provider_off',
  PaidAfterCancel = 'paid_after_cancel',
}

export const ESIM_PAYMENT_METHOD = 'card'

export const DEFAULT_MARGIN_PERCENT = 0

export const PAYMENT_WINDOW_MS = 12 * 60 * 60 * 1000

export const ISSUE_LIMIT_MS = 2 * 60 * 1000

export const ESIM_LOCALES = ['ru', 'uz', 'en']

export const marginPercent = (): number => {
  const raw = process.env.ESIM_MARGIN_PERCENT?.trim()
  const value = Number(raw)

  return raw && Number.isFinite(value) && value >= 0 ? value : DEFAULT_MARGIN_PERCENT
}

export interface IPricedPlan {
  wholesaleUsd: number
  retailUzs?: number
}

const toThousand = (value: number): number => Math.ceil(Math.round(value * 100) / 100 / 1000) * 1000

export function priceUzs(plan: IPricedPlan, usdRate: number | null, margin: number): number {
  const factor = 1 + margin / 100

  if (plan.retailUzs && plan.retailUzs > 0) return margin > 0 ? toThousand(plan.retailUzs * factor) : Math.round(plan.retailUzs)
  if (!(plan.wholesaleUsd > 0) || !usdRate || !(usdRate > 0)) throw new Error('A price needs a sum price, or a dollar price and a rate')

  return toThousand(plan.wholesaleUsd * factor * usdRate)
}

export function incomeUzs(row: { priceUzs: number, wholesaleUsd: number, fxRate: number, marginPercent: number, commissionPercent: number }): number {
  if (row.commissionPercent > 0) {
    const retail = row.priceUzs / (1 + row.marginPercent / 100)

    return Math.round(row.priceUzs - retail + retail * row.commissionPercent / 100)
  }

  return row.fxRate > 0 ? row.priceUzs - Math.round(row.wholesaleUsd * row.fxRate) : 0
}

export interface ICheckoutInput {
  plan_id?: string
  email?: string
  phone?: string
  locale?: string
  accept_offer?: boolean
  accept_final?: boolean
}

export interface ICheckout {
  planId: string
  email: string
  phone: string
  locale: string
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

export function checkoutOf(input: ICheckoutInput): ICheckout {
  const planId = typeof input.plan_id === 'string' ? input.plan_id.trim() : ''
  const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : ''
  const phone = typeof input.phone === 'string' ? input.phone.replace(/[^\d+]/g, '') : ''

  if (!planId) throw esimError('esim_plan_required')
  if (!EMAIL.test(email) || email.length > 160) throw esimError('esim_email')
  if (!/^\+\d{9,15}$/.test(phone)) throw esimError('esim_phone')
  if (input.accept_final !== true) throw esimError('esim_consent_final')
  if (input.accept_offer !== true) throw esimError('esim_consent_offer')

  return {
    planId,
    email,
    phone,
    locale: ESIM_LOCALES.includes(String(input.locale)) ? String(input.locale) : 'ru',
  }
}

export function idempotencyKeyOf(value: unknown): string {
  const key = typeof value === 'string' ? value.trim() : ''

  if (!/^[\w-]{16,80}$/.test(key)) throw esimError('esim_key_required')

  return key
}

export const requestHashOf = (checkout: ICheckout): string =>
  createHash('sha256').update(JSON.stringify([checkout.planId, checkout.email, checkout.phone])).digest('hex')

export const newToken = (): string => randomBytes(18).toString('base64url')

export const maskEmail = (email: string): string => {
  const [name = '', domain = ''] = email.split('@')

  return `${name.slice(0, 2)}${'•'.repeat(Math.max(1, name.length - 2))}@${domain}`
}

export function expired(status: string, createdAt: Date, now = Date.now()): boolean {
  return status === PurchaseStatus.AwaitingPayment && now - createdAt.getTime() > PAYMENT_WINDOW_MS
}

export function issueOverdue(status: string, startedAt: Date | null, now = Date.now()): boolean {
  return status === PurchaseStatus.Paid && startedAt !== null && now - startedAt.getTime() >= ISSUE_LIMIT_MS
}

export const esimNotIssuedSql = (alias: string): string =>
  `(${alias}.status = '${PurchaseStatus.IssueFailed}' or (${alias}.status = '${PurchaseStatus.Paid}' and ${alias}.issue_started_at < now() - interval '${ISSUE_LIMIT_MS / 1000} seconds'))`
