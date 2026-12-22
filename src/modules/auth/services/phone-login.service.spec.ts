import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { HttpException } from '@nestjs/common'
import { MemoryStore } from '~/shared/cache/cache.store'
import { UserRole } from '~/modules/auth/contracts/auth'
import { User } from '~/modules/auth/models/User'
import { hashCode, LOCKOUT_MS, MAX_ATTEMPTS } from '~/modules/auth/rules/phone-login.rules'
import type { IPhoneMatch } from '~/modules/auth/rules/phone-login.rules'
import type { IPhoneCode, PhoneCodePurpose } from '~/modules/auth/repositories/verification.repository'
import { DeliveryError } from '~/shared/messaging/messenger'
import type { IMessage } from '~/shared/messaging/messenger'
import type { ISmsRecords } from '~/shared/messaging/sms.records'
import { PhoneLoginService } from './phone-login.service'
import { PhoneCodeService } from './phone-code.service'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const PHONE = '+998900001234'

interface IStoredRow extends IPhoneCode {
  purpose: PhoneCodePurpose
  target: string
  createdAt: Date
}

interface IPerson extends IPhoneMatch {
  firstName: string
}

class Codes {
  rows: IStoredRow[] = []

  async issueFor(purpose: PhoneCodePurpose, target: string, code: string, expiresAt: Date): Promise<void> {
    for (const row of this.rows) if (row.purpose === purpose && row.target === target && !row.consumedAt) row.consumedAt = new Date()

    this.rows.push({ id: `c${this.rows.length + 1}`, purpose, target, codeHash: hashCode(code), expiresAt, consumedAt: null, attempts: 0, createdAt: new Date(), channel: 'sms', address: target })
  }

  async sendsFor(purpose: PhoneCodePurpose, target: string, since: Date): Promise<Date[]> {
    return this.rows.filter(row => row.purpose === purpose && row.target === target && row.createdAt > since).map(row => row.createdAt)
  }

  async latestFor(purpose: PhoneCodePurpose, target: string): Promise<IPhoneCode | null> {
    const row = this.rows.filter(entry => entry.purpose === purpose && entry.target === target).at(-1)

    return row ? { ...row } : null
  }

  async claimAttempt(id: string): Promise<number | null> {
    const row = this.rows.find(entry => entry.id === id)

    if (!row || row.consumedAt || row.expiresAt <= new Date() || row.attempts >= MAX_ATTEMPTS) return null

    row.attempts += 1

    return row.attempts
  }

  async consumeById(id: string): Promise<boolean> {
    const row = this.rows.find(entry => entry.id === id)

    if (!row || row.consumedAt) return false

    row.consumedAt = new Date()

    return true
  }
}

class Users {
  people: IPerson[] = []
  confirmed: string[] = []
  consents: string[] = []

  async updateProfile(id: string, changes: { firstName?: string }): Promise<void> {
    const person = this.people.find(entry => entry.id === id)

    if (person && changes.firstName !== undefined) person.firstName = changes.firstName
  }

  async recordConsent(id: string): Promise<void> {
    this.consents.push(id)
  }

  async findByPhoneKey(): Promise<IPhoneMatch[]> {
    return this.people
  }

  async createPhoneClient(phone: string): Promise<User> {
    const person: IPerson = { id: `u${this.people.length + 1}`, role: UserRole.Client, phoneVerified: true, archived: false, createdAt: new Date(), firstName: '' }

    this.people.push(person)

    return this.model(person, phone)
  }

  async confirmPhone(id: string): Promise<void> {
    this.confirmed.push(id)
  }

  async findById(id: string): Promise<User | null> {
    const person = this.people.find(entry => entry.id === id)

    return person ? this.model(person, PHONE) : null
  }

  private model(person: IPerson, phone: string): User {
    return User.fromRaw({
      id: person.id,
      email: null,
      passwordHash: null,
      firstName: person.firstName,
      lastName: '',
      phoneNumber: phone,
      role: person.role,
      isVerified: false,
      phoneVerifiedAt: person.phoneVerified ? new Date() : null,
      archivedAt: null,
      deletedAt: null,
      createdAt: person.createdAt,
    })
  }
}

let codes: Codes
let users: Users
let sent: IMessage[]
let linked: Array<[string, string]>
let smsOpen: boolean
let smsFails: boolean
let smsDelay: number
let deliveryStatus: string | null
let service: PhoneLoginService

