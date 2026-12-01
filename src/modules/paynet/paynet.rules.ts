import { timingSafeEqual } from 'node:crypto'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export enum PaynetError {
  NotPost = -32300,
  Parse = -32700,
  InvalidRequest = -32600,
  MethodNotFound = -32601,
  MissingParams = -32602,
  System = -32603,
  CannotCancel = 77,
  ServiceUnavailable = 100,
  TransactionExists = 201,
  AlreadyCancelled = 202,
  TransactionNotFound = 203,
  NumberNotFound = 301,
  ServiceNotFound = 305,
  MissingFields = 411,
  WrongAmount = 413,
  WrongDate = 414,
  PaymentsForbidden = 501,
}

export const PAYNET_MESSAGES: Record<PaynetError, string> = {
  [PaynetError.NotPost]: 'Метод запроса должен быть POST',
  [PaynetError.Parse]: 'Ошибка парсинга JSON',
  [PaynetError.InvalidRequest]: 'В RPC-запросе отсутствуют обязательные поля',
  [PaynetError.MethodNotFound]: 'Запрашиваемый метод не найден',
  [PaynetError.MissingParams]: 'Отсутствуют обязательные поля параметров',
  [PaynetError.System]: 'Системная ошибка',
  [PaynetError.CannotCancel]: 'Платёж нельзя отменить: деньги уже переданы туроператору или прошёл день оплаты',
  [PaynetError.ServiceUnavailable]: 'Услуга временно не поддерживается',
  [PaynetError.TransactionExists]: 'Транзакция уже существует',
  [PaynetError.AlreadyCancelled]: 'Транзакция уже отменена',
  [PaynetError.TransactionNotFound]: 'Транзакция не найдена',
  [PaynetError.NumberNotFound]: 'Заказ с таким номером не найден',
  [PaynetError.ServiceNotFound]: 'Услуга не найдена',
  [PaynetError.MissingFields]: 'Не заданы один или несколько обязательных параметров',
  [PaynetError.WrongAmount]: 'Неверная сумма: больше остатка к оплате или не больше нуля',
  [PaynetError.WrongDate]: 'Неверный формат даты и времени',
  [PaynetError.PaymentsForbidden]: 'Заказ не принимает оплату: он оплачен, отменён или завершён',
}

export class PaynetFault extends Error {
  constructor(readonly code: PaynetError) {
    super(PAYNET_MESSAGES[code])
  }
}

export enum PaynetState {
  Performed = 1,
  Cancelled = 2,
  NotFound = 3,
}

export const PAYNET_METHODS = ['GetInformation', 'PerformTransaction', 'CheckTransaction', 'CancelTransaction', 'GetStatement', 'ChangePassword'] as const

export type PaynetMethod = typeof PAYNET_METHODS[number]

export interface IRpcRequest {
  id: unknown
  method: PaynetMethod
  params: Record<string, unknown>
}

const TASHKENT_OFFSET_MS = 5 * 60 * 60 * 1000

const MONTHS: Record<string, number> = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 }

const pad = (n: number): string => String(n).padStart(2, '0')

const fromTashkent = (y: number, mo: number, d: number, h: number, mi: number, s: number): Date =>
  new Date(Date.UTC(y, mo, d, h, mi, s) - TASHKENT_OFFSET_MS)

export function requestOf(body: unknown): IRpcRequest {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new PaynetFault(PaynetError.InvalidRequest)

  const raw = body as Record<string, unknown>
  const method = typeof raw.method === 'string' ? raw.method.trim() : ''

  if (!method) throw new PaynetFault(PaynetError.InvalidRequest)
  if (!(PAYNET_METHODS as readonly string[]).includes(method)) throw new PaynetFault(PaynetError.MethodNotFound)

  const params = raw.params && typeof raw.params === 'object' && !Array.isArray(raw.params) ? raw.params as Record<string, unknown> : null

  if (!params) throw new PaynetFault(PaynetError.MissingParams)

  return { id: raw.id ?? null, method: method as PaynetMethod, params }
}

