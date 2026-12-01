import { sumText } from '~/modules/notifications/notification.rules'
import type { IPushAlert, PushKind, PushLocale, ReminderDays } from './push.rules'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export interface IPushParams {
  ref?: string
  place?: string
  amountUzs?: number | null
  due?: string
  days?: ReminderDays
  name?: string
  text?: string
}

interface IPushCopy {
  trip_confirmed: IPushAlert
  documents_ready: IPushAlert
  new_message: IPushAlert
  client_message: IPushAlert
  balance_title: string
  balance_titles: Record<ReminderDays, string>
  balance_amount: string
  balance_plain: string
  trip_place: string
  trip_ref: string
  date: string
  months: string[]
  sum: string
}

export const PUSH_COPY: Record<PushLocale, IPushCopy> = {
  ru: {
    trip_confirmed: { title: 'Бронь подтверждена', body: 'Поездка по заказу {ref} подтверждена. Детали на странице поездки.' },
    documents_ready: { title: 'Документы поездки готовы', body: 'Документы по заказу {ref} можно открыть на странице поездки.' },
    new_message: { title: 'Новое сообщение', body: 'Менеджер написал вам в чат.' },
    client_message: { title: 'Сообщение от клиента', body: 'Клиент написал в чат.' },
    balance_title: 'Срок оплаты остатка',
    balance_titles: {
      7: 'Срок оплаты остатка через неделю',
      3: 'Срок оплаты остатка через 3 дня',
      1: 'Срок оплаты остатка завтра',
    },
    balance_amount: 'Остаток {amount} нужно оплатить до {date}.',
    balance_plain: 'Остаток нужно оплатить до {date}.',
    trip_place: 'Поездка: {place}.',
    trip_ref: 'Поездка по заказу {ref}.',
    date: '{day} {month}',
    months: ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'],
    sum: 'сум',
  },
  uz: {
    trip_confirmed: { title: 'Bron tasdiqlandi', body: '{ref} buyurtma bo‘yicha sayohat tasdiqlandi. Tafsilotlar sayohat sahifasida.' },
    documents_ready: { title: 'Sayohat hujjatlari tayyor', body: '{ref} buyurtma bo‘yicha hujjatlarni sayohat sahifasida ochish mumkin.' },
    new_message: { title: 'Yangi xabar', body: 'Menejer sizga chatda yozdi.' },
    client_message: { title: 'Mijozdan xabar', body: 'Mijoz chatda yozdi.' },
    balance_title: 'Qoldiqni to‘lash muddati',
    balance_titles: {
      7: 'Qoldiqni to‘lashga bir hafta qoldi',
      3: 'Qoldiqni to‘lashga 3 kun qoldi',
      1: 'Qoldiqni to‘lash muddati ertaga',
    },
    balance_amount: '{amount} qoldiqni {date}gacha to‘lash kerak.',
    balance_plain: 'Qoldiqni {date}gacha to‘lash kerak.',
    trip_place: 'Sayohat: {place}.',
    trip_ref: '{ref} buyurtma bo‘yicha sayohat.',
    date: '{day}-{month}',
    months: ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'],
    sum: 'so‘m',
  },
  en: {
    trip_confirmed: { title: 'Booking confirmed', body: 'Your trip on order {ref} is confirmed. Details are on the trip page.' },
    documents_ready: { title: 'Trip documents ready', body: 'Documents for order {ref} are on the trip page.' },
    new_message: { title: 'New message', body: 'Your manager sent you a message in the chat.' },
    client_message: { title: 'Message from a client', body: 'A client wrote in the chat.' },
    balance_title: 'Balance due',
    balance_titles: {
      7: 'Balance due in a week',
      3: 'Balance due in 3 days',
      1: 'Balance due tomorrow',
    },
    balance_amount: 'Please pay the balance of {amount} by {date}.',
    balance_plain: 'Please pay the balance by {date}.',
    trip_place: 'Trip: {place}.',
    trip_ref: 'Trip on order {ref}.',
    date: '{month} {day}',
    months: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
    sum: 'UZS',
  },
}

const CYRILLIC = /[Ѐ-ӿ]/

const fill = (template: string, values: Record<string, string>): string =>
  template.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? '')

const copyOf = (locale: PushLocale): IPushCopy => PUSH_COPY[locale] ?? PUSH_COPY.ru

export const amountText = (amount: number, locale: PushLocale): string => sumText(amount).replace(/сум$/, copyOf(locale).sum)

export function dateText(day: string, locale: PushLocale): string {
  const copy = copyOf(locale)
  const [, month, date] = day.split('-')

  return fill(copy.date, { day: String(Number(date)), month: copy.months[Number(month) - 1] ?? '' })
}

export const placeFits = (place: string, locale: PushLocale): boolean => locale === 'ru' || !CYRILLIC.test(place)

export function pushText(kind: PushKind, locale: PushLocale, params: IPushParams = {}): IPushAlert {
  const copy = copyOf(locale)
  const ref = params.ref ?? ''

  if (kind === 'client_message') {
    return {
      title: params.name?.trim().slice(0, 60) || copy.client_message.title,
      body: params.text?.trim() || copy.client_message.body,
    }
  }

  if (kind !== 'balance_reminder') return { title: fill(copy[kind].title, { ref }), body: fill(copy[kind].body, { ref }) }

  const place = params.place?.trim().slice(0, 60) ?? ''
  const subject = place && placeFits(place, locale) ? fill(copy.trip_place, { place }) : ref ? fill(copy.trip_ref, { ref }) : ''
  const amount = params.amountUzs && params.amountUzs > 0 ? amountText(params.amountUzs, locale) : ''
  const date = params.due ? dateText(params.due, locale) : ''
  const sentence = date ? fill(amount ? copy.balance_amount : copy.balance_plain, { amount, date }) : ''

  return {
    title: params.days ? copy.balance_titles[params.days] : copy.balance_title,
    body: [subject, sentence].filter(Boolean).join(' '),
  }
}
