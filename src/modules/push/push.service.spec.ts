import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BadRequestException, Logger } from '@nestjs/common'
import { UserRole } from '~/modules/auth/contracts/auth'
import { OffPushSender } from './push.sender'
import type { IPushSender } from './push.sender'
import { OffWebPushSender } from './web/web-push.sender'
import type { IWebPushSender } from './web/web-push.sender'
import type { IWebPushPayload, IWebSubscription } from './web/web-push.rules'
import type { IPushPayload, IPushResult } from './push.rules'
import { PushService } from './push.service'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
interface IDeviceRow {
  id: string
  userId: string
  platform: string
  token: string
  locale: string
  [key: string]: unknown
}

const CLIENT = 'c1000000-0000-4000-8000-000000000001'
const OTHER = 'c2000000-0000-4000-8000-000000000002'
const STAFF = 'a1000000-0000-4000-8000-000000000003'
const ORDER = 'o1000000-0000-4000-8000-000000000004'
const LEAD = 'l1000000-0000-4000-8000-000000000005'
const RU_TOKEN = 'aa'.repeat(32)
const UZ_TOKEN = 'bb'.repeat(32)

class Devices {
  rows: IDeviceRow[] = []
  upserts: Array<[Record<string, unknown>, string[]]> = []

  async find({ where, select }: { where: { userId: string, platform?: string }, select?: Record<string, boolean> }): Promise<IDeviceRow[]> {
    const rows = this.rows.filter(row => row.userId === where.userId && (!where.platform || row.platform === where.platform))

    return rows.map(({ p256dh, auth, ...row }) => (select?.p256dh ? { ...row, p256dh, auth } : row) as IDeviceRow)
  }

  async countBy(where: { userId: string }): Promise<number> {
    return this.rows.filter(row => row.userId === where.userId).length
  }

  async delete(criteria: Record<string, string>): Promise<{ affected: number }> {
    const before = this.rows.length

    this.rows = this.rows.filter(row => !Object.entries(criteria).every(([key, value]) => row[key] === value))

    return { affected: before - this.rows.length }
  }

  async upsert(values: IDeviceRow, paths: string[]): Promise<void> {
    this.upserts.push([values, paths])

    const existing = this.rows.find(row => row.token === values.token)

    if (existing) Object.assign(existing, values)
    else this.rows.push({ ...values, id: `d${this.rows.length + 1}` })
  }
}

class Sends {
  rows: Array<Record<string, unknown>> = []

  async insert(row: Record<string, unknown>): Promise<void> {
    this.rows.push(row)
  }
}

class Sender implements IPushSender {
  readonly live = true
  calls: Array<{ token: string, payload: IPushPayload, collapseId?: string }> = []
  replies: Record<string, IPushResult> = {}

  async send(token: string, payload: IPushPayload, collapseId?: string): Promise<IPushResult> {
    this.calls.push({ token, payload, collapseId })

    return this.replies[token] ?? { status: 'sent', code: 200, reason: null }
  }
}

class WebSender implements IWebPushSender {
  readonly live = true
  readonly publicKey = 'BPUBLIC'
  calls: Array<{ subscription: IWebSubscription, payload: IWebPushPayload, topic?: string }> = []
  replies: Record<string, IPushResult> = {}

  async send(subscription: IWebSubscription, payload: IWebPushPayload, topic?: string): Promise<IPushResult> {
    this.calls.push({ subscription, payload, topic })

    return this.replies[subscription.endpoint] ?? { status: 'sent', code: 201, reason: null }
  }
}

interface IOperator { _type: string, _value?: unknown }

const matches = (row: Record<string, unknown>, where: Record<string, unknown>): boolean =>
  Object.entries(where).every(([key, expected]) => {
    const operator = expected as IOperator | null

    if (operator && typeof operator === 'object' && '_type' in operator) {
      if (operator._type === 'in') return (operator._value as unknown[]).includes(row[key])
      if (operator._type === 'isNull') return row[key] === null || row[key] === undefined
    }

    return row[key] === expected
  })

const table = <T extends { id: string }>(rows: T[]) => ({
  findOne: async ({ where }: { where: { id: string } }) => rows.find(row => row.id === where.id) ?? null,
  find: async ({ where }: { where: Record<string, unknown> }) => rows.filter(row => matches(row as unknown as Record<string, unknown>, where)),
})

const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/abc123:APA91b-xyz'
const STAFF_ENDPOINT = 'https://fcm.googleapis.com/fcm/send/staff-1'
const BOSS_ENDPOINT = 'https://updates.push.services.mozilla.com/wpush/v2/boss'
const P256DH = Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 7)]).toString('base64url')
const AUTH = Buffer.alloc(16, 9).toString('base64url')
const BOSS = 'a2000000-0000-4000-8000-000000000006'

