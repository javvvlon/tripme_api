import { GoneException } from '@nestjs/common'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export type AuthLocale = 'ru' | 'uz' | 'en'

export const EMAIL_LOGIN_DISABLED = 'email_login_disabled'

const LOCALES: AuthLocale[] = ['ru', 'uz', 'en']

const DISABLED_TEXT: Record<AuthLocale, string> = {
  ru: 'Вход по почте и паролю отключён. Войдите по номеру телефона.',
  uz: 'Pochta va parol orqali kirish o\'chirilgan. Telefon raqami orqali kiring.',
  en: 'Email and password sign-in is turned off. Sign in with your phone number.',
}

export const smsOnly = (env: NodeJS.ProcessEnv = process.env): boolean => env.AUTH_SMS_ONLY?.trim() === '1'

const known = (value: string): AuthLocale | null => {
  const tag = value.trim().slice(0, 2).toLowerCase()

  return LOCALES.includes(tag as AuthLocale) ? tag as AuthLocale : null
}

export function requestLocale(body: unknown, acceptLanguage?: string | string[]): AuthLocale {
  const asked = body && typeof body === 'object' ? (body as Record<string, unknown>).locale : undefined

  if (typeof asked === 'string' && known(asked)) return known(asked)!

  const header = Array.isArray(acceptLanguage) ? acceptLanguage.join(',') : acceptLanguage ?? ''

  for (const part of header.split(',')) {
    const found = known(part.split(';')[0] ?? '')

    if (found) return found
  }

  return 'ru'
}

export const emailLoginDisabled = (locale: AuthLocale): GoneException =>
  new GoneException({ statusCode: 410, code: EMAIL_LOGIN_DISABLED, message: DISABLED_TEXT[locale] })

export function assertEmailLogin(locale: AuthLocale, env: NodeJS.ProcessEnv = process.env): void {
  if (smsOnly(env)) throw emailLoginDisabled(locale)
}
