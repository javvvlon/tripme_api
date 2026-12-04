import { describe, expect, it } from 'vitest'
import { messageText, smsText } from './templates'
import type { MessageKind } from './templates'
import {
  CODE_SMS_KINDS,
  callbackKeyMatches,
  callbackUrl,
  deliveryStatus,
  deliveryUpdate,
  isProductionDatabase,
  maskDigits,
  smsKindAllowed,
  smsNotificationsOn,
  maskPhone,
  smsDigits,
  smsParts,
} from './sms.rules'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
describe('phone formatting for Eskiz', () => {
  it('turns any written form into digits only', () => {
    expect(smsDigits('+998901234567')).toBe('998901234567')
    expect(smsDigits('+998 (90) 123-45-67')).toBe('998901234567')
    expect(smsDigits('901234567')).toBe('998901234567')
    expect(smsDigits('12')).toBeNull()
    expect(smsDigits('')).toBeNull()
  })

  it('masks phones and long digit runs for the logs', () => {
    expect(maskPhone('998901234567')).toBe('99890*****67')
    expect(maskDigits('code 123456 for 998901234567, 12 left')).toBe('code … for …, 12 left')
  })
})

describe('message parts', () => {
  it('counts GSM text by 160 and Cyrillic by 70', () => {
    expect(smsParts('a'.repeat(160))).toBe(1)
    expect(smsParts('a'.repeat(161))).toBe(2)
    expect(smsParts('я'.repeat(70))).toBe(1)
    expect(smsParts('я'.repeat(71))).toBe(2)
    expect(smsParts('[]'.repeat(40))).toBe(1)
    expect(smsParts('[]'.repeat(41))).toBe(2)
  })

  it('keeps every code text to one part in every language, so each can be one Eskiz template', () => {
    for (const kind of CODE_SMS_KINDS as MessageKind[]) {
      for (const locale of ['ru', 'uz', 'en']) {
        const text = smsText(kind, locale, { code: '123456' })

        expect(smsParts(text), `${kind}/${locale}: ${text}`).toBe(1)
        expect(text).toContain('TripMe')
      }
    }
  })
})

describe('signing code', () => {
  it('names the order and the sum in one Latin part in every language', () => {
    const params = { code: '482910', ref: 'ORD-2026-0341', amount: '11 978 000' }

    expect(smsText('sign_code', 'ru', params)).toBe('Kod: 482910. Podtverzhdayu dogovor ORD-2026-0341 na summu 11 978 000 sum i usloviya otmeny (FPR). TripMe')

    for (const locale of ['ru', 'uz', 'en']) {
      const text = smsText('sign_code', locale, params)

      expect(text, locale).toContain('ORD-2026-0341')
      expect(text, locale).toContain('11 978 000')
      expect(smsParts(text), `${locale}: ${text}`).toBe(1)
    }
  })
})

describe('delivery callback', () => {
  it('maps Eskiz statuses to plain words', () => {
    expect(deliveryStatus('DELIVRD')).toBe('delivered')
    expect(deliveryStatus('UNDELIV')).toBe('undelivered')
    expect(deliveryStatus('EXPIRED')).toBe('expired')
    expect(deliveryStatus('REJECTD')).toBe('rejected')
    expect(deliveryStatus('SOMETHING_NEW')).toBe('something_new')
    expect(deliveryStatus('')).toBeNull()
    expect(deliveryStatus(7)).toBeNull()
  })

  it('reads the report body defensively', () => {
    expect(deliveryUpdate({ request_id: 'r-1', message_id: 4385062, user_sms_id: 'x', status: 'DELIVRD', sms_count: '1' }))
      .toEqual({ status: 'delivered', parts: 1, providerIds: ['r-1', '4385062'] })
    expect(deliveryUpdate({ message_id: 'm', status: 'UNDELIV', sms_count: 'x' })).toEqual({ status: 'undelivered', parts: null, providerIds: ['m'] })
    expect(deliveryUpdate({ status: '' })).toBeNull()
    expect(deliveryUpdate(null)).toBeNull()
    expect(deliveryUpdate('DELIVRD')).toBeNull()
  })

  it('accepts only the exact secret', () => {
    expect(callbackKeyMatches('s3cret', 's3cret')).toBe(true)
    expect(callbackKeyMatches('s3cre', 's3cret')).toBe(false)
    expect(callbackKeyMatches(undefined, 's3cret')).toBe(false)
    expect(callbackKeyMatches(['s3cret'], 's3cret')).toBe(false)
    expect(callbackKeyMatches('', '')).toBe(false)
    expect(callbackKeyMatches('anything', undefined)).toBe(false)
  })

  it('builds the callback address only when it has both parts', () => {
    expect(callbackUrl('https://api.tripme.uz/', 'a b', 'r1')).toBe('https://api.tripme.uz/api/v1/sms/eskiz/callback?key=a%20b&ref=r1')
    expect(callbackUrl(undefined, 's', 'r1')).toBeNull()
    expect(callbackUrl('https://api.tripme.uz', undefined, 'r1')).toBeNull()
  })
})

