import type { Channel } from '~/shared/messaging/messenger'
import type { MessageKind } from '~/shared/messaging/templates'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export interface IReach {
  email: string | null
  phone: string | null
  open: Record<Channel, boolean>
}

export function routeOf(reach: IReach): { channel: Channel, to: string } | null {
  if (reach.email && reach.open.email) return { channel: 'email', to: reach.email }
  if (reach.phone && reach.open.sms) return { channel: 'sms', to: reach.phone }

  return null
}

const STATUS_MESSAGES: Record<string, MessageKind> = {
  confirmed: 'order_confirmed',
  issued: 'order_issued',
  cancelled: 'order_cancelled',
}

export const statusMessage = (status: string): MessageKind | null => STATUS_MESSAGES[status] ?? null

const SUM_WORDS: Record<string, string> = { ru: 'сум', uz: 'so\'m', en: 'UZS' }

export const sumText = (amount: number, locale = 'ru'): string =>
  `${Math.round(amount).toLocaleString('ru-RU').replace(/ /g, ' ')} ${SUM_WORDS[locale] ?? SUM_WORDS.ru}`

const METHOD_WORDS: Record<string, Record<string, string>> = {
  ru: { cash: 'наличные', uzcard: 'карта Uzcard', humo: 'карта Humo', card: 'банковская карта', transfer: 'банковский перевод', uzum: 'онлайн-оплата картой' },
  uz: { cash: 'naqd pul', uzcard: 'Uzcard kartasi', humo: 'Humo kartasi', card: 'bank kartasi', transfer: 'bank o\'tkazmasi', uzum: 'onlayn to\'lov' },
  en: { cash: 'cash', uzcard: 'Uzcard card', humo: 'Humo card', card: 'bank card', transfer: 'bank transfer', uzum: 'online card payment' },
}

export const methodWord = (method: string, locale = 'ru'): string => (METHOD_WORDS[locale] ?? METHOD_WORDS.ru)[method] ?? METHOD_WORDS.ru[method] ?? method

const TASHKENT_OFFSET_MS = 5 * 60 * 60 * 1000

const TIME_JOINS: Record<string, string> = { ru: ' в ', uz: ', ', en: ' at ' }

export function paymentMoment(paidAt: string, at: string, locale = 'ru'): string {
  const day = paidAt.split('-').reverse().join('.')
  const recorded = new Date(new Date(at).getTime() + TASHKENT_OFFSET_MS)

  if (Number.isNaN(recorded.getTime()) || recorded.toISOString().slice(0, 10) !== paidAt) return day

  return `${day}${TIME_JOINS[locale] ?? TIME_JOINS.ru}${recorded.toISOString().slice(11, 16)}`
}