const lastCode = (): string => /(\d{6})/.exec(sent.at(-1)?.text ?? '')?.[1] ?? ''

async function failure(promise: Promise<unknown>): Promise<{ status: number, body: Record<string, unknown> }> {
  try {
    await promise
  }
  catch (error) {
    if (error instanceof HttpException) return { status: error.getStatus(), body: error.getResponse() as Record<string, unknown> }
    throw error
  }

  throw new Error('expected a failure')
}

const verify = (code: string, consent = false, ip = '10.0.0.1') => service.verify({ phone: PHONE, code, consent }, {}, ip)

let phoneCodes: PhoneCodeService

function build(): void {
  phoneCodes = new PhoneCodeService(
    codes as never,
    {
      available: () => smsOpen,
      send: async (message: IMessage) => {
        if (smsDelay) await new Promise(resolve => setTimeout(resolve, smsDelay))
        if (smsFails) throw new DeliveryError('HTTP 500', 'sms')
        sent.push(message)
      },
    },
    { store: new MemoryStore() } as never,
    { lastStatus: async () => deliveryStatus } as unknown as ISmsRecords,
  )

  service = new PhoneLoginService(
    users as never,
    phoneCodes,
    { issue: async () => ({ access_token: 'access', refresh_token: 'refresh' }) } as never,
    { phoneConfirmed: async (userId: string, phone: string) => { linked.push([userId, phone]) } } as never,
  )
}

beforeEach(() => {
  codes = new Codes()
  users = new Users()
  sent = []
  linked = []
  smsOpen = true
  smsFails = false
  smsDelay = 0
  deliveryStatus = null
  build()
})

afterEach(() => {
  delete process.env.PHONE_TEST_NUMBERS
  delete process.env.PHONE_TEST_CODE
})

describe('sending a sign-in code', () => {
  it('texts a six-digit code that names only TripMe', async () => {
    expect(await service.send(PHONE, 'ru', '10.0.0.1')).toEqual({ sent: true, resend_in: 60, expires_in: 300, length: 6 })
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ channel: 'sms', to: PHONE })
    expect(sent[0].text).toMatch(/^Код для входа в приложение TripMe: \d{6}\. Никому его не сообщайте\.$/)
    expect(sent[0].kind).toBe('login_code')
    expect(codes.rows[0].codeHash).not.toContain(lastCode())
  })

  it('answers the same whether or not the number has an account', async () => {
    const unknown = await service.send(PHONE, 'ru', '10.0.0.1')

    users.people.push({ id: 'a', role: UserRole.Client, phoneVerified: true, archived: false, createdAt: new Date(), firstName: 'Aziz' })

    expect(await service.send('+998900009999', 'ru', '10.0.0.1')).toEqual(unknown)
  })

  it('makes the next code wait a minute and says how long', async () => {
    await service.send(PHONE, 'ru', '10.0.0.1')

    const { status, body } = await failure(service.send(PHONE, 'ru', '10.0.0.1'))

    expect(status).toBe(429)
    expect(body.retry_after).toBeGreaterThan(55)
    expect(String(body.message)).toMatch(/^Слишком много запросов кода/)
    expect(sent).toHaveLength(1)
  })

  it('limits one address across many numbers', async () => {
    for (let index = 0; index < 30; index++) await service.send(`+9989000${String(index).padStart(5, '0')}`, 'ru', '10.0.0.7')

    const { status, body } = await failure(service.send('+998909999999', 'ru', '10.0.0.7'))

    expect(status).toBe(429)
    expect(body.code).toBe('too_many_requests')
    expect((await service.send('+998909999999', 'ru', '10.0.0.8')).sent).toBe(true)
  })

  it('answers 503 when the SMS provider fails, and keeps the cooldown free for a retry', async () => {
    smsFails = true

    const { status, body } = await failure(service.send(PHONE, 'ru', '10.0.0.1'))

    expect(status).toBe(503)
    expect(body.code).toBe('sms_unavailable')
    expect(codes.rows).toHaveLength(0)

    smsFails = false

    expect((await service.send(PHONE, 'ru', '10.0.0.1')).sent).toBe(true)
    expect(codes.rows).toHaveLength(1)
  })

  it('keeps the previous code working when a resend fails', async () => {
    await service.send(PHONE, 'ru', '10.0.0.1')

    const first = lastCode()

    codes.rows[0].createdAt = new Date(Date.now() - 120_000)
    smsFails = true
    await failure(service.send(PHONE, 'ru', '10.0.0.1'))

    expect((await verify(first, true)).is_new).toBe(true)
  })

  it('is closed while there is no SMS channel', async () => {
    smsOpen = false

    expect((await failure(service.send(PHONE, 'ru', '10.0.0.1'))).status).toBe(503)
    expect((await failure(verify('123456'))).status).toBe(503)
  })
})

