import { Logger } from '@nestjs/common'
import webpush from 'web-push'
import type { PushSubscription, RequestOptions, SendResult } from 'web-push'
import type { IPushResult } from '../push.rules'
import { WEB_PUSH_TTL_SECONDS, vapidKeysValid, vapidSubjectValid, webPushResult } from './web-push.rules'
import type { IWebPushPayload, IWebSubscription } from './web-push.rules'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export interface IWebPushSender {
  readonly live: boolean
  readonly publicKey: string | null
  send(subscription: IWebSubscription, payload: IWebPushPayload, topic?: string): Promise<IPushResult>
}

export interface IWebPushConfig {
  publicKey: string
  privateKey: string
  subject: string
  timeoutMs: number
}

export type WebPushTransport = (subscription: PushSubscription, payload: string, options: RequestOptions) => Promise<SendResult>

export const WEB_PUSH_SENDER = Symbol('WEB_PUSH_SENDER')

export const DEFAULT_VAPID_SUBJECT = 'https://www.tripme.uz'

export class OffWebPushSender implements IWebPushSender {
  readonly live = false
  readonly publicKey = null

  async send(): Promise<IPushResult> {
    return { status: 'off', code: null, reason: null }
  }
}

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error)).replace(/\s+/g, ' ').slice(0, 80)

export class VapidSender implements IWebPushSender {
  readonly live = true

  constructor(
    private readonly config: IWebPushConfig,
    private readonly transport: WebPushTransport = (subscription, payload, options) => webpush.sendNotification(subscription, payload, options),
  ) {}

  get publicKey(): string {
    return this.config.publicKey
  }

  async send(subscription: IWebSubscription, payload: IWebPushPayload, topic?: string): Promise<IPushResult> {
    try {
      const response = await this.transport(
        { endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } },
        JSON.stringify(payload),
        {
          vapidDetails: { subject: this.config.subject, publicKey: this.config.publicKey, privateKey: this.config.privateKey },
          TTL: WEB_PUSH_TTL_SECONDS,
          urgency: 'high',
          timeout: this.config.timeoutMs,
          ...(topic ? { topic } : {}),
        },
      )

      return webPushResult(response.statusCode, response.body ?? '')
    }
    catch (error) {
      if (error instanceof webpush.WebPushError) return webPushResult(error.statusCode, error.body ?? '')

      return { status: 'error', code: null, reason: errorText(error) }
    }
  }
}

export function webPushConfig(env: NodeJS.ProcessEnv = process.env): IWebPushConfig | null {
  const publicKey = env.WEB_PUSH_PUBLIC_KEY?.trim() ?? ''
  const privateKey = env.WEB_PUSH_PRIVATE_KEY?.trim() ?? ''

  if (!publicKey || !privateKey) return null

  return {
    publicKey,
    privateKey,
    subject: env.WEB_PUSH_SUBJECT?.trim() || DEFAULT_VAPID_SUBJECT,
    timeoutMs: 10_000,
  }
}

export function createWebPushSender(env: NodeJS.ProcessEnv = process.env, logger: Pick<Logger, 'log' | 'warn'> = new Logger('WebPush')): IWebPushSender {
  const config = webPushConfig(env)

  if (!config) {
    logger.log('web push: off (WEB_PUSH_PUBLIC_KEY and WEB_PUSH_PRIVATE_KEY are not both set)')

    return new OffWebPushSender()
  }

  if (!vapidKeysValid(config)) {
    logger.warn('web push: off (the VAPID keys are not a valid P-256 pair in base64url)')

    return new OffWebPushSender()
  }

  if (!vapidSubjectValid(config.subject)) {
    logger.warn('web push: off (WEB_PUSH_SUBJECT must be a mailto: address or an https:// URL)')

    return new OffWebPushSender()
  }

  logger.log('web push: on')

  return new VapidSender(config)
}
