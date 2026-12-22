import { UNDELIVERED } from './phone-login.rules'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export const SMS_GRACE_MS = 30 * 1000

const FAILED = [...UNDELIVERED, 'failed', 'deleted']

export type CodeChannel = 'sms' | 'email'

export type SmsState = 'closed' | 'none' | 'waiting' | 'delivered' | 'failed'

export interface ISmsAttempt {
  open: boolean
  sentAt: Date | null
  status: string | null
}

export interface IFallback {
  sms: SmsState
  ready: boolean
  wait: number | null
}

export function smsFallback(attempt: ISmsAttempt, now: Date = new Date()): IFallback {
  if (!attempt.open) return { sms: 'closed', ready: true, wait: 0 }
  if (attempt.status && FAILED.includes(attempt.status)) return { sms: 'failed', ready: true, wait: 0 }
  if (!attempt.sentAt) return { sms: 'none', ready: false, wait: null }
  if (attempt.status === 'delivered') return { sms: 'delivered', ready: false, wait: null }

  const left = attempt.sentAt.getTime() + SMS_GRACE_MS - now.getTime()

  return { sms: 'waiting', ready: left <= 0, wait: Math.max(0, Math.ceil(left / 1000)) }
}