describe('verifying a sign-in code', () => {
  it('creates a client for a new number once consent is given and links its leads', async () => {
    await service.send(PHONE, 'ru', '10.0.0.1')

    expect(await verify(lastCode(), true)).toEqual({ access_token: 'access', refresh_token: 'refresh', is_new: true })
    expect(users.people).toHaveLength(1)
    expect(linked).toEqual([['u1', '998900001234']])
  })

  it('keeps the code alive when consent is missing, so the same code works after consent', async () => {
    await service.send(PHONE, 'ru', '10.0.0.1')

    const code = lastCode()
    const { status, body } = await failure(verify(code, false))

    expect(status).toBe(400)
    expect(body.code).toBe('consent_required')
    expect(users.people).toHaveLength(0)
    expect((await verify(code, true)).is_new).toBe(true)
  })

  it('signs in a client who only typed the number and confirms it', async () => {
    users.people.push({ id: 'a', role: UserRole.Client, phoneVerified: false, archived: false, createdAt: new Date(), firstName: 'Aziz' })
    await service.send(PHONE, 'ru', '10.0.0.1')

    expect((await verify(lastCode())).is_new).toBe(false)
    expect(users.confirmed).toEqual(['a'])
    expect(linked).toEqual([['a', '998900001234']])
  })

  it('calls a nameless account new so the app asks for the name', async () => {
    users.people.push({ id: 'a', role: UserRole.Client, phoneVerified: true, archived: false, createdAt: new Date(), firstName: '' })
    await service.send(PHONE, 'ru', '10.0.0.1')

    expect((await verify(lastCode())).is_new).toBe(true)
    expect(users.confirmed).toEqual([])
  })

  it('signs staff in by a confirmed phone, and says nothing about the account before a correct code', async () => {
    users.people.push({ id: 's', role: UserRole.Manager, phoneVerified: true, archived: false, createdAt: new Date(), firstName: 'Nodira' })
    await service.send(PHONE, 'ru', '10.0.0.1')

    expect((await failure(verify(lastCode() === '000000' ? '000001' : '000000'))).body).toMatchObject({ code: 'invalid_code', attempts_left: 4 })
    expect(await verify(lastCode())).toEqual({ access_token: 'access', refresh_token: 'refresh', is_new: false })
    expect(users.confirmed).toEqual([])
  })

  it('confirms the number an administrator typed for staff on the first sign-in', async () => {
    users.people.push({ id: 's', role: UserRole.Agent, phoneVerified: false, archived: false, createdAt: new Date(), firstName: 'Bekzod' })
    await service.send(PHONE, 'ru', '10.0.0.1')

    expect((await verify(lastCode())).is_new).toBe(false)
    expect(users.confirmed).toEqual(['s'])
  })

  it('opens no account when two staff accounts share an unconfirmed number, and spends the code', async () => {
    users.people.push(
      { id: 'a', role: UserRole.Manager, phoneVerified: false, archived: false, createdAt: new Date(), firstName: 'A' },
      { id: 'b', role: UserRole.Manager, phoneVerified: false, archived: false, createdAt: new Date(), firstName: 'B' },
    )
    await service.send(PHONE, 'ru', '10.0.0.1')

    const code = lastCode()
    const { status, body } = await failure(verify(code))

    expect(status).toBe(409)
    expect(body.code).toBe('phone_ambiguous')
    expect(users.confirmed).toEqual([])
    expect((await failure(verify(code))).status).toBe(410)
  })

  it('keeps a deactivated colleague out after a correct code', async () => {
    users.people.push({ id: 's', role: UserRole.Agent, phoneVerified: true, archived: true, createdAt: new Date(), firstName: 'Old' })
    await service.send(PHONE, 'ru', '10.0.0.1')

    expect((await failure(verify(lastCode()))).body.code).toBe('account_deactivated')
  })

  it('counts wrong codes down, then locks the code', async () => {
    await service.send(PHONE, 'ru', '10.0.0.1')

    const wrong = lastCode() === '000000' ? '000001' : '000000'

    for (let left = MAX_ATTEMPTS - 1; left >= 0; left--) {
      const { status, body } = await failure(verify(wrong))

      expect(status).toBe(400)
      expect(body.attempts_left).toBe(left)
    }

    const locked = await failure(verify(lastCode(), true))

    expect(locked.status).toBe(429)
    expect(locked.body.code).toBe('too_many_attempts')
  })

  it('treats a malformed code as wrong without spending an attempt', async () => {
    await service.send(PHONE, 'ru', '10.0.0.1')

    expect((await failure(verify('12a4'))).body).toMatchObject({ code: 'invalid_code', attempts_left: MAX_ATTEMPTS })
  })

  it('answers 410 for an expired code, a used one and when none was sent', async () => {
    expect((await failure(verify('123456'))).status).toBe(410)

    await service.send(PHONE, 'ru', '10.0.0.1')
    const code = lastCode()

    await verify(code, true)
    expect((await failure(verify(code, true))).status).toBe(410)

    codes.rows = []
    await service.send(PHONE, 'ru', '10.0.0.2')
    codes.rows[0].expiresAt = new Date(Date.now() - 1000)

    const { status, body } = await failure(verify(lastCode(), true))

    expect(status).toBe(410)
    expect(body.code).toBe('code_expired')
  })

  it('takes a code once, even when two requests bring it at the same moment', async () => {
    users.people.push({ id: 'a', role: UserRole.Client, phoneVerified: true, archived: false, createdAt: new Date(), firstName: 'Aziz' })
    await service.send(PHONE, 'ru', '10.0.0.1')

    const code = lastCode()
    const results = await Promise.allSettled([verify(code), verify(code)])

    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    expect((await failure(verify(code))).status).toBe(410)
  })

  it('answers a wrong code the same way for a known and an unknown number', async () => {
    await service.send(PHONE, 'ru', '10.0.0.1')

    const unknown = await failure(verify(lastCode() === '000000' ? '000001' : '000000'))

    codes.rows = []
    users.people.push({ id: 'a', role: UserRole.Client, phoneVerified: true, archived: false, createdAt: new Date(), firstName: 'Aziz' })
    await service.send(PHONE, 'ru', '10.0.0.2')

    expect(await failure(verify(lastCode() === '000000' ? '000001' : '000000'))).toEqual(unknown)
  })

  it('accepts only the newest code', async () => {
    await service.send(PHONE, 'ru', '10.0.0.1')
    const first = lastCode()

    codes.rows[0].createdAt = new Date(Date.now() - 120_000)
    await service.send(PHONE, 'ru', '10.0.0.1')

    if (first !== lastCode()) expect((await failure(verify(first, true))).status).toBe(400)
    expect((await verify(lastCode(), true)).is_new).toBe(true)
  })
})

