import { describe, expect, it } from 'vitest'
import { messageText, smsText, threadText, withReceipt } from './templates'
import type { MessageKind } from './templates'
import { LogMessenger } from './log.messenger'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
describe('messages', () => {
  it('fills the template in the client language', () => {
    expect(messageText('order_confirmed', 'uz', { ref: 'ORD-2026-1002', link: 'https://tripme.uz/x' })).toEqual({
      subject: 'ORD-2026-1002 buyurtma tasdiqlandi',
      text: 'ORD-2026-1002 buyurtma boʻyicha bron tasdiqlandi. Batafsil: https://tripme.uz/x',
    })
  })

  it('writes oʻ / gʻ in Uzbek emails and chat but keeps the approved ASCII apostrophe in SMS', () => {
    const params = { code: '123456', ref: 'ORD-2026-1002', amount: '500 000' }

    expect(messageText('delete_code', 'uz', params).text).toBe('TripMe ilovasida hisobni oʻchirish kodi: 123456')
    expect(threadText('order_cancelled', 'uz', params)).toContain('menejer bilan bogʻlaning')
    expect(smsText('delete_code', 'uz', params)).toBe('TripMe ilovasida hisobni o\'chirish kodi: 123456')
    expect(smsText('sign_code', 'uz', params)).toContain('500 000 so\'m')
    expect(messageText('payment_advance', 'uz', { ...params, amount: '500 000 so\'m', left: '1 000 000 so\'m', when: '10.12.2026, 14:32', method: 'naqd pul', link: 'https://tripme.uz/x' }).text)
      .toBe('ORD-2026-1002 buyurtma boʻyicha 500 000 soʻm toʻlov qabul qilindi (10.12.2026, 14:32), toʻlov usuli: naqd pul. Avans qabul qilindi, toʻlanishi kerak boʻlgan qoldiq: 1 000 000 soʻm. Batafsil: https://tripme.uz/x')
  })

  it('drops the link sentence for messages shown inside the account', () => {
    expect(threadText('order_confirmed', 'ru', { ref: 'ORD-2026-1002' })).toBe('Бронь по заказу ORD-2026-1002 подтверждена.')
    expect(threadText('payment_advance', 'ru', { ref: 'ORD-2026-1002', amount: '500 000 сум', when: '10.12.2026 в 14:32', method: 'наличные', left: '1 000 000 сум' }))
      .toBe('Оплата 500 000 сум по заказу ORD-2026-1002 получена 10.12.2026 в 14:32, способ оплаты: наличные. Аванс принят, остаток к оплате 1 000 000 сум.')
    expect(threadText('payment_full', 'ru', { ref: 'ORD-2026-1002', amount: '500 000 сум', when: '10.12.2026', method: 'банковский перевод' }))
      .toBe('Оплата 500 000 сум по заказу ORD-2026-1002 получена 10.12.2026, способ оплаты: банковский перевод. Заказ оплачен на 100%.')
    expect(threadText('service_issued', 'ru', { ref: 'ORD-2026-1002', service: 'Страховка' })).toBe('По заказу ORD-2026-1002 оформлено: Страховка.')
  })

  it('adds the fiscal receipt link on its own line and leaves the link untouched', () => {
    const url = 'https://ofd.soliq.uz/check?t=EP1&r=4521&c=20261210143205&s=318264095127'

    expect(withReceipt('Заказ оплачен.', 'ru', url)).toBe(`Заказ оплачен.\nФискальный чек: ${url}`)
    expect(withReceipt('Buyurtma to\'landi.', 'uz', 'https://ofd.soliq.uz/check?o=1')).toBe('Buyurtma to\'landi.\nFiskal chek: https://ofd.soliq.uz/check?o=1')
    expect(withReceipt('Paid.', 'en', null)).toBe('Paid.')
  })

  it('uses the subject when the whole text was the link sentence', () => {
    expect(threadText('order_issued', 'ru', { ref: 'ORD-2026-1002' })).toBe('Документы по заказу ORD-2026-1002 готовы.')
    expect(threadText('order_issued', 'en', { ref: 'ORD-2026-1002' })).toBe('Documents for order ORD-2026-1002 are ready.')
  })

  it('speaks as TripMe: no suppliers, no exclamations, no emoji, at most one dash', () => {
    const kinds: MessageKind[] = ['email_code', 'phone_code', 'login_code', 'delete_code', 'sign_code', 'reset_code', 'order_confirmed', 'sign_request', 'order_issued', 'order_cancelled', 'payment_advance', 'payment_full', 'payment_receipt', 'service_issued', 'esim_ready', 'new_message']
    const params = { code: '123456', ref: 'ORD-2026-1002', link: 'https://tripme.uz/x', amount: '500 000 сум', service: 'Страховка', number: '7', when: '10.12.2026', method: 'наличные', left: '0 сум' }

    for (const locale of ['ru', 'uz', 'en']) {
      for (const kind of kinds) {
        const { subject, text } = messageText(kind, locale, params)

        for (const line of [subject, text, smsText(kind, locale, params), threadText(kind, locale, params)]) {
          expect(line, `${locale}/${kind}`).not.toMatch(/оператор|operator|поставщик|supplier|ta'minotchi/i)
          expect(line, `${locale}/${kind}`).not.toMatch(/[!\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u)
          expect((line.match(/ — /g) ?? []).length, `${locale}/${kind}`).toBeLessThanOrEqual(1)
          expect(line.trim(), `${locale}/${kind}`).not.toBe('')
        }
      }
    }
  })

  it('falls back to Russian for an unknown language', () => {
    expect(messageText('phone_code', 'de', { code: '123456' }).text).toBe('Код для подтверждения номера телефона в аккаунте TripMe: 123456')
  })

  it('opens only the channels a provider (or dev mode) gives', () => {
    const messenger = new LogMessenger(['email'])

    expect(messenger.available('email')).toBe(true)
    expect(messenger.available('sms')).toBe(false)
  })
})
