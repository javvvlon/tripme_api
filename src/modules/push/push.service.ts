import { Inject, Injectable, Logger } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { In, IsNull, Repository } from 'typeorm'
import { UserRole } from '~/modules/auth/contracts/auth'
import { UserEntity } from '~/modules/auth/entities'
import { LeadEntity } from '~/modules/leads/lead.entity'
import { OrderEntity } from '~/modules/orders/order.entity'
import type { OrderEvent } from '~/modules/orders/orders.service'
import { ORDER_PREFIX, reference } from '~/shared/helpers/reference'
import { PushDeviceEntity, PushSendEntity } from './push.entities'
import { CHAT_COLLAPSE_ID, WEB_PUSH_KINDS, deviceOf, deviceToken, forgetsToken, pushLocale, pushPayload, pushReachable, staffReachable, tokenSuffix, tripPushOf } from './push.rules'
import type { IPushResult, PushKind, PushScreen } from './push.rules'
import { pushText } from './push.texts'
import type { IPushParams } from './push.texts'
import { PUSH_SENDER } from './push.sender'
import type { IPushSender } from './push.sender'
import { WEB_PUSH_SENDER } from './web/web-push.sender'
import type { IWebPushSender } from './web/web-push.sender'
import { clientChatPath, messagePreview, staffChatPath, webEndpoint, webPushPayload, webSubscriptionOf, webTopic } from './web/web-push.rules'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export interface IPushMessage {
  kind: PushKind
  screen: PushScreen
  orderId: string | null
  params: IPushParams
  collapseId?: string
  clientId?: string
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
    @Inject(WEB_PUSH_SENDER) private readonly web: IWebPushSender,
  ) {}

  async register(userId: string, raw: unknown): Promise<void> {
    const device = deviceOf(raw)

    await this.devices.upsert({ userId, ...device, lastSeenAt: new Date() }, ['token'])
  }

  async unregister(userId: string, raw: unknown): Promise<void> {
    const token = deviceToken(raw)

    if (token) await this.devices.delete({ token, userId })
  }

  webKey(): string | null {
    return this.web.publicKey
  }

  async registerWeb(userId: string, raw: unknown): Promise<void> {
    const subscription = webSubscriptionOf(raw)

    await this.devices.upsert({
      userId,
      platform: 'web',
      token: subscription.endpoint,
      p256dh: subscription.p256dh,
      auth: subscription.auth,
      locale: subscription.locale,
      lastSeenAt: new Date(),
    }, ['token'])
  }

  async unregisterWeb(userId: string, raw: unknown): Promise<void> {
    const body = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
    const endpoint = webEndpoint(body.endpoint)

    if (endpoint) await this.devices.delete({ token: endpoint, userId })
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

  async clientMessage(clientId: string, body: string): Promise<void> {
    const client = await this.users.findOne({ where: { id: clientId } })

    if (!client || !pushReachable(client)) return

    const name = [client.firstName, client.lastName].filter(Boolean).join(' ').trim() || client.phoneNumber || client.email || ''
    const text = messagePreview(body)

    for (const userId of await this.staffFor(clientId)) {
      await this.toUser(userId, { kind: 'client_message', screen: 'chat', orderId: null, params: { name, text }, collapseId: `tm-chat-${clientId}`, clientId })
    }
  }

  async staffFor(clientId: string): Promise<string[]> {
    const leads = await this.leads.find({ where: { userId: clientId } })
    const orders = leads.length ? await this.orders.find({ where: { leadId: In(leads.map(lead => lead.id)) } }) : []
    const owners = [...new Set([...leads, ...orders].map(row => row.managerId).filter((id): id is string => Boolean(id)))]
    const reachable = owners.length ? (await this.users.find({ where: { id: In(owners) } })).filter(staffReachable).map(user => user.id) : []

    if (reachable.length) return reachable

    const managers = await this.users.find({ where: { role: In([UserRole.Manager, UserRole.Admin]), deletedAt: IsNull(), archivedAt: IsNull() } })

    return managers.filter(staffReachable).map(user => user.id)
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
    const devices = await this.withWebKeys(userId, await this.devices.find({ where: { userId } }))
    let sent = 0

    for (const device of devices) {
      if (device.platform === 'web' && !WEB_PUSH_KINDS.includes(message.kind)) continue
      if (device.platform !== 'web' && message.kind === 'client_message') continue

      const live = device.platform === 'web' ? this.web.live : this.sender.live

      if (!live) {
        this.logger.log(`push off: ${message.kind} not sent to ${device.platform === 'web' ? 'web ' : ''}…${tokenSuffix(device.token)} (user ${userId}${message.orderId ? `, order ${message.orderId}` : ''})`)
      }

      const result = await this.deliver(device, message)

      if (result.status === 'sent') sent += 1
      if (forgetsToken(result)) await this.devices.delete({ id: device.id })

      await this.record(userId, device.token, message, result)
    }

    return sent
  }

  private async withWebKeys(userId: string, devices: PushDeviceEntity[]): Promise<PushDeviceEntity[]> {
    if (!devices.some(device => device.platform === 'web')) return devices

    const keyed = await this.devices.find({
      where: { userId, platform: 'web' },
      select: { id: true, token: true, p256dh: true, auth: true },
    })
    const keys = new Map(keyed.map(device => [device.id, device]))

    return devices.map(device => (device.platform === 'web' ? { ...device, p256dh: keys.get(device.id)?.p256dh ?? null, auth: keys.get(device.id)?.auth ?? null } : device))
  }

  private async deliver(device: PushDeviceEntity, message: IPushMessage): Promise<IPushResult> {
    const locale = pushLocale(device.locale)
    const alert = pushText(message.kind, locale, message.params)

    if (device.platform !== 'web') return this.sender.send(device.token, pushPayload(alert, message.screen, message.orderId), message.collapseId)

    if (!device.p256dh || !device.auth) return { status: 'rejected', code: null, reason: 'Unregistered' }

    const url = message.kind === 'client_message' && message.clientId ? staffChatPath(locale, message.clientId) : clientChatPath(locale)

    return this.web.send(
      { endpoint: device.token, p256dh: device.p256dh, auth: device.auth },
      webPushPayload(alert, url, message.collapseId ?? CHAT_COLLAPSE_ID),
      webTopic(message.collapseId),
    )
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