describe('confirming a guest who sends a request', () => {
  const guest = (code: string) => service.verifyGuest({ phone: PHONE, code, consent: true, firstName: 'Азиза', lastName: 'Каримова' }, {}, '10.0.0.1')

  it('creates the client with the name from the form, records consent and signs them in', async () => {
    await service.send(PHONE, 'ru', '10.0.0.1')

    const { userId, tokens } = await guest(lastCode())

    expect(userId).toBe('u1')
    expect(tokens).toEqual({ access_token: 'access', refresh_token: 'refresh', is_new: true })
    expect(users.people[0].firstName).toBe('Азиза')
    expect(users.consents).toEqual(['u1'])
    expect(linked).toEqual([['u1', PHONE.slice(1)]])
  })

  it('signs in the client who already has this number and keeps their own name', async () => {
    users.people = [{ id: 'u9', role: UserRole.Client, phoneVerified: true, archived: false, createdAt: new Date(), firstName: 'Лола' }]
    await service.send(PHONE, 'ru', '10.0.0.1')

    const { userId, tokens } = await guest(lastCode())

    expect(userId).toBe('u9')
    expect(tokens.is_new).toBe(false)
    expect(users.people[0].firstName).toBe('Лола')
  })

  it('refuses a staff number only after a correct code, and opens no session', async () => {
    users.people = [{ id: 's1', role: UserRole.Agent, phoneVerified: true, archived: false, createdAt: new Date(), firstName: 'Бек' }]

    await expect(service.send(PHONE, 'ru', '10.0.0.1')).resolves.toMatchObject({ length: 6 })

    const wrong = lastCode() === '111111' ? '222222' : '111111'

    expect((await failure(guest(wrong))).body.code).toBe('invalid_code')

    const refused = await failure(guest(lastCode()))

    expect(refused.status).toBe(403)
    expect(refused.body.code).toBe('staff_phone')
    expect(linked).toEqual([])
    expect(users.consents).toEqual([])
  })
})

