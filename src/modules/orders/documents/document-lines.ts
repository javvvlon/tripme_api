import type { IOrderItemPayload } from '../items/order-items.service'
import { isGift } from '../items/item-kinds'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export interface IDocumentLine {
  kind: string
  title: string
  when: string
  price: string
  uzs: number | null
  gift?: boolean
}

export interface IDocumentMoney {
  lines: IDocumentLine[]
  totalUzs: number
  missingRates: number
  receivedUzs: number
  balanceUzs: number
  ratesDate: string | null
  ratesBasis: 'operator' | 'contract' | 'cbu' | null
  rate: { currency: string, value: number } | null
}

export interface IDocumentMoneyInput {
  receivedUzs: number
  balanceUzs: number
  totalUzs: number
  ratesDate: string | null
  settled: boolean
  ratesBasis?: 'operator' | 'contract' | 'cbu' | null
  rates?: Record<string, number>
  currency?: string
}

export const KIND_LABELS: Record<string, string> = {
  package: 'Турпакет',
  flight: 'Авиабилет',
  hotel: 'Отель',
  transfer: 'Трансфер',
  insurance: 'Страховка',
  excursion: 'Экскурсия',
  visa: 'Виза',
  esim: 'eSIM',
  lounge: 'CIP / Fast Track',
}

export const INACTIVE = ['cancelled', 'rejected']

const day = (value: string | null): string => {
  if (!value) return ''

  const [year, month, date] = value.split('-')

  return date && month && year ? `${date}.${month}.${year}` : value
}

export const formatAmount = (amount: number, currency: string): string =>
  `${(Math.round(amount * 100) / 100).toLocaleString('ru-RU', { maximumFractionDigits: 2 })} ${currency === 'UZS' ? 'сум' : currency}`.trim()

export function documentLinesOf(items: IOrderItemPayload[]): IDocumentLine[] {
  return items
    .filter(item => !INACTIVE.includes(item.status))
    .map(item => ({
      kind: KIND_LABELS[item.kind] ?? item.kind,
      title: item.title || KIND_LABELS[item.kind] || item.kind,
      when: [day(item.service_start), day(item.service_end)].filter(Boolean).filter((value, index, all) => all.indexOf(value) === index).join(' — '),
      price: isGift(item) ? 'Подарок' : item.price_amount === null ? '—' : formatAmount(item.price_amount, item.price_currency || 'UZS'),
      uzs: isGift(item) ? null : item.price_uzs,
      ...(isGift(item) ? { gift: true } : {}),
    }))
}

export function documentMoneyOf(
  items: IOrderItemPayload[],
  money?: IDocumentMoneyInput,
): IDocumentMoney {
  const lines = documentLinesOf(items)
  const open = Boolean(money && !money.settled)
  const currency = money?.currency ?? ''
  const value = currency && currency !== 'UZS' ? money?.rates?.[currency] : undefined

  return {
    lines,
    totalUzs: money ? money.totalUzs : lines.reduce((total, line) => total + (line.uzs ?? 0), 0),
    missingRates: lines.filter(line => line.uzs === null && !line.gift).length,
    receivedUzs: money?.receivedUzs ?? 0,
    balanceUzs: money?.balanceUzs ?? 0,
    ratesDate: open ? money!.ratesDate : null,
    ratesBasis: open ? money!.ratesBasis ?? null : null,
    rate: open && value ? { currency, value } : null,
  }
}
