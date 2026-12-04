import { createHash, timingSafeEqual } from 'node:crypto'
import { phoneKey } from '~/shared/helpers/phone'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export const CODE_SMS_KINDS = ['login_code', 'delete_code', 'phone_code', 'reset_code', 'sign_code']

export const smsNotificationsOn = (env: NodeJS.ProcessEnv = process.env): boolean => env.SMS_NOTIFICATIONS?.trim() === '1'

export const smsKindAllowed = (kind: string, notifications: boolean): boolean => CODE_SMS_KINDS.includes(kind) || (notifications && Boolean(kind))

const GSM_BASIC = '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà'
const GSM_EXTENDED = '^{}\\[~]|€'
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '::1', '[::1]']

const STATUSES: Record<string, string> = {
  DELIVRD: 'delivered',
  UNDELIV: 'undelivered',
  EXPIRED: 'expired',
  REJECTD: 'rejected',
  DELETED: 'deleted',
  TRANSMTD: 'transmitted',
  WAITING: 'waiting',
}

export function smsDigits(to: string): string | null {
  const key = phoneKey(to)

  return /^\d{10,15}$/.test(key) ? key : null
}

export const maskPhone = (digits: string): string =>
  digits.length > 7 ? `${digits.slice(0, 5)}${'*'.repeat(digits.length - 7)}${digits.slice(-2)}` : '***'

export const maskDigits = (text: string): string => text.replace(/\d{4,}/g, '…')

export function smsParts(text: string): number {
  const chars = [...text]

  if (chars.every(char => GSM_BASIC.includes(char) || GSM_EXTENDED.includes(char))) {
    const septets = chars.reduce((sum, char) => sum + (GSM_EXTENDED.includes(char) ? 2 : 1), 0)

    return septets <= 160 ? 1 : Math.ceil(septets / 153)
  }

  return text.length <= 70 ? 1 : Math.ceil(text.length / 67)
}

export const deliveryStatus = (raw: unknown): string | null => {
  if (typeof raw !== 'string' || !raw.trim()) return null

  const upper = raw.trim().toUpperCase()

  return STATUSES[upper] ?? upper.toLowerCase().slice(0, 40)
}

export interface IDeliveryUpdate {
  status: string
  parts: number | null
  providerIds: string[]
}

export function deliveryUpdate(body: unknown): IDeliveryUpdate | null {
  if (!body || typeof body !== 'object') return null

  const fields = body as Record<string, unknown>
  const status = deliveryStatus(fields.status)

  if (!status) return null

  const count = Number(fields.sms_count)
  const providerIds = [fields.request_id, fields.message_id]
    .filter(value => typeof value === 'string' || typeof value === 'number')
    .map(value => String(value).slice(0, 100))
    .filter(Boolean)

  return { status, parts: Number.isInteger(count) && count > 0 ? count : null, providerIds }
}

const digest = (value: string): Buffer => createHash('sha256').update(value).digest()

export function callbackKeyMatches(given: unknown, secret: string | undefined): boolean {
  if (!secret || typeof given !== 'string' || !given) return false

  return timingSafeEqual(digest(given), digest(secret))
}

export function callbackUrl(apiUrl: string | undefined, secret: string | undefined, ref: string): string | null {
  const base = apiUrl?.trim().replace(/\/+$/, '')

  if (!base || !secret) return null

  return `${base}/api/v1/sms/eskiz/callback?key=${encodeURIComponent(secret)}&ref=${encodeURIComponent(ref)}`
}

export function isProductionDatabase(url: string | undefined): boolean {
  if (!url?.trim()) return false

  try {
    return !LOCAL_HOSTS.includes(new URL(url).hostname)
  }
  catch {
    return true
  }
}
