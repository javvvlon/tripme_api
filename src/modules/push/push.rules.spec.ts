import { describe, expect, it } from 'vitest'
import { BadRequestException } from '@nestjs/common'
import { UserRole } from '~/modules/auth/contracts/auth'
import { tashkentDay } from '~/modules/orders/order-flow'
import {
  apnsResult,
  deviceOf,
  deviceToken,
  forgetsToken,
  pushLocale,
  pushPayload,
  pushReachable,
  reminderDays,
  reminderKey,
  reminderWindow,
  remindersDue,
  remindersOpen,
  tokenSuffix,
  tripPushOf,
} from './push.rules'
import type { IReminderOrder } from './push.rules'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const TOKEN = 'a1b2c3d4'.repeat(8)

const ORDER_ID = '0f9a3c1e-5b7d-4e2a-9c8b-1d2e3f4a5b6c'

const order = (changes: Partial<IReminderOrder> = {}): IReminderOrder => ({
  id: ORDER_ID,
  status: 'confirmed',
  balanceDueDate: '2026-12-08',
  checkIn: '2026-12-20',
  legacyPaid: false,
  archivedAt: null,
  ...changes,
})

describe('device registration', () => {
  it('accepts an APNs hex token, lowercases it and defaults to iOS', () => {
    expect(deviceOf({ token: ` ${TOKEN.toUpperCase()} `, locale: 'uz' })).toEqual({ token: TOKEN, platform: 'ios', locale: 'uz' })
    expect(deviceOf({ token: TOKEN, platform: 'ios', locale: 'en' })).toEqual({ token: TOKEN, platform: 'ios', locale: 'en' })
  })

  it('reads the locale leniently and falls back to Russian', () => {
    expect(pushLocale('en-US')).toBe('en')
    expect(pushLocale('uz_Latn')).toBe('uz')
    expect(pushLocale('de')).toBe('ru')
    expect(pushLocale(undefined)).toBe('ru')
  })

  it('refuses anything that is not an iOS device token', () => {
    expect(() => deviceOf({ token: 'not-a-token' })).toThrow(BadRequestException)
    expect(() => deviceOf({ token: TOKEN.slice(0, 40) })).toThrow(BadRequestException)
    expect(() => deviceOf({ token: TOKEN, platform: 'android' })).toThrow(BadRequestException)
    expect(() => deviceOf(null)).toThrow(BadRequestException)
    expect(deviceToken('xyz')).toBeNull()
    expect(deviceToken(TOKEN.toUpperCase())).toBe(TOKEN)
  })

  it('keeps only the last eight characters of a token for the log', () => {
    expect(tokenSuffix(TOKEN)).toBe('a1b2c3d4')
  })
})

describe('push payload', () => {
  it('has exactly the shape the iOS app reads', () => {
    const payload = pushPayload({ title: 'Бронь подтверждена', body: 'Поездка по заказу ORD-2026-0042 подтверждена.' }, 'trip', ORDER_ID)

    expect(JSON.stringify(payload)).toBe(JSON.stringify({
      aps: { alert: { title: 'Бронь подтверждена', body: 'Поездка по заказу ORD-2026-0042 подтверждена.' }, sound: 'default' },
      tm: { screen: 'trip', order_id: ORDER_ID },
    }))
  })

  it('omits the order id when there is none', () => {
    const payload = pushPayload({ title: 'Новое сообщение', body: 'Менеджер написал вам в чат.' }, 'chat', null)

    expect(payload.tm).toEqual({ screen: 'chat' })
    expect('order_id' in payload.tm).toBe(false)
  })
})

describe('APNs answers', () => {
  it('reads the status and the reason', () => {
    expect(apnsResult(200, '')).toEqual({ status: 'sent', code: 200, reason: null })
    expect(apnsResult(400, '{"reason":"BadDeviceToken"}')).toEqual({ status: 'rejected', code: 400, reason: 'BadDeviceToken' })
    expect(apnsResult(410, '{"reason":"Unregistered","timestamp":1764500000000}')).toEqual({ status: 'rejected', code: 410, reason: 'Unregistered' })
    expect(apnsResult(502, '<html> bad gateway </html>')).toEqual({ status: 'rejected', code: 502, reason: '<html> bad gateway </html>' })
  })

  it('forgets a token only when Apple says it is dead', () => {
    expect(forgetsToken(apnsResult(410, '{"reason":"Unregistered"}'))).toBe(true)
    expect(forgetsToken(apnsResult(410, ''))).toBe(true)
    expect(forgetsToken(apnsResult(400, '{"reason":"BadDeviceToken"}'))).toBe(true)
    expect(forgetsToken(apnsResult(400, '{"reason":"BadTopic"}'))).toBe(false)
    expect(forgetsToken(apnsResult(403, '{"reason":"ExpiredProviderToken"}'))).toBe(false)
    expect(forgetsToken(apnsResult(429, '{"reason":"TooManyRequests"}'))).toBe(false)
    expect(forgetsToken(apnsResult(200, ''))).toBe(false)
    expect(forgetsToken({ status: 'error', code: null, reason: 'timed out' })).toBe(false)
    expect(forgetsToken({ status: 'off', code: null, reason: null })).toBe(false)
  })
})

