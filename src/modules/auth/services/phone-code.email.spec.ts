import { beforeEach, describe, expect, it } from 'vitest'
import { HttpException } from '@nestjs/common'
import { MemoryStore } from '~/shared/cache/cache.store'
import { DeliveryError } from '~/shared/messaging/messenger'
import type { IMessage } from '~/shared/messaging/messenger'
import type { ICodeRoute, IPhoneCode } from '~/modules/auth/repositories/verification.repository'
import { MAX_ATTEMPTS, hashCode } from '~/modules/auth/rules/phone-login.rules'
import { PhoneCodeService } from './phone-code.service'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const PHONE = '+998900001234'
const EMAIL = 'timur@example.uz'
const TARGET = 'signature-1'
const USER = 'u1'
const IP = '10.0.0.1'

class Codes {
  rows: IPhoneCode[] = []

  async issueFor(_purpose: string, _target: string, code: string, expiresAt: Date, _userId: string | null, route: ICodeRoute): Promise<void> {
    for (const row of this.rows) row.consumedAt ??= new Date()
    this.rows.push({ id: `c${this.rows.length + 1}`, codeHash: hashCode(code), expiresAt, consumedAt: null, attempts: 0, createdAt: new Date(), ...route })
  }

  async sendsFor(): Promise<Date[]> {
    return this.rows.map(row => row.createdAt)
  }

  async latestFor(): Promise<IPhoneCode | null> {
    return this.rows.at(-1) ?? null
  }

  async claimAttempt(id: string): Promise<number | null> {
    const row = this.rows.find(entry => entry.id === id)

    if (!row || row.consumedAt || row.attempts >= MAX_ATTEMPTS) return null

    return ++row.attempts
  }

  async consumeById(): Promise<boolean> {
    return true
  }
}

let codes: Codes
let sent: IMessage[]
let status: string | null
let emailOpen: boolean
let fails: 'sms' | 'email' | null
let service: PhoneCodeService

const codeIn = (message: IMessage | undefined): string => /(\d{6})/.exec(message?.text ?? '')?.[1] ?? ''
const params = { ref: 'ORD-2026-0341', amount: '11 978 000' }
const sms = () => service.send('sign', PHONE, 'sign_code', 'ru', IP, USER, { target: TARGET, params })
const mail = () => service.sendByEmail({ purpose: 'sign', email: EMAIL, kind: 'sign_code', locale: 'ru', ip: IP, userId: USER, target: TARGET, params })
const fallback = () => service.fallback({ purpose: 'sign', phone: PHONE, kind: 'sign_code', userId: USER, target: TARGET })

const refusal = async (promise: Promise<unknown>) => {
  const error = await promise.then(() => null, (caught: unknown) => caught)

  expect(error).toBeInstanceOf(HttpException)

  return (error as HttpException).getResponse() as { code: string, reason?: string }
}

beforeEach(() => {
  codes = new Codes()
  sent = []
  status = null
  emailOpen = true
  fails = null
  service = new PhoneCodeService(
    codes as never,
    {
      available: channel => channel === 'sms' || emailOpen,
      send: async (message: IMessage) => {
        if (fails === message.channel) throw new DeliveryError('down', message.channel)
        sent.push(message)
      },
    },
    { store: new MemoryStore() } as never,
    { lastStatus: async () => status } as never,
  )
})

describe('the email code for signing', () => {
  it('names the order and the amount and replaces the SMS code at once', async () => {
    await sms()
    const texted = codeIn(sent[0])

    await expect(mail()).resolves.toMatchObject({ resend_in: 60, length: 6 })

    expect(sent[1]).toMatchObject({ channel: 'email', to: EMAIL, subject: 'Код для подписи заказа ORD-2026-0341' })
    expect(sent[1].text).toContain('ORD-2026-0341')
    expect(sent[1].text).toContain('11 978 000 сум')

    if (texted !== codeIn(sent[1])) expect((await refusal(service.checkSent('sign', TARGET, texted, IP, USER))).code).toBe('invalid_code')

    await expect(service.checkSent('sign', TARGET, codeIn(sent[1]), IP, USER)).resolves.toEqual({ id: 'c2', channel: 'email', address: EMAIL })
  })

  it('tells which way the accepted code came', async () => {
    await sms()

    await expect(service.checkSent('sign', TARGET, codeIn(sent[0]), IP, USER)).resolves.toEqual({ id: 'c1', channel: 'sms', address: PHONE })
  })

  it('waits a minute between letters and shares the hourly limit with SMS', async () => {
    await sms()
    await mail()

    expect(await refusal(mail())).toMatchObject({ code: 'too_many_requests', reason: 'cooldown' })

    for (const row of codes.rows) row.createdAt = new Date(Date.now() - 5 * 60 * 1000)
    codes.rows.push(...[1, 2, 3].map(minute => ({ ...codes.rows[0], id: `x${minute}`, createdAt: new Date(Date.now() - (5 - minute) * 60 * 1000) })))

    expect(await refusal(mail())).toMatchObject({ reason: 'hourly' })
  })

  it('does not lift the lock after five wrong codes', async () => {
    await sms()
    codes.rows[0].attempts = MAX_ATTEMPTS

    expect(await refusal(mail())).toMatchObject({ reason: 'locked' })
  })

  it('says so when the letter cannot go, and keeps the SMS code working', async () => {
    await sms()
    fails = 'email'
    expect((await refusal(mail())).code).toBe('email_unavailable')

    await expect(service.checkSent('sign', TARGET, codeIn(sent[0]), IP, USER)).resolves.toMatchObject({ channel: 'sms' })

    emailOpen = false
    expect((await refusal(mail())).code).toBe('email_unavailable')
  })
})

describe('whether the email code may be asked for', () => {
  it('follows the delivery report of the last SMS', async () => {
    expect(await fallback()).toEqual({ sms: 'none', ready: false, wait: null })

    await sms()
    expect(await fallback()).toMatchObject({ sms: 'waiting', ready: false })

    codes.rows[0].createdAt = new Date(Date.now() - 31_000)
    expect(await fallback()).toMatchObject({ sms: 'waiting', ready: true })

    status = 'delivered'
    expect(await fallback()).toMatchObject({ sms: 'delivered', ready: false })

    status = 'undelivered'
    expect(await fallback()).toMatchObject({ sms: 'failed', ready: true })
  })

  it('opens when the SMS could not be sent at all, and stays open after the first letter', async () => {
    fails = 'sms'
    expect((await refusal(sms())).code).toBe('sms_unavailable')
    status = 'failed'
    expect(await fallback()).toMatchObject({ sms: 'failed', ready: true })

    await mail()
    status = 'delivered'
    expect(await fallback()).toMatchObject({ ready: true })
  })
})
