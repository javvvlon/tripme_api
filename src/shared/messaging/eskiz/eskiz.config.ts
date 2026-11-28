import { smsNotificationsOn } from '~/shared/messaging/sms.rules'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export const ESKIZ_BASE_URL = 'https://notify.eskiz.uz/api'

export interface IEskizConfig {
  email: string
  password: string
  from: string
  baseUrl: string
  timeoutMs: number
  notifications: boolean
  callbackSecret: string | undefined
  apiUrl: string | undefined
}

export function eskizConfig(env: NodeJS.ProcessEnv = process.env): IEskizConfig | null {
  const email = env.ESKIZ_EMAIL?.trim()
  const password = env.ESKIZ_PASSWORD

  if (!email || !password) return null

  const baseUrl = (env.ESKIZ_BASE_URL?.trim() || ESKIZ_BASE_URL).replace(/\/+$/, '')

  if (!baseUrl.startsWith('https://')) throw new Error('ESKIZ_BASE_URL must use https')

  return {
    email,
    password,
    from: env.ESKIZ_FROM?.trim() || '4546',
    baseUrl,
    timeoutMs: 12_000,
    notifications: smsNotificationsOn(env),
    callbackSecret: env.ESKIZ_CALLBACK_SECRET?.trim() || undefined,
    apiUrl: env.API_PUBLIC_URL?.trim() || undefined,
  }
}
