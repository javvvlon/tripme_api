import { BadRequestException } from '@nestjs/common'
import { UserRole } from '~/modules/auth/contracts/auth'
import { OrderStatus } from '~/modules/orders/order.entity'
import { DEFAULT_BALANCE_DUE_DAYS, balanceDueOf } from '~/modules/finance/finance.rules'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export type PushPlatform = 'ios' | 'web'

export type PushLocale = 'ru' | 'uz' | 'en'

export type PushScreen = 'trip' | 'chat'

export type PushKind = 'trip_confirmed' | 'documents_ready' | 'new_message' | 'balance_reminder' | 'client_message'

export type ReminderDays = 7 | 3 | 1

export const PUSH_LOCALES: PushLocale[] = ['ru', 'uz', 'en']

export const PUSH_KINDS: PushKind[] = ['trip_confirmed', 'documents_ready', 'new_message', 'balance_reminder', 'client_message']

export const WEB_PUSH_KINDS: PushKind[] = ['new_message', 'client_message']

export const REMINDER_DAYS: ReminderDays[] = [7, 3, 1]

export const REMINDER_STATUSES: string[] = [OrderStatus.Requested, OrderStatus.Confirmed, OrderStatus.Issued]

export const REMINDER_HOURS = { from: 10, to: 21 }

export const FORGET_REASONS = ['BadDeviceToken', 'Unregistered']

export const CHAT_COLLAPSE_ID = 'tm-chat'

const TOKEN = /^[0-9a-f]{64,200}$/

const TASHKENT_OFFSET_MS = 5 * 60 * 60 * 1000

export interface IDeviceInput {
  token: string
  platform: 'ios'
  locale: PushLocale
}

export const pushLocale = (raw: unknown): PushLocale => {
  const value = typeof raw === 'string' ? raw.trim().toLowerCase().slice(0, 2) : ''

  return PUSH_LOCALES.includes(value as PushLocale) ? value as PushLocale : 'ru'
}

export function deviceToken(raw: unknown): string | null {
  const token = typeof raw === 'string' ? raw.trim().toLowerCase() : ''

  return TOKEN.test(token) ? token : null
}

export function deviceOf(raw: unknown): IDeviceInput {
  const body = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
  const token = deviceToken(body.token)

  if (!token) throw new BadRequestException('A valid device token is required')

  const platform = body.platform === undefined || body.platform === null || body.platform === '' ? 'ios' : body.platform

  if (platform !== 'ios') throw new BadRequestException('Only iOS devices are supported')

  return { token, platform, locale: pushLocale(body.locale) }
}

export const tokenSuffix = (token: string): string => token.slice(-8)

export interface IPushAlert {
  title: string
  body: string
}

export interface IPushPayload {
  aps: { alert: IPushAlert, sound: 'default' }
  tm: { screen: PushScreen, order_id?: string }
}

export function pushPayload(alert: IPushAlert, screen: PushScreen, orderId: string | null): IPushPayload {
  return {
    aps: { alert: { title: alert.title, body: alert.body }, sound: 'default' },
    tm: orderId ? { screen, order_id: orderId } : { screen },
  }
}

export interface IPushResult {
  status: 'sent' | 'rejected' | 'error' | 'off'
  code: number | null
  reason: string | null
}

const reasonOf = (body: string): string | null => {
  try {
    const parsed: unknown = JSON.parse(body)
    const reason = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>).reason : null

    return typeof reason === 'string' && reason ? reason.slice(0, 80) : null
  }
  catch {
    return body.replace(/\s+/g, ' ').trim().slice(0, 80) || null
  }
}

export function apnsResult(code: number, body: string): IPushResult {
  if (code === 200) return { status: 'sent', code, reason: null }

  return { status: 'rejected', code, reason: reasonOf(body) }
}

export const forgetsToken = (result: IPushResult): boolean =>
  result.code === 410 || (result.reason !== null && FORGET_REASONS.includes(result.reason))

const TRIP_PUSHES: Record<string, PushKind> = {
  [OrderStatus.Confirmed]: 'trip_confirmed',
  [OrderStatus.Issued]: 'documents_ready',
}

export const tripPushOf = (status: string): PushKind | null => TRIP_PUSHES[status] ?? null

export interface IPushClient {
  role: string
  deletedAt: Date | null
  archivedAt: Date | null
}

export const pushReachable = (user: IPushClient | null | undefined): boolean =>
  Boolean(user && user.role === UserRole.Client && !user.deletedAt && !user.archivedAt)

export const staffReachable = (user: IPushClient | null | undefined): boolean =>
  Boolean(user && user.role !== UserRole.Client && !user.deletedAt && !user.archivedAt)

const addDays = (day: string, days: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)

export const daysUntil = (today: string, day: string): number =>
  Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000)

export function reminderDays(due: string, today: string): ReminderDays | null {
  const days = daysUntil(today, due)

  return REMINDER_DAYS.find(value => value === days) ?? null
}

export const tashkentHour = (now: Date): number => new Date(now.getTime() + TASHKENT_OFFSET_MS).getUTCHours()

export const remindersOpen = (now: Date): boolean => {
  const hour = tashkentHour(now)

  return hour >= REMINDER_HOURS.from && hour < REMINDER_HOURS.to
}

export function reminderWindow(today: string): { dueDates: string[], checkIns: string[] } {
  return {
    dueDates: REMINDER_DAYS.map(days => addDays(today, days)),
    checkIns: REMINDER_DAYS.map(days => addDays(today, days + DEFAULT_BALANCE_DUE_DAYS)),
  }
}

export const reminderKey = (orderId: string, due: string, days: ReminderDays): string => `balance:${orderId}:${due}:${days}`

export interface IReminderOrder {
  id: string
  status: string
  balanceDueDate: string | null
  checkIn: string | null
  legacyPaid: boolean
  archivedAt: Date | null
}

export interface IReminder {
  orderId: string
  due: string
  days: ReminderDays
  key: string
}

export function remindersDue(orders: IReminderOrder[], today: string, claimed: ReadonlySet<string> = new Set()): IReminder[] {
  return orders.flatMap((order) => {
    if (order.archivedAt || order.legacyPaid || !REMINDER_STATUSES.includes(order.status)) return []

    const due = balanceDueOf(order.balanceDueDate, order.checkIn, today)

    if (!due || due.overdue) return []

    const days = reminderDays(due.date, today)

    if (!days) return []

    const key = reminderKey(order.id, due.date, days)

    return claimed.has(key) ? [] : [{ orderId: order.id, due: due.date, days, key }]
  })
}