describe('limits around the code', () => {
  const wrong = (): string => lastCode() === '000000' ? '000001' : '000000'

  it('locks the number for fifteen minutes after five wrong codes, then lets a new code go', async () => {
    await service.send(PHONE, 'ru', '10.0.0.1')

    for (let index = 0; index < MAX_ATTEMPTS; index++) await failure(verify(wrong()))

    codes.rows[0].createdAt = new Date(Date.now() - 2 * 60_000)

    const locked = await failure(service.send(PHONE, 'ru', '10.0.0.1'))

    expect(locked.status).toBe(429)
    expect(locked.body.code).toBe('too_many_requests')
    expect(Number(locked.body.retry_after)).toBeGreaterThan(12 * 60)
    expect(String(locked.body.message)).toMatch(/неверных попыток/)
    expect(sent).toHaveLength(1)

    codes.rows[0].createdAt = new Date(Date.now() - LOCKOUT_MS - 1000)

    expect((await service.send(PHONE, 'ru', '10.0.0.1')).sent).toBe(true)
  })

  it('tells the apps why a code is refused and how long to wait', async () => {
    await service.send(PHONE, 'ru', '10.0.0.1')

    expect((await failure(service.send(PHONE, 'ru', '10.0.0.1'))).body).toMatchObject({ code: 'too_many_requests', reason: 'cooldown', retry_after: 60 })

    for (let index = 0; index < MAX_ATTEMPTS - 1; index++) await failure(verify(wrong()))

    const last = await failure(verify(wrong()))

    expect(last.body).toMatchObject({ code: 'invalid_code', attempts_left: 0 })
    expect(Number(last.body.retry_after)).toBeGreaterThan(14 * 60)

    const spent = await failure(verify(lastCode()))

    expect(spent.status).toBe(429)
    expect(spent.body).toMatchObject({ code: 'too_many_attempts', reason: 'locked' })
    expect(Number(spent.body.retry_after)).toBeGreaterThan(14 * 60)

    codes.rows[0].createdAt = new Date(Date.now() - 90_000)

    expect((await failure(service.send(PHONE, 'ru', '10.0.0.1'))).body).toMatchObject({ code: 'too_many_requests', reason: 'locked' })
  })

  it('names the per-address limit as such', async () => {
    for (let index = 0; index < 30; index++) await service.send(`+9989000${String(index).padStart(5, '0')}`, 'ru', '10.0.0.9')

    expect((await failure(service.send('+998909999999', 'ru', '10.0.0.9'))).body).toMatchObject({ code: 'too_many_requests', reason: 'address' })
  })

  it('sends one SMS when two devices ask for a code at the same moment, and that code works', async () => {
    smsDelay = 20

    const results = await Promise.allSettled([service.send(PHONE, 'ru', '10.0.0.1'), service.send(PHONE, 'ru', '10.0.0.2')])
    const refused = results.find(result => result.status === 'rejected') as PromiseRejectedResult

    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    expect((refused.reason as HttpException).getStatus()).toBe(429)
    expect(sent).toHaveLength(1)
    expect(codes.rows).toHaveLength(1)
    expect((await verify(lastCode(), true)).is_new).toBe(true)
  })

  it('lets a new code go at once when the operator reported the last SMS undelivered', async () => {
    await service.send(PHONE, 'ru', '10.0.0.1')

    expect((await failure(service.send(PHONE, 'ru', '10.0.0.1'))).status).toBe(429)

    deliveryStatus = 'undelivered'

    expect((await service.send(PHONE, 'ru', '10.0.0.1')).sent).toBe(true)
    expect(sent).toHaveLength(2)

    deliveryStatus = 'delivered'

    expect((await failure(service.send(PHONE, 'ru', '10.0.0.1'))).status).toBe(429)
  })

  it('texts the code in the language of the request', async () => {
    await service.send(PHONE, 'uz', '10.0.0.1')
    expect(sent.at(-1)?.text).toMatch(/^TripMe ilovasiga kirish kodi: \d{6}\. Uni hech kimga bermang\.$/)

    codes.rows = []
    await service.send(PHONE, 'en', '10.0.0.1')
    expect(sent.at(-1)?.text).toMatch(/^Your code to sign in to the TripMe app: \d{6}\. Do not share it with anyone\.$/)
  })
})

