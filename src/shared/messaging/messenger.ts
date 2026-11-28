import type { MessageKind } from './templates'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export type Channel = 'email' | 'sms'

export interface IMessage {
  channel: Channel
  to: string
  subject: string
  text: string
  kind?: MessageKind
}

export interface IMessenger {
  available(channel: Channel): boolean
  send(message: IMessage): Promise<void>
}

export class DeliveryError extends Error {
  constructor(message: string, readonly channel: Channel) {
    super(message)
    this.name = 'DeliveryError'
  }
}

export const MESSENGER = Symbol('MESSENGER')
