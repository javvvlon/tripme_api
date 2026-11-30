import { Inject, Injectable, Logger } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { UserEntity } from '~/modules/auth/entities'
import { LeadEntity } from '~/modules/leads/lead.entity'
import { OrderEntity } from '~/modules/orders/order.entity'
import type { OrderEvent } from '~/modules/orders/orders.service'
import { ORDER_PREFIX, reference } from '~/shared/helpers/reference'
import { PushDeviceEntity, PushSendEntity } from './push.entities'
import { CHAT_COLLAPSE_ID, deviceOf, deviceToken, forgetsToken, pushLocale, pushPayload, pushReachable, tokenSuffix, tripPushOf } from './push.rules'
import type { IPushResult, PushKind, PushScreen } from './push.rules'
import { pushText } from './push.texts'
import type { IPushParams } from './push.texts'
import { PUSH_SENDER } from './push.sender'
import type { IPushSender } from './push.sender'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export interface IPushMessage {
  kind: PushKind
  screen: PushScreen
  orderId: string | null
  params: IPushParams
  collapseId?: string
}

export interface IPushTrip {
  userId: string
  orderId: string
  ref: string
  place: string
}

@Injectable()
export class PushService {
  private readonly logger = new Logger(PushService.name)

  constructor(
    @InjectRepository(PushDeviceEntity) private readonly devices: Repository<PushDeviceEntity>,
    @InjectRepository(PushSendEntity) private readonly sends: Repository<PushSendEntity>,
    @InjectRepository(OrderEntity) private readonly orders: Repository<OrderEntity>,
    @InjectRepository(LeadEntity) private readonly leads: Repository<LeadEntity>,
    @InjectRepository(UserEntity) private readonly users: Repository<UserEntity>,
    @Inject(PUSH_SENDER) private readonly sender: IPushSender,
  ) {}

  async register(userId: string, raw: unknown): Promise<void> {
    const device = deviceOf(raw)

    await this.devices.upsert({ userId, ...device, lastSeenAt: new Date() }, ['token'])
  }

  async unregister(userId: string, raw: unknown): Promise<void> {
    const token = deviceToken(raw)

    if (token) await this.devices.delete({ token, userId })
  }

  async forget(userId: string): Promise<void> {
    await this.devices.delete({ userId })
  }

  async hasDevices(userId: string): Promise<boolean> {
    return (await this.devices.countBy({ userId })) > 0
  }

  async orderEvent(event: OrderEvent): Promise<void> {
    const kind = event.type === 'status' ? tripPushOf(event.to) : null

    if (!kind) return

    const trip = await this.tripOf(event.orderId)

    if (!trip) return

    await this.toUser(trip.userId, { kind, screen: 'trip', orderId: trip.orderId, params: { ref: trip.ref } })
  }

  async staffMessage(clientId: string): Promise<void> {
    if (!pushReachable(await this.users.findOne({ where: { id: clientId } }))) return

    await this.toUser(clientId, { kind: 'new_message', screen: 'chat', orderId: null, params: {}, collapseId: CHAT_COLLAPSE_ID })
  }

  async tripOf(orderId: string): Promise<IPushTrip | null> {
    const order = await this.orders.findOne({ where: { id: orderId } })

    if (!order || order.archivedAt) return null

    const lead = await this.leads.findOne({ where: { id: order.leadId } })

    if (!lead || lead.archivedAt || !lead.userId) return null

    if (!pushReachable(await this.users.findOne({ where: { id: lead.userId } }))) return null

    return {
      userId: lead.userId,
      orderId: order.id,
      ref: reference(ORDER_PREFIX, Number(order.orderNo ?? 0), order.createdAt),
      place: order.country?.trim() ?? '',
    }
  }

  async toUser(userId: string, message: IPushMessage): Promise<number> {
    const devices = await this.devices.find({ where: { userId } })
    let sent = 0

    for (const device of devices) {
      const payload = pushPayload(pushText(message.kind, pushLocale(device.locale), message.params), message.screen, message.orderId)

      if (!this.sender.live) {
        this.logger.log(`push off: ${message.kind} not sent to …${tokenSuffix(device.token)} (user ${userId}${message.orderId ? `, order ${message.orderId}` : ''})`)
      }

      const result = await this.sender.send(device.token, payload, message.collapseId)

      if (result.status === 'sent') sent += 1
      if (forgetsToken(result)) await this.devices.delete({ id: device.id })

      await this.record(userId, device.token, message, result)
    }

    return sent
  }

  private async record(userId: string, token: string, message: IPushMessage, result: IPushResult): Promise<void> {
    try {
      await this.sends.insert({
        userId,
        tokenSuffix: tokenSuffix(token),
        kind: message.kind,
        orderId: message.orderId,
        status: result.status,
        reason: result.reason,
      })
    }
    catch (error) {
      this.logger.warn(`push not recorded: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
}
