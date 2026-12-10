import { CUSTOMER_DIRECTIONS, PaymentDirection } from './finance.rules'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export enum FiscalKind {
  Advance = 'advance',
  Sale = 'sale',
  Refund = 'refund',
}

export const FISCAL_KINDS: string[] = Object.values(FiscalKind)

export enum FiscalSource {
  Manual = 'manual',
  Uzum = 'uzum',
}

export const DEFAULT_FISCAL_HOSTS = ['soliq.uz']

export const DEFAULT_FISCAL_SINCE = '2026-12-10'

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/

const STAMP = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/

const TASHKENT_OFFSET_HOURS = 5

const PART_LIMIT = 64

const URL_LIMIT = 1000

export interface IFiscalLink {
  url: string
  terminalId: string
  receiptNumber: string
  fiscalSign: string
  issuedAt: Date | null
}

export interface IFiscalPaymentRow {
  id: string
  direction: string
  reversesPaymentId: string | null
  paidAt: string
  createdAt: Date
}

export const fiscalHosts = (env: NodeJS.ProcessEnv = process.env): string[] => [
  ...DEFAULT_FISCAL_HOSTS,
  ...(env.FISCAL_RECEIPT_HOSTS ?? '').split(',').map(host => host.trim().toLowerCase()).filter(Boolean),
]

export const fiscalSince = (env: NodeJS.ProcessEnv = process.env): string => {
  const value = env.FISCAL_RECEIPTS_SINCE?.trim() ?? ''

  return ISO_DAY.test(value) ? value : DEFAULT_FISCAL_SINCE
}

const allowedHost = (host: string, hosts: string[]): boolean =>
  hosts.some(allowed => host === allowed || host.endsWith(`.${allowed}`))

export function issuedAtOf(stamp: string): Date | null {
  const match = STAMP.exec(stamp)

  if (!match) return null

  const [year, month, day, hour, minute, second] = match.slice(1).map(Number)
  const date = new Date(Date.UTC(year, month - 1, day, hour - TASHKENT_OFFSET_HOURS, minute, second))
  const back = new Date(date.getTime() + TASHKENT_OFFSET_HOURS * 3600 * 1000)

  if (back.getUTCFullYear() !== year || back.getUTCMonth() !== month - 1 || back.getUTCDate() !== day) return null
  if (back.getUTCHours() !== hour || back.getUTCMinutes() !== minute || back.getUTCSeconds() !== second) return null

  return date
}

export function parseFiscalLink(raw: unknown, hosts: string[] = fiscalHosts()): IFiscalLink | null {
  const text = typeof raw === 'string' ? raw.trim() : ''

  if (!text || text.length > URL_LIMIT) return null

  let url: URL

  try {
    url = new URL(text)
  }
  catch {
    return null
  }

  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null
  if (!allowedHost(url.hostname.toLowerCase(), hosts)) return null

  url.protocol = 'https:'

  const part = (key: string): string => (url.searchParams.get(key) ?? '').trim().slice(0, PART_LIMIT)

  return {
    url: url.toString(),
    terminalId: part('t'),
    receiptNumber: part('r'),
    fiscalSign: part('s'),
    issuedAt: issuedAtOf(part('c')),
  }
}

export const kindAllowed = (direction: string, kind: string): boolean =>
  direction === PaymentDirection.CustomerRefund
    ? kind === FiscalKind.Refund
    : direction === PaymentDirection.CustomerIn && (kind === FiscalKind.Advance || kind === FiscalKind.Sale)

export const reversedIds = (rows: Array<{ reversesPaymentId: string | null }>): Set<string> =>
  new Set(rows.map(row => row.reversesPaymentId).filter((id): id is string => Boolean(id)))

export const takesFiscal = (row: IFiscalPaymentRow, reversed: Set<string>): boolean =>
  CUSTOMER_DIRECTIONS.includes(row.direction as PaymentDirection) && !row.reversesPaymentId && !reversed.has(row.id)

export function expectedKinds<T extends IFiscalPaymentRow>(rows: T[], settledThrough: (prefix: T[]) => boolean, settledNow: boolean): Map<string, FiscalKind> {
  const reversed = reversedIds(rows)
  const live = rows
    .filter(row => takesFiscal(row, reversed))
    .sort((a, b) => a.paidAt.localeCompare(b.paidAt) || a.createdAt.getTime() - b.createdAt.getTime())
  let closing: T | undefined
  let before = false

  live.forEach((row, index) => {
    const after = settledThrough(live.slice(0, index + 1))

    if (row.direction === PaymentDirection.CustomerIn && after && !before) closing = row
    before = after
  })

  if (!settledNow) closing = undefined

  return new Map(live.map((row) => {
    if (row.direction === PaymentDirection.CustomerRefund) return [row.id, FiscalKind.Refund]

    return [row.id, row === closing ? FiscalKind.Sale : FiscalKind.Advance]
  }))
}

export const fiscalMissing = (row: IFiscalPaymentRow, attached: boolean, legacyPaid: boolean, since: string = fiscalSince()): boolean =>
  !attached && !legacyPaid && row.paidAt >= since
