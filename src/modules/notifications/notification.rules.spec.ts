import { describe, expect, it } from 'vitest'
import { methodWord, paymentMoment, routeOf, statusMessage, sumText } from './notification.rules'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
describe('notification routing', () => {
  it('prefers the account email, then the phone, then stays quiet', () => {
    const both = { email: 'aziz@example.uz', phone: '+998901234567' }

    expect(routeOf({ ...both, open: { email: true, sms: true } })).toEqual({ channel: 'email', to: 'aziz@example.uz' })
    expect(routeOf({ ...both, open: { email: false, sms: true } })).toEqual({ channel: 'sms', to: '+998901234567' })
    expect(routeOf({ email: null, phone: '+998901234567', open: { email: true, sms: false } })).toBeNull()
  })

  it('only tells the client about statuses that matter to them', () => {
    expect(statusMessage('confirmed')).toBe('order_confirmed')
    expect(statusMessage('requested')).toBeNull()
    expect(sumText(4152900)).toBe('4 152 900 сум')
  })

  it('writes the sum in the client language', () => {
    expect(sumText(4152900, 'uz')).toBe('4 152 900 so\'m')
    expect(sumText(4152900, 'en')).toBe('4 152 900 UZS')
    expect(sumText(4152900, 'de')).toBe('4 152 900 сум')
  })

  it('names the payment method for the client, never the provider', () => {
    expect(methodWord('cash')).toBe('наличные')
    expect(methodWord('uzum', 'ru')).toBe('онлайн-оплата картой')
    expect(methodWord('transfer', 'uz')).toBe('bank o\'tkazmasi')
    expect(methodWord('humo', 'en')).toBe('Humo card')
    expect(methodWord('barter', 'en')).toBe('barter')
  })

  it('gives the Tashkent time only when the payment was recorded on the day it was paid', () => {
    expect(paymentMoment('2026-12-10', '2026-12-10T09:32:00.000Z')).toBe('10.12.2026 в 14:32')
    expect(paymentMoment('2026-12-10', '2026-12-10T09:32:00.000Z', 'uz')).toBe('10.12.2026, 14:32')
    expect(paymentMoment('2026-12-10', '2026-12-10T09:32:00.000Z', 'en')).toBe('10.12.2026 at 14:32')
    expect(paymentMoment('2026-12-10', '2026-12-09T20:15:00.000Z')).toBe('10.12.2026 в 01:15')
    expect(paymentMoment('2026-12-08', '2026-12-10T09:32:00.000Z')).toBe('08.12.2026')
  })
})
