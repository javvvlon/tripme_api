import { BadRequestException } from '@nestjs/common'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export const CONTRACT_CURRENCIES = ['USD', 'EUR'] as const

export const CONTRACT_RATE_RANGE = { min: 1_000, max: 1_000_000 }

export type ContractRates = Partial<Record<typeof CONTRACT_CURRENCIES[number], number>>

const numberOf = (raw: unknown): number | null => {
  if (raw === null || raw === undefined || raw === '') return null
  if (typeof raw === 'number') return raw

  const value = Number(String(raw).replace(/[\s ]/g, '').replace(',', '.'))

  return Number.isFinite(value) ? value : Number.NaN
}

export function contractRatesOf(raw: unknown, current: ContractRates = {}): ContractRates {
  if (!raw || typeof raw !== 'object') throw new BadRequestException('Contract rates must be an object')

  const input = raw as Record<string, unknown>
  const next: ContractRates = { ...cleanContractRates(current) }

  for (const currency of CONTRACT_CURRENCIES) {
    if (!(currency in input)) continue

    const value = numberOf(input[currency])

    if (value === null) {
      delete next[currency]
      continue
    }

    if (Number.isNaN(value) || value < CONTRACT_RATE_RANGE.min || value > CONTRACT_RATE_RANGE.max) {
      throw new BadRequestException(`The ${currency} contract rate must be a sum between ${CONTRACT_RATE_RANGE.min} and ${CONTRACT_RATE_RANGE.max}`)
    }

    next[currency] = Math.round(value * 100) / 100
  }

  return next
}

export function cleanContractRates(raw: unknown): ContractRates {
  if (!raw || typeof raw !== 'object') return {}

  const input = raw as Record<string, unknown>

  return Object.fromEntries(CONTRACT_CURRENCIES.flatMap((currency) => {
    const value = Number(input[currency])

    return Number.isFinite(value) && value > 0 ? [[currency, value]] : []
  })) as ContractRates
}

export interface IStoredRate {
  currency: string
  rate: string | number
  day: string | Date
  captured_at: Date | string
}

const pad = (value: number): string => String(value).padStart(2, '0')

export const dayText = (value: string | Date): string =>
  value instanceof Date ? `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}` : String(value).slice(0, 10)

export interface ISiteRates {
  day: string
  captured_at: string
  rates: Record<string, number>
}

export function siteRatesOf(rows: IStoredRate[]): ISiteRates | null {
  if (!rows.length) return null

  const latest = rows.reduce((top, row) => (new Date(row.captured_at) > new Date(top.captured_at) ? row : top))

  return {
    day: dayText(latest.day),
    captured_at: new Date(latest.captured_at).toISOString(),
    rates: Object.fromEntries(rows.map(row => [row.currency, Number(row.rate)]).filter(([, rate]) => Number(rate) > 0)),
  }
}

export const dayMinus = (day: string, days: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10)