describe('notification SMS switch', () => {
  it('is off unless SMS_NOTIFICATIONS is exactly 1, and never blocks codes', () => {
    expect(smsNotificationsOn({})).toBe(false)
    expect(smsNotificationsOn({ SMS_NOTIFICATIONS: 'true' })).toBe(false)
    expect(smsNotificationsOn({ SMS_NOTIFICATIONS: '1' })).toBe(true)
    expect(smsKindAllowed('order_confirmed', false)).toBe(false)
    expect(smsKindAllowed('order_confirmed', true)).toBe(true)
    expect(smsKindAllowed('', true)).toBe(false)

    for (const kind of CODE_SMS_KINDS) expect(smsKindAllowed(kind, false)).toBe(true)
  })
})

describe('smoke script guard', () => {
  it('refuses any database that is not on this machine', () => {
    expect(isProductionDatabase('postgresql://postgres.ref:pw@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres')).toBe(true)
    expect(isProductionDatabase('not a url')).toBe(true)
    expect(isProductionDatabase('postgresql://postgres:pw@127.0.0.1:55444/tripme')).toBe(false)
    expect(isProductionDatabase('postgresql://postgres@localhost/tripme')).toBe(false)
    expect(isProductionDatabase(undefined)).toBe(false)
  })
})

describe('texts submitted to Eskiz for moderation', () => {
  const approved: Record<string, Record<string, string>> = {
    login_code: {
      ru: 'Код для входа в приложение TripMe: {code}. Никому его не сообщайте.',
      uz: 'TripMe ilovasiga kirish kodi: {code}. Uni hech kimga bermang.',
      en: 'Your code to sign in to the TripMe app: {code}. Do not share it with anyone.',
    },
    delete_code: {
      ru: 'Код для удаления аккаунта в приложении TripMe: {code}',
      uz: 'TripMe ilovasida akkauntni o\'chirish kodi: {code}',
      en: 'Your code to delete your account in the TripMe app: {code}',
    },
    phone_code: {
      ru: 'Код для подтверждения номера телефона в аккаунте TripMe: {code}',
      uz: 'TripMe akkauntida telefon raqamini tasdiqlash kodi: {code}',
      en: 'Your code to confirm your phone number in your TripMe account: {code}',
    },
    reset_code: {
      ru: 'Код для смены пароля TripMe: {code}. Никому его не сообщайте.',
      uz: 'TripMe parolini o\'zgartirish kodi: {code}. Uni hech kimga bermang.',
      en: 'Your TripMe password reset code: {code}. Do not share it with anyone.',
    },
  }

  it('sends exactly the approved text, never the subject', () => {
    for (const [kind, locales] of Object.entries(approved)) {
      for (const [locale, template] of Object.entries(locales)) {
        expect(smsText(kind as MessageKind, locale, { code: '482913' }), `${kind}/${locale}`).toBe(template.replace('{code}', '482913'))
      }
    }
  })

  it('fits each text in one part: 70 for Cyrillic, 160 for plain Latin', () => {
    for (const [kind, locales] of Object.entries(approved)) {
      for (const [locale, template] of Object.entries(locales)) {
        const text = template.replace('{code}', '482913')
        const cyrillic = /[Ѐ-ӿ]/.test(text)

        expect(cyrillic, `${kind}/${locale}`).toBe(locale === 'ru')
        expect(text.length, `${kind}/${locale}`).toBeLessThanOrEqual(cyrillic ? 70 : 160)
        expect(smsParts(text), `${kind}/${locale}`).toBe(1)
      }
    }
  })

  it('keeps the email body for a password reset apart from the SMS text', () => {
    expect(messageText('reset_code', 'ru', { code: '482913' })).toEqual({
      subject: 'Сброс пароля TripMe',
      text: 'Код для нового пароля: 482913. Если вы не запрашивали смену пароля, ничего делать не нужно.',
    })
  })
})
