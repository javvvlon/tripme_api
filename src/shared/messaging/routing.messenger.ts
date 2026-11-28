import { Logger } from '@nestjs/common'
import { DeliveryError } from './messenger'
import type { Channel, IMessage, IMessenger } from './messenger'
import { LogMessenger } from './log.messenger'
import { EskizClient } from './eskiz/eskiz.client'
import type { ISmsRecords } from './sms.records'
import { callbackUrl, maskDigits, maskPhone, smsDigits, smsKindAllowed, smsParts } from './sms.rules'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export interface ISmsRoute {
  client: Pick<EskizClient, 'send'>
  notifications: boolean
  callbackSecret?: string
  apiUrl?: string
}

export class RoutingMessenger implements IMessenger {
  private readonly logger = new Logger('Messenger')

  constructor(
    private readonly dev: LogMessenger,
    private readonly records: ISmsRecords,
    private readonly sms: ISmsRoute | null,
  ) {}

  get smsProvider(): 'eskiz' | 'dev' | 'closed' {
    if (this.sms) return 'eskiz'

    return this.dev.available('sms') ? 'dev' : 'closed'
  }

  available(channel: Channel): boolean {
    return channel === 'sms' && this.sms ? true : this.dev.available(channel)
  }

  async send(message: IMessage): Promise<void> {
    if (message.channel !== 'sms' || !this.sms) return this.dev.send(message)

    const kind = message.kind ?? ''
    const digits = smsDigits(message.to)

    if (!digits) throw new DeliveryError('not a phone number', 'sms')

    if (!smsKindAllowed(kind, this.sms.notifications)) {
      this.logger.log(`sms ${kind || 'message'} to ${maskPhone(digits)} skipped: notification SMS are off`)
      return
    }

    const ref = await this.records.start({ provider: 'eskiz', kind, phoneKey: digits, parts: smsParts(message.text) })

    try {
      const { id } = await this.sms.client.send(digits, message.text, ref ? callbackUrl(this.sms.apiUrl, this.sms.callbackSecret, ref) : null)

      if (ref) await this.records.finish(ref, { providerId: id, status: 'waiting' })
      this.logger.log(`sms ${kind} to ${maskPhone(digits)} accepted by Eskiz ${id}`)
    }
    catch (error) {
      const reason = maskDigits(error instanceof Error ? error.message : String(error)).slice(0, 300)

      if (ref) await this.records.finish(ref, { status: 'failed', error: reason })
      this.logger.warn(`sms ${kind} to ${maskPhone(digits)} failed: ${reason}`)

      throw new DeliveryError(reason, 'sms')
    }
  }
}