function setup(sender: IPushSender = new Sender(), web: IWebPushSender = new OffWebPushSender()) {
  const devices = new Devices()
  const sends = new Sends()
  const users = [
    { id: CLIENT, role: UserRole.Client, deletedAt: null as Date | null, archivedAt: null as Date | null },
    { id: OTHER, role: UserRole.Client, deletedAt: null, archivedAt: null },
    { id: STAFF, role: UserRole.Agent, deletedAt: null, archivedAt: null },
    { id: BOSS, role: UserRole.Manager, deletedAt: null, archivedAt: null },
  ]
  const leads = [{ id: LEAD, userId: CLIENT as string | null, archivedAt: null as Date | null, managerId: null as string | null }]
  const orders = [{ id: ORDER, leadId: LEAD, orderNo: '42', createdAt: new Date('2026-11-20T10:00:00Z'), country: 'Турция', archivedAt: null as Date | null, managerId: null as string | null }]

  devices.rows.push(
    { id: 'd-ru', userId: CLIENT, platform: 'ios', token: RU_TOKEN, locale: 'ru' },
    { id: 'd-uz', userId: CLIENT, platform: 'ios', token: UZ_TOKEN, locale: 'uz' },
  )

  const service = new PushService(devices as never, sends as never, table(orders) as never, table(leads) as never, table(users) as never, sender, web)

  return { service, devices, sends, users, leads, orders }
}

describe('device endpoints', () => {
  it('upserts by token so a phone follows whoever signed in last', async () => {
    const { service, devices } = setup()

    await service.register(OTHER, { token: RU_TOKEN.toUpperCase(), platform: 'ios', locale: 'en-GB' })

    expect(devices.upserts[0]![1]).toEqual(['token'])
    expect(devices.upserts[0]![0]).toMatchObject({ userId: OTHER, token: RU_TOKEN, platform: 'ios', locale: 'en' })
    expect(devices.upserts[0]![0].lastSeenAt).toBeInstanceOf(Date)
    expect(devices.rows.filter(row => row.token === RU_TOKEN)).toEqual([expect.objectContaining({ userId: OTHER, locale: 'en' })])
  })

  it('rejects a malformed token', async () => {
    const { service } = setup()

    await expect(service.register(CLIENT, { token: 'abc' })).rejects.toBeInstanceOf(BadRequestException)
  })

  it('removes only the signed-in user\'s token, and every token when the account goes', async () => {
    const { service, devices } = setup()

    await service.unregister(OTHER, RU_TOKEN)
    expect(devices.rows).toHaveLength(2)

    await service.unregister(CLIENT, RU_TOKEN.toUpperCase())
    expect(devices.rows.map(row => row.id)).toEqual(['d-uz'])

    await service.unregister(CLIENT, 'junk')
    await service.forget(CLIENT)
    expect(devices.rows).toEqual([])
  })
})

