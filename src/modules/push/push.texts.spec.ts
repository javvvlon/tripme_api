import { describe, expect, it } from 'vitest'
import { sumText } from '~/modules/notifications/notification.rules'
import { PUSH_KINDS, PUSH_LOCALES, REMINDER_DAYS } from './push.rules'
import { amountText, dateText, pushText } from './push.texts'
import type { IPushParams } from './push.texts'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const SUPPLY_WORDS = ['туроператор', 'оператор', 'operator', 'поставщик', 'supplier', 'партнёр', 'партнер', 'partner', 'hamkor', 'yetkazib']

const FULL: IPushParams = { ref: 'ORD-2026-0042', place: 'Турция', amountUzs: 4152900, due: '2026-12-08', days: 7 }

const variants = (): IPushParams[] => [
  FULL,
  { ...FULL, place: 'Dubai' },
  { ...FULL, place: '' },
  { ...FULL, amountUzs: null },
  { ...FULL, days: 3 },
  { ...FULL, days: 1 },
  { ref: 'ORD-2026-0042', due: '2026-12-08' },
]

describe('push texts', () => {
  it('exist for every kind in every language', () => {
    for (const locale of PUSH_LOCALES) {
      for (const kind of PUSH_KINDS) {
        for (const params of variants()) {
          const text = pushText(kind, locale, params)
          const label = `${kind}/${locale}/${JSON.stringify(params)}`

          expect(text.title.trim(), label).not.toBe('')
          expect(text.body.trim(), label).not.toBe('')
          expect(`${text.title} ${text.body}`, label).not.toMatch(/[{}]/)
        }
      }
    }
  })

  it('keep the brand voice: no suppliers, no exclamations, no emoji', () => {
    for (const locale of PUSH_LOCALES) {
      for (const kind of PUSH_KINDS) {
        for (const params of variants()) {
          const text = `${pushText(kind, locale, params).title} ${pushText(kind, locale, params).body}`
          const lower = text.toLowerCase()

          for (const word of SUPPLY_WORDS) expect(lower, `${kind}/${locale}: ${word}`).not.toContain(word)

          expect(text, `${kind}/${locale}`).not.toMatch(/[!…]|\.\.\./)
          expect(text, `${kind}/${locale}`).not.toMatch(/\p{Extended_Pictographic}/u)
          expect((text.match(/[—–]/g) ?? []).length, `${kind}/${locale}`).toBeLessThanOrEqual(1)
        }
      }
    }
  })

  it('has a title for each reminder threshold', () => {
    for (const locale of PUSH_LOCALES) {
      const titles = REMINDER_DAYS.map(days => pushText('balance_reminder', locale, { ...FULL, days }).title)

      expect(new Set(titles).size, locale).toBe(3)
    }
  })

  it('names the amount in сум and the trip in Russian', () => {
    expect(pushText('balance_reminder', 'ru', FULL)).toEqual({
      title: 'Срок оплаты остатка через неделю',
      body: 'Поездка: Турция. Остаток 4 152 900 сум нужно оплатить до 8 декабря.',
    })
    expect(pushText('balance_reminder', 'ru', { ...FULL, place: '', amountUzs: null, days: 1 })).toEqual({
      title: 'Срок оплаты остатка завтра',
      body: 'Поездка по заказу ORD-2026-0042. Остаток нужно оплатить до 8 декабря.',
    })
  })

  it('keeps Latin texts free of Cyrillic place names', () => {
    expect(pushText('balance_reminder', 'uz', FULL)).toEqual({
      title: 'Qoldiqni to‘lashga bir hafta qoldi',
      body: 'ORD-2026-0042 buyurtma bo‘yicha sayohat. 4 152 900 so‘m qoldiqni 8-dekabrgacha to‘lash kerak.',
    })
    expect(pushText('balance_reminder', 'en', { ...FULL, place: 'Dubai', days: 3 })).toEqual({
      title: 'Balance due in 3 days',
      body: 'Trip: Dubai. Please pay the balance of 4 152 900 UZS by December 8.',
    })
  })

  it('puts the order reference into trip events', () => {
    for (const locale of PUSH_LOCALES) {
      expect(pushText('trip_confirmed', locale, { ref: 'ORD-2026-0042' }).body).toContain('ORD-2026-0042')
      expect(pushText('documents_ready', locale, { ref: 'ORD-2026-0042' }).body).toContain('ORD-2026-0042')
    }

    expect(pushText('new_message', 'ru')).toEqual({ title: 'Новое сообщение', body: 'Менеджер написал вам в чат.' })
  })

  it('formats money like the site and dates like the app', () => {
    expect(amountText(4152900, 'ru')).toBe(sumText(4152900))
    expect(amountText(4152900, 'uz')).toBe('4 152 900 so‘m')
    expect(amountText(4152900, 'en')).toBe('4 152 900 UZS')
    expect(dateText('2027-01-03', 'ru')).toBe('3 января')
    expect(dateText('2027-01-03', 'uz')).toBe('3-yanvar')
    expect(dateText('2027-01-03', 'en')).toBe('January 3')
  })
})
