import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BadRequestException, Logger } from '@nestjs/common'
import { UserRole } from '~/modules/auth/contracts/auth'
import { OffPushSender } from './push.sender'
import type { IPushSender } from './push.sender'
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

  async find({ where }: { where: { userId: string } }): Promise<IDeviceRow[]> {
    return this.rows.filter(row => row.userId === where.userId)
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

const table = <T extends { id: string }>(rows: T[]) => ({
  findOne: async ({ where }: { where: { id: string } }) => rows.find(row => row.id === where.id) ?? null,
})

function setup(sender: IPushSender = new Sender()) {
  const devices = new Devices()
  const sends = new Sends()
  const users = [
    { id: CLIENT, role: UserRole.Client, deletedAt: null as Date | null, archivedAt: null as Date | null },
    { id: OTHER, role: UserRole.Client, deletedAt: null, archivedAt: null },
    { id: STAFF, role: UserRole.Agent, deletedAt: null, archivedAt: null },
  ]
  const leads = [{ id: LEAD, userId: CLIENT as string | null, archivedAt: null as Date | null }]
  const orders = [{ id: ORDER, leadId: LEAD, orderNo: '42', createdAt: new Date('2026-11-20T10:00:00Z'), country: 'Турция', archivedAt: null as Date | null }]

  devices.rows.push(
    { id: 'd-ru', userId: CLIENT, platform: 'ios', token: RU_TOKEN, locale: 'ru' },
    { id: 'd-uz', userId: CLIENT, platform: 'ios', token: UZ_TOKEN, locale: 'uz' },
  )

  const service = new PushService(devices as never, sends as never, table(orders) as never, table(leads) as never, table(users) as never, sender)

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
        aps: { alert: { title: 'Bron tasdiqlandi', body: 'ORD-2026-0042 buyurtma bo‘yicha sayohat tasdiqlandi. Tafsilotlar sayohat sahifasida.' }, sound: 'default' },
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
    await service.orderEvent({ type: 'payment', orderId: ORDER, amountUzs: 1000 })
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
