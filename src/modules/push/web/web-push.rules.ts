import { BadRequestException } from '@nestjs/common'
import { pushLocale } from '../push.rules'
import type { IPushAlert, IPushResult, PushLocale } from '../push.rules'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export const WEB_PUSH_TTL_SECONDS = 24 * 60 * 60

export const WEB_PUSH_HOSTS = [
  'fcm.googleapis.com',
  'android.googleapis.com',
  'updates.push.services.mozilla.com',
  'push.services.mozilla.com',
  'web.push.apple.com',
]

export const WEB_PUSH_HOST_SUFFIXES = ['.push.apple.com', '.notify.windows.com']

const ENDPOINT_MAX = 1024

const BASE64URL = /^[A-Za-z0-9_-]+={0,2}$/

const TOPIC = /^[A-Za-z0-9_-]{1,32}$/

const PREVIEW_MAX = 140

export interface IWebSubscription {
  endpoint: string
  p256dh: string
  auth: string
}

export interface IWebSubscriptionInput extends IWebSubscription {
  locale: PushLocale
}

export interface IWebPushPayload {
  title: string
  body: string
  url: string
  tag: string
}

const bytesOf = (value: string): number => {
  if (!BASE64URL.test(value)) return -1

  return Buffer.from(value.replace(/=+$/, ''), 'base64url').length
}

export function pushHostAllowed(hostname: string): boolean {
  const host = hostname.toLowerCase()

  return WEB_PUSH_HOSTS.includes(host) || WEB_PUSH_HOST_SUFFIXES.some(suffix => host.endsWith(suffix) && host.length > suffix.length)
}

export function webEndpoint(raw: unknown): string | null {
  const value = typeof raw === 'string' ? raw.trim() : ''

  if (!value || value.length > ENDPOINT_MAX) return null

  try {
    const url = new URL(value)

    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null

    return pushHostAllowed(url.hostname) ? url.toString() : null
  }
  catch {
    return null
  }
}

export function webSubscriptionOf(raw: unknown): IWebSubscriptionInput {
  const body = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
  const keys = body.keys && typeof body.keys === 'object' ? body.keys as Record<string, unknown> : {}
  const endpoint = webEndpoint(body.endpoint)

  if (!endpoint) throw new BadRequestException('A push service endpoint is required')

  const p256dh = typeof keys.p256dh === 'string' ? keys.p256dh.trim() : ''
  const auth = typeof keys.auth === 'string' ? keys.auth.trim() : ''

  if (bytesOf(p256dh) !== 65 || bytesOf(auth) !== 16) throw new BadRequestException('Subscription keys are invalid')

  return { endpoint, p256dh, auth, locale: pushLocale(body.locale) }
}

export const webTopic = (collapseId: string | undefined): string | undefined =>
  collapseId && TOPIC.test(collapseId) ? collapseId : undefined

export function messagePreview(body: string): string {
  const text = body.replace(/\s+/g, ' ').trim()

  return text.length > PREVIEW_MAX ? `${text.slice(0, PREVIEW_MAX - 1).trimEnd()}…` : text
}

export const clientChatPath = (locale: PushLocale): string => `/${locale}/account/messages`

export const staffChatPath = (locale: PushLocale, clientId: string): string => `/${locale}/app/messages?client=${encodeURIComponent(clientId)}`

export const webPushPayload = (alert: IPushAlert, url: string, tag: string): IWebPushPayload => ({
  title: alert.title,
  body: alert.body,
  url,
  tag,
})

export function webPushResult(code: number, body: string): IPushResult {
  if (code >= 200 && code < 300) return { status: 'sent', code, reason: null }
  if (code === 404 || code === 410) return { status: 'rejected', code, reason: 'Unregistered' }

  return { status: 'rejected', code, reason: body.replace(/\s+/g, ' ').trim().slice(0, 80) || null }
}

export interface IWebPushKeys {
  publicKey: string
  privateKey: string
}

export const vapidKeysValid = (keys: IWebPushKeys): boolean =>
  bytesOf(keys.publicKey) === 65 && bytesOf(keys.privateKey) === 32

export const vapidSubjectValid = (subject: string): boolean =>
  /^mailto:[^@\s]+@[^@\s]+$/.test(subject) || /^https:\/\/[^\s]+$/.test(subject)