describe('trip events', () => {
  it('pushes on confirmation and on issued documents only', () => {
    expect(tripPushOf('confirmed')).toBe('trip_confirmed')
    expect(tripPushOf('issued')).toBe('documents_ready')

    for (const status of ['draft', 'requested', 'travelling', 'completed', 'cancelled']) expect(tripPushOf(status)).toBeNull()
  })

  it('reaches only live client accounts', () => {
    const client = { role: UserRole.Client, deletedAt: null, archivedAt: null }

    expect(pushReachable(client)).toBe(true)
    expect(pushReachable({ ...client, deletedAt: new Date() })).toBe(false)
    expect(pushReachable({ ...client, archivedAt: new Date() })).toBe(false)
    expect(pushReachable({ ...client, role: UserRole.Agent })).toBe(false)
    expect(pushReachable(null)).toBe(false)
  })
})

describe('balance reminder thresholds', () => {
  it('fires exactly 7, 3 and 1 days before the due date', () => {
    expect(reminderDays('2026-12-08', '2026-12-01')).toBe(7)
    expect(reminderDays('2026-12-08', '2026-12-05')).toBe(3)
    expect(reminderDays('2026-12-08', '2026-12-07')).toBe(1)

    for (const today of ['2026-11-30', '2026-12-02', '2026-12-04', '2026-12-06', '2026-12-08', '2026-12-09']) {
      expect(reminderDays('2026-12-08', today), today).toBeNull()
    }
  })

  it('counts days across month and year ends', () => {
    expect(reminderDays('2027-01-03', '2026-12-27')).toBe(7)
    expect(reminderDays('2026-12-01', '2026-11-30')).toBe(1)
  })

  it('counts the day in Tashkent time', () => {
    expect(reminderDays('2026-12-08', tashkentDay(new Date('2026-12-01T18:59:00Z')))).toBe(7)
    expect(reminderDays('2026-12-08', tashkentDay(new Date('2026-12-01T19:00:00Z')))).toBeNull()
    expect(reminderDays('2026-12-08', tashkentDay(new Date('2026-11-30T19:00:00Z')))).toBe(7)
    expect(reminderDays('2026-12-08', tashkentDay(new Date('2026-11-30T18:59:00Z')))).toBeNull()
  })

  it('sends only between 10:00 and 21:00 in Tashkent', () => {
    expect(remindersOpen(new Date('2026-12-01T04:59:00Z'))).toBe(false)
    expect(remindersOpen(new Date('2026-12-01T05:00:00Z'))).toBe(true)
    expect(remindersOpen(new Date('2026-12-01T15:59:00Z'))).toBe(true)
    expect(remindersOpen(new Date('2026-12-01T16:00:00Z'))).toBe(false)
    expect(remindersOpen(new Date('2026-11-30T21:30:00Z'))).toBe(false)
  })

  it('asks the database for set dates and for check-ins 14 days later', () => {
    expect(reminderWindow('2026-12-01')).toEqual({
      dueDates: ['2026-12-08', '2026-12-04', '2026-12-02'],
      checkIns: ['2026-12-22', '2026-12-18', '2026-12-16'],
    })
  })
})

describe('balance reminders due today', () => {
  it('uses the manager date, or 14 days before departure', () => {
    expect(remindersDue([order()], '2026-12-01')).toEqual([{ orderId: ORDER_ID, due: '2026-12-08', days: 7, key: reminderKey(ORDER_ID, '2026-12-08', 7) }])
    expect(remindersDue([order({ balanceDueDate: null, checkIn: '2026-12-22' })], '2026-12-01')).toEqual([
      { orderId: ORDER_ID, due: '2026-12-08', days: 7, key: `balance:${ORDER_ID}:2026-12-08:7` },
    ])
    expect(remindersDue([order({ balanceDueDate: null, checkIn: null })], '2026-12-01')).toEqual([])
  })

  it('leaves drafts, closed, archived and legacy-paid orders alone', () => {
    for (const status of ['draft', 'travelling', 'completed', 'cancelled']) expect(remindersDue([order({ status })], '2026-12-01'), status).toEqual([])

    expect(remindersDue([order({ status: 'requested' })], '2026-12-01')).toHaveLength(1)
    expect(remindersDue([order({ status: 'issued' })], '2026-12-01')).toHaveLength(1)
    expect(remindersDue([order({ legacyPaid: true })], '2026-12-01')).toEqual([])
    expect(remindersDue([order({ archivedAt: new Date() })], '2026-12-01')).toEqual([])
  })

  it('never repeats a threshold, however often the clock ticks', () => {
    const claimed = new Set<string>()
    const sent: number[] = []

    for (let day = 0; day < 12; day++) {
      const today = new Date(Date.parse('2026-11-28T00:00:00Z') + day * 86_400_000).toISOString().slice(0, 10)

      for (let tick = 0; tick < 11; tick++) {
        for (const reminder of remindersDue([order()], today, claimed)) {
          claimed.add(reminder.key)
          sent.push(reminder.days)
        }
      }
    }

    expect(sent).toEqual([7, 3, 1])
  })

  it('reminds again only when the manager moves the due date', () => {
    const claimed = new Set([reminderKey(ORDER_ID, '2026-12-08', 7)])

    expect(remindersDue([order()], '2026-12-01', claimed)).toEqual([])
    expect(remindersDue([order({ balanceDueDate: '2026-12-15' })], '2026-12-08', claimed)).toEqual([
      { orderId: ORDER_ID, due: '2026-12-15', days: 7, key: reminderKey(ORDER_ID, '2026-12-15', 7) },
    ])
  })
})
