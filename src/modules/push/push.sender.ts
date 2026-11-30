import { Logger } from '@nestjs/common'
import { ApnsClient, Http2Transport } from './apns/apns.client'
import { apnsConfig } from './apns/apns.config'
import type { IPushPayload, IPushResult } from './push.rules'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export interface IPushSender {
  readonly live: boolean
  send(token: string, payload: IPushPayload, collapseId?: string): Promise<IPushResult>
}

export const PUSH_SENDER = Symbol('PUSH_SENDER')

export class OffPushSender implements IPushSender {
  readonly live = false

  async send(): Promise<IPushResult> {
    return { status: 'off', code: null, reason: null }
  }
}

export function createPushSender(env: NodeJS.ProcessEnv = process.env, logger: Pick<Logger, 'log' | 'warn'> = new Logger('Push')): IPushSender {
  const config = apnsConfig(env)

  if (!config) {
    logger.log('push: off (APNS_KEY_ID, APNS_TEAM_ID and APNS_PRIVATE_KEY are not all set)')

    return new OffPushSender()
  }

  try {
    const http = new Http2Transport(config.host, config.timeoutMs)
    const client = new ApnsClient(config, request => http.request(request))

    logger.log(`push: apns ${config.environment} (${config.bundleId})`)

    return client
  }
  catch {
    logger.warn('push: off (APNS_PRIVATE_KEY is not a valid .p8 key)')

    return new OffPushSender()
  }
}