describe('allowlisted test numbers', () => {
  const TEST_PHONE = '+998900005678'

  const testMode = (numbers: string, code: string | undefined): void => {
    process.env.PHONE_TEST_NUMBERS = numbers
    if (code === undefined) delete process.env.PHONE_TEST_CODE
    else process.env.PHONE_TEST_CODE = code
    build()
  }

  it('stores the fixed code for a listed number without sending anything, even with SMS closed', async () => {
    smsOpen = false
    testMode('998 90 000 12 34, +998900005678', '271828')

    expect(await service.send(TEST_PHONE, 'ru', '10.0.0.1')).toEqual({ sent: true, resend_in: 60, expires_in: 300, length: 6 })
    expect(sent).toEqual([])
    expect(codes.rows[0]).toMatchObject({ purpose: 'login', target: '998900005678', codeHash: hashCode('271828') })
    expect((await service.verify({ phone: TEST_PHONE, code: '271828', consent: true }, {}, '10.0.0.1')).is_new).toBe(true)

    expect((await service.send(PHONE, 'ru', '10.0.0.1')).sent).toBe(true)
    expect(sent).toEqual([])
  })

  it('keeps the same attempts, expiry and limits for a listed number', async () => {
    testMode('+998900005678', '271828')

    await service.send(TEST_PHONE, 'ru', '10.0.0.1')

    expect((await failure(service.send(TEST_PHONE, 'ru', '10.0.0.1'))).status).toBe(429)
    expect((await failure(service.verify({ phone: TEST_PHONE, code: '000000', consent: true }, {}, '10.0.0.1'))).body.attempts_left).toBe(4)

    codes.rows[0].expiresAt = new Date(Date.now() - 1000)
    expect((await failure(service.verify({ phone: TEST_PHONE, code: '271828', consent: true }, {}, '10.0.0.1'))).status).toBe(410)
  })

  it('never opens a staff account with a test number', async () => {
    testMode('+998900005678', '271828')
    users.people.push({ id: 's', role: UserRole.Admin, phoneVerified: true, archived: false, createdAt: new Date(), firstName: 'Admin' })

    await service.send(TEST_PHONE, 'ru', '10.0.0.1')

    const { status, body } = await failure(service.verify({ phone: TEST_PHONE, code: '271828', consent: true }, {}, '10.0.0.1'))

    expect(status).toBe(403)
    expect(body.code).toBe('test_number')
  })

  it('treats every other number exactly as before', async () => {
    testMode('+998900005678', '271828')

    await service.send('+998900009999', 'ru', '10.0.0.1')

    expect(sent).toHaveLength(1)
    expect(lastCode()).not.toBe('')
    expect(codes.rows[0].codeHash).toBe(hashCode(lastCode()))

    smsOpen = false
    expect((await failure(service.send('+998900008888', 'ru', '10.0.0.1'))).body.code).toBe('sms_unavailable')
  })

  it('stays off when the code is missing or not six digits', async () => {
    smsOpen = false

    for (const code of [undefined, '', '12345', '1234567', 'abcdef', '12 456']) {
      testMode('+998900005678', code)

      expect(service.available(), String(code)).toBe(false)
      expect((await failure(service.send(TEST_PHONE, 'ru', '10.0.0.1'))).status, String(code)).toBe(503)
    }

    expect(codes.rows).toEqual([])
  })

  it('opens phone sign-in when SMS is open or test mode is on', () => {
    smsOpen = false
    build()
    expect(service.available()).toBe(false)

    testMode('+998900005678', '271828')
    expect(service.available()).toBe(true)

    smsOpen = true
    testMode('', '271828')
    expect(service.available()).toBe(true)
  })
})