describe('sending', () => {
  let logs: string[]

  beforeEach(() => {
    logs = []
    vi.spyOn(Logger.prototype, 'log').mockImplementation((message: unknown) => { logs.push(String(message)) })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('logs one line per would-be push and sends nothing while switched off', async () => {
    const { service, sends, devices } = setup(new OffPushSender())

    await service.orderEvent({ type: 'status', orderId: ORDER, to: 'confirmed' })

    expect(logs).toEqual([
      `push off: trip_confirmed not sent to …${RU_TOKEN.slice(-8)} (user ${CLIENT}, order ${ORDER})`,
      `push off: trip_confirmed not sent to …${UZ_TOKEN.slice(-8)} (user ${CLIENT}, order ${ORDER})`,
    ])
    expect(sends.rows.map(row => row.status)).toEqual(['off', 'off'])
    expect(devices.rows).toHaveLength(2)
  })

  it('writes each device in its own language and points the trip screen at the order', async () => {
    const sender = new Sender()
    const { service } = setup(sender)

    await service.orderEvent({ type: 'status', orderId: ORDER, to: 'confirmed' })

    expect(sender.calls.map(call => call.payload)).toEqual([
      {
        aps: { alert: { title: 'Бронь подтверждена', body: 'Поездка по заказу ORD-2026-0042 подтверждена. Детали на странице поездки.' }, sound: 'default' },
        tm: { screen: 'trip', order_id: ORDER },
      },
      {
        aps: { alert: { title: 'Bron tasdiqlandi', body: 'ORD-2026-0042 buyurtma boʻyicha sayohat tasdiqlandi. Tafsilotlar sayohat sahifasida.' }, sound: 'default' },
        tm: { screen: 'trip', order_id: ORDER },
      },
    ])
    expect(logs).toEqual([])
  })

  it('pushes documents when the order is issued, and nothing for other moves', async () => {
    const sender = new Sender()
    const { service } = setup(sender)

    await service.orderEvent({ type: 'status', orderId: ORDER, to: 'requested' })
    await service.orderEvent({ type: 'issued', orderId: ORDER, itemId: 'item' })
    await service.orderEvent({ type: 'payment', orderId: ORDER, paymentId: 'payment-1', amountUzs: 1000, method: 'cash', paidAt: '2026-12-10', at: '2026-12-10T09:00:00.000Z', balanceUzs: 0, receiptUrl: null })
    expect(sender.calls).toEqual([])

    await service.orderEvent({ type: 'status', orderId: ORDER, to: 'issued' })
    expect(sender.calls[0]!.payload.aps.alert.title).toBe('Документы поездки готовы')
  })

  it('skips archived orders and leads, and deleted or archived accounts', async () => {
    const sender = new Sender()
    const { service, users, leads, orders } = setup(sender)
    const confirmed = { type: 'status' as const, orderId: ORDER, to: 'confirmed' }

    orders[0]!.archivedAt = new Date()
    await service.orderEvent(confirmed)
    orders[0]!.archivedAt = null

    leads[0]!.archivedAt = new Date()
    await service.orderEvent(confirmed)
    leads[0]!.archivedAt = null

    users[0]!.deletedAt = new Date()
    await service.orderEvent(confirmed)
    await service.staffMessage(CLIENT)
    users[0]!.deletedAt = null

    users[0]!.archivedAt = new Date()
    await service.orderEvent(confirmed)
    users[0]!.archivedAt = null

    leads[0]!.userId = null
    await service.orderEvent(confirmed)

    await service.staffMessage(STAFF)

    expect(sender.calls).toEqual([])
  })

  it('opens the chat without an order and collapses repeated chat pushes', async () => {
    const sender = new Sender()
    const { service } = setup(sender)

    await service.staffMessage(CLIENT)

    expect(sender.calls[0]).toEqual({
      token: RU_TOKEN,
      payload: { aps: { alert: { title: 'Новое сообщение', body: 'Менеджер написал вам в чат.' }, sound: 'default' }, tm: { screen: 'chat' } },
      collapseId: 'tm-chat',
    })
  })

  it('forgets a token Apple rejects as dead and logs only its tail', async () => {
    const sender = new Sender()
    const { service, devices, sends } = setup(sender)

    sender.replies[RU_TOKEN] = { status: 'rejected', code: 410, reason: 'Unregistered' }
    sender.replies[UZ_TOKEN] = { status: 'rejected', code: 429, reason: 'TooManyRequests' }

    expect(await service.toUser(CLIENT, { kind: 'new_message', screen: 'chat', orderId: null, params: {} })).toBe(0)
    expect(devices.rows.map(row => row.id)).toEqual(['d-uz'])
    expect(sends.rows).toEqual([
      { userId: CLIENT, tokenSuffix: RU_TOKEN.slice(-8), kind: 'new_message', orderId: null, status: 'rejected', reason: 'Unregistered' },
      { userId: CLIENT, tokenSuffix: UZ_TOKEN.slice(-8), kind: 'new_message', orderId: null, status: 'rejected', reason: 'TooManyRequests' },
    ])
    expect(JSON.stringify(sends.rows)).not.toContain(RU_TOKEN)
  })
})

describe('web push', () => {
  const client = { id: CLIENT, role: UserRole.Client, deletedAt: null, archivedAt: null, firstName: 'Дилноза', lastName: 'Каримова', phoneNumber: '+998901234567', email: null }

  function webSetup() {
    const sender = new Sender()
    const web = new WebSender()
    const context = setup(sender, web)

    Object.assign(context.users[0]!, client)
    context.devices.rows.push(
      { id: 'w-client', userId: CLIENT, platform: 'web', token: ENDPOINT, locale: 'uz', p256dh: P256DH, auth: AUTH },
      { id: 'w-staff', userId: STAFF, platform: 'web', token: STAFF_ENDPOINT, locale: 'ru', p256dh: P256DH, auth: AUTH },
      { id: 'w-boss', userId: BOSS, platform: 'web', token: BOSS_ENDPOINT, locale: 'en', p256dh: P256DH, auth: AUTH },
    )

    return { ...context, sender, web }
  }

  it('stores a browser subscription by endpoint and hands out the public key', async () => {
    const { service, devices, web } = webSetup()

    await service.registerWeb(OTHER, { endpoint: ENDPOINT, keys: { p256dh: P256DH, auth: AUTH }, locale: 'en-US' })

    expect(devices.upserts.at(-1)).toEqual([
      expect.objectContaining({ userId: OTHER, platform: 'web', token: ENDPOINT, p256dh: P256DH, auth: AUTH, locale: 'en' }),
      ['token'],
    ])
    expect(service.webKey()).toBe(web.publicKey)
  })

  it('refuses endpoints outside the browser push services and broken keys', async () => {
    const { service } = webSetup()
    const keys = { p256dh: P256DH, auth: AUTH }

    for (const endpoint of ['https://evil.example/collect', 'http://fcm.googleapis.com/fcm/send/x', 'https://fcm.googleapis.com.evil.example/x', 'https://user:pw@fcm.googleapis.com/x', 'https://localhost/x']) {
      await expect(service.registerWeb(CLIENT, { endpoint, keys })).rejects.toBeInstanceOf(BadRequestException)
    }

    await expect(service.registerWeb(CLIENT, { endpoint: ENDPOINT, keys: { p256dh: AUTH, auth: AUTH } })).rejects.toBeInstanceOf(BadRequestException)
    await expect(service.registerWeb(CLIENT, { endpoint: ENDPOINT })).rejects.toBeInstanceOf(BadRequestException)
  })

  it('removes a subscription only for its own user', async () => {
    const { service, devices } = webSetup()

    await service.unregisterWeb(OTHER, { endpoint: ENDPOINT })
    expect(devices.rows.some(row => row.id === 'w-client')).toBe(true)

    await service.unregisterWeb(CLIENT, { endpoint: ENDPOINT })
    expect(devices.rows.some(row => row.id === 'w-client')).toBe(false)
  })

  it('tells the client in the browser that the manager wrote, and keeps trip pushes on the phone', async () => {
    const { service, sender, web } = webSetup()

    await service.staffMessage(CLIENT)

    expect(web.calls).toEqual([{
      subscription: { endpoint: ENDPOINT, p256dh: P256DH, auth: AUTH },
      payload: { title: 'Yangi xabar', body: 'Menejer sizga chatda yozdi.', url: '/uz/account/messages', tag: 'tm-chat' },
      topic: 'tm-chat',
    }])
    expect(sender.calls).toHaveLength(2)

    await service.orderEvent({ type: 'status', orderId: ORDER, to: 'confirmed' })
    expect(web.calls).toHaveLength(1)
  })

  it('sends a client message to the agent who owns the client, with the text and a link to the thread', async () => {
    const { service, web, sender, leads } = webSetup()

    leads[0]!.managerId = STAFF

    await service.clientMessage(CLIENT, '  Здравствуйте!\n\nМожно перенести вылет на 14-е?  ')

    expect(web.calls).toEqual([{
      subscription: { endpoint: STAFF_ENDPOINT, p256dh: P256DH, auth: AUTH },
      payload: {
        title: 'Дилноза Каримова',
        body: 'Здравствуйте! Можно перенести вылет на 14-е?',
        url: `/ru/app/messages?client=${CLIENT}`,
        tag: `tm-chat-${CLIENT}`,
      },
      topic: undefined,
    }])
    expect(sender.calls).toEqual([])
  })

  it('falls back to managers when nobody owns the client, and to managers when the owner left', async () => {
    const { service, web, users, orders } = webSetup()

    await service.clientMessage(CLIENT, 'Добрый день')
    expect(web.calls.map(call => call.subscription.endpoint)).toEqual([BOSS_ENDPOINT])
    expect(web.calls[0]!.payload.url).toBe(`/en/app/messages?client=${CLIENT}`)

    orders[0]!.managerId = STAFF
    users[2]!.archivedAt = new Date()
    await service.clientMessage(CLIENT, 'Ещё вопрос')
    expect(web.calls.map(call => call.subscription.endpoint)).toEqual([BOSS_ENDPOINT, BOSS_ENDPOINT])
  })

  it('shortens long messages and says who wrote when the name is missing', async () => {
    const { service, web, users, leads } = webSetup()

    leads[0]!.managerId = STAFF
    Object.assign(users[0]!, { firstName: '', lastName: '' })

    await service.clientMessage(CLIENT, 'а'.repeat(400))

    expect(web.calls[0]!.payload.title).toBe('+998901234567')
    expect(web.calls[0]!.payload.body).toHaveLength(140)
    expect(web.calls[0]!.payload.body.endsWith('…')).toBe(true)
  })

  it('ignores messages from accounts that are not reachable clients', async () => {
    const { service, web } = webSetup()

    await service.clientMessage(STAFF, 'test')

    expect(web.calls).toEqual([])
  })

  it('forgets a browser subscription the push service reports as gone', async () => {
    const { service, web, devices, sends } = webSetup()

    web.replies[ENDPOINT] = { status: 'rejected', code: 410, reason: 'Unregistered' }

    await service.staffMessage(CLIENT)

    expect(devices.rows.some(row => row.id === 'w-client')).toBe(false)
    expect(sends.rows.at(-1)).toEqual({ userId: CLIENT, tokenSuffix: ENDPOINT.slice(-8), kind: 'new_message', orderId: null, status: 'rejected', reason: 'Unregistered' })
  })
})
