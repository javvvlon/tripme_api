import { describe, expect, it } from 'vitest'
import { HttpException } from '@nestjs/common'
import { EMAIL_LOGIN_DISABLED, assertEmailLogin, emailLoginDisabled, requestLocale, smsOnly } from './sms-only.rules'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
describe('the SMS-only switch', () => {
  it('is on only for AUTH_SMS_ONLY=1', () => {
    expect(smsOnly({ AUTH_SMS_ONLY: '1' })).toBe(true)
    expect(smsOnly({ AUTH_SMS_ONLY: ' 1 ' })).toBe(true)

    for (const value of [undefined, '', '0', 'true', 'yes']) expect(smsOnly({ AUTH_SMS_ONLY: value }), String(value)).toBe(false)
  })

  it('lets email sign-in through while the switch is off and answers 410 with a stable code once it is on', () => {
    expect(() => assertEmailLogin('ru', {})).not.toThrow()

    try {
      assertEmailLogin('uz', { AUTH_SMS_ONLY: '1' })
      throw new Error('expected a refusal')
    }
    catch (error) {
      expect(error).toBeInstanceOf(HttpException)
      expect((error as HttpException).getStatus()).toBe(410)
      expect((error as HttpException).getResponse()).toMatchObject({ code: EMAIL_LOGIN_DISABLED, message: expect.stringMatching(/Telefon raqami/) })
    }
  })

  it('speaks the language of the request', () => {
    const text = (locale: 'ru' | 'uz' | 'en') => (emailLoginDisabled(locale).getResponse() as { message: string }).message

    expect(text('ru')).toBe('Вход по почте и паролю отключён. Войдите по номеру телефона.')
    expect(text('uz')).toBe('Pochta va parol orqali kirish o\'chirilgan. Telefon raqami orqali kiring.')
    expect(text('en')).toBe('Email and password sign-in is turned off. Sign in with your phone number.')
  })
})

describe('request language', () => {
  it('takes the locale from the body first, in any regional form', () => {
    expect(requestLocale({ locale: 'uz' }, 'ru-RU')).toBe('uz')
    expect(requestLocale({ locale: 'uz-UZ' })).toBe('uz')
    expect(requestLocale({ locale: 'EN' })).toBe('en')
  })

  it('falls back to Accept-Language, then to Russian', () => {
    expect(requestLocale({}, 'de-DE,uz;q=0.9,ru;q=0.8')).toBe('uz')
    expect(requestLocale({ locale: 'de' }, 'en-US,en;q=0.9')).toBe('en')
    expect(requestLocale(null, ['fr', 'en'])).toBe('en')
    expect(requestLocale(undefined, 'de')).toBe('ru')
    expect(requestLocale('nonsense')).toBe('ru')
  })
})