export function tashkentStamp(at: Date = new Date()): string {
  const local = new Date(at.getTime() + TASHKENT_OFFSET_MS)

  return `${local.getUTCFullYear()}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())} ${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}:${pad(local.getUTCSeconds())}`
}

export const tashkentDay = (at: Date): string => tashkentStamp(at).slice(0, 10)

export function parseStamp(value: unknown): Date | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return new Date(value)
  if (typeof value !== 'string' || !value.trim()) return null

  const text = value.trim()
  const iso = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/.exec(text)

  if (iso) return fromTashkent(+iso[1]!, +iso[2]! - 1, +iso[3]!, +iso[4]!, +iso[5]!, +iso[6]!)

  const dotted = /^(\d{2})\.(\d{2})\.(\d{4})[ T](\d{2}):(\d{2}):(\d{2})$/.exec(text)

  if (dotted) return fromTashkent(+dotted[3]!, +dotted[2]! - 1, +dotted[1]!, +dotted[4]!, +dotted[5]!, +dotted[6]!)

  const java = /^[A-Za-z]{3} ([A-Za-z]{3}) (\d{1,2}) (\d{2}):(\d{2}):(\d{2}) [A-Z]{2,5} (\d{4})$/.exec(text)
  const month = java ? MONTHS[java[1]!.toLowerCase()] : undefined

  if (java && month !== undefined) return fromTashkent(+java[6]!, month, +java[2]!, +java[3]!, +java[4]!, +java[5]!)

  const parsed = Date.parse(text)

  return Number.isNaN(parsed) ? null : new Date(parsed)
}

export function tiyinOf(value: unknown): number | null {
  const amount = typeof value === 'string' ? Number(value.trim()) : value

  return typeof amount === 'number' && Number.isSafeInteger(amount) && amount > 0 ? amount : null
}

export function paynetIdOf(value: unknown): string | null {
  const text = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : typeof value === 'string' ? value.trim() : ''

  return /^\d{1,19}$/.test(text) && text !== '0' ? text : null
}

export function orderNumberOf(fields: unknown, field: string): number | null {
  if (!fields || typeof fields !== 'object') return null

  const values = fields as Record<string, unknown>
  const raw = values[field] ?? Object.values(values).find(value => typeof value === 'string' || typeof value === 'number')
  const digits = /(\d+)\s*$/.exec(String(raw ?? '').trim())?.[1]
  const number = digits ? Number(digits) : NaN

  return Number.isSafeInteger(number) && number > 0 ? number : null
}

export function maskName(first: string, last: string): string {
  const given = first.trim()
  const family = last.trim()

  if (!given && !family) return 'Клиент TripMe'
  if (!family) return given

  return `${given} ${family[0]!.toUpperCase()}.`.trim()
}

export function basicCredentials(header: string | undefined): { login: string, password: string } | null {
  const match = /^Basic\s+(.+)$/i.exec(header ?? '')

  if (!match) return null

  const decoded = Buffer.from(match[1]!.trim(), 'base64').toString('utf8')
  const split = decoded.indexOf(':')

  return split > 0 ? { login: decoded.slice(0, split), password: decoded.slice(split + 1) } : null
}

const same = (a: string, b: string): boolean => {
  const left = Buffer.from(a)
  const right = Buffer.from(b)

  return left.length === right.length && timingSafeEqual(left, right)
}

export const authorized = (header: string | undefined, login: string, password: string): boolean => {
  const given = basicCredentials(header)

  return Boolean(given && login && password && same(given.login, login) && same(given.password, password))
}

export function clientIp(forwarded: string | string[] | undefined, fallback: string | undefined): string {
  const first = (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(',')[0]?.trim()

  return (first || fallback || '').replace(/^::ffff:/, '')
}

export const sumOf = (tiyin: number): number => Math.round(tiyin) / 100

export const tiyinFromSum = (sum: number): number => Math.round(sum * 100)
