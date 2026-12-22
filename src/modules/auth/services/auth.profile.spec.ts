import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { HttpException } from '@nestjs/common'
import { MemoryStore } from '~/shared/cache/cache.store'
import { UserRole } from '~/modules/auth/contracts/auth'
import { User } from '~/modules/auth/models/User'
import { MAX_ATTEMPTS, hashCode } from '~/modules/auth/rules/phone-login.rules'
import type { IPhoneCode, PhoneCodePurpose } from '~/modules/auth/repositories/verification.repository'
import type { IMessage } from '~/shared/messaging/messenger'
import { AuthService } from './auth.service'
import { PhoneCodeService } from './phone-code.service'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
interface IRow {
  id: string
  email: string | null
  passwordHash: string | null
  firstName: string
  lastName: string
  phoneNumber: string
  phoneVerifiedAt: Date | null
  role: UserRole
  deletedAt: Date | null
}

interface ICodeRow extends IPhoneCode {
  purpose: PhoneCodePurpose
  target: string
  userId: string | null
  createdAt: Date
}

class Users {
  rows: IRow[] = []
  writes: Array<Record<string, unknown>> = []
  passwords: Record<string, string> = {}

  async findById(id: string): Promise<User | null> {
    const row = this.rows.find(entry => entry.id === id)

    return row ? User.fromRaw({ ...row, passwordHash: undefined, isVerified: false, archivedAt: null, createdAt: new Date() }) : null
  }

  async findByIdWithPassword(id: string): Promise<User | null> {
    const row = this.rows.find(entry => entry.id === id)

    return row ? User.fromRaw({ ...row, isVerified: false, archivedAt: null, createdAt: new Date() }) : null
  }

  async emailTaken(email: string, exceptId: string): Promise<boolean> {
    return this.rows.some(row => row.id !== exceptId && row.email?.toLowerCase() === email.toLowerCase())
  }

  async updateProfile(id: string, changes: Record<string, unknown>): Promise<void> {
    this.writes.push(changes)
    Object.assign(this.row(id), changes)
  }

  async setPassword(id: string, passwordHash: string): Promise<void> {
    this.row(id).passwordHash = passwordHash
  }

  async anonymise(id: string): Promise<void> {
    Object.assign(this.row(id), { email: `deleted-${id}@tripme.invalid`, phoneNumber: '', phoneVerifiedAt: null, deletedAt: new Date() })
  }

  row(id: string): IRow {
    const row = this.rows.find(entry => entry.id === id)

    if (!row) throw new Error(`no ${id}`)

    return row
  }
}

class Codes {
  rows: ICodeRow[] = []

  async issueFor(purpose: PhoneCodePurpose, target: string, code: string, expiresAt: Date, userId: string | null = null): Promise<void> {
    for (const row of this.rows) if (row.purpose === purpose && row.target === target && !row.consumedAt) row.consumedAt = new Date()

    this.rows.push({ id: `c${this.rows.length + 1}`, purpose, target, userId, codeHash: hashCode(code), expiresAt, consumedAt: null, attempts: 0, createdAt: new Date(), channel: 'sms', address: target })
  }

  async sendsFor(purpose: PhoneCodePurpose, target: string, since: Date): Promise<Date[]> {
    return this.rows.filter(row => row.purpose === purpose && row.target === target && row.createdAt > since).map(row => row.createdAt)
  }

  async latestFor(purpose: PhoneCodePurpose, target: string, userId: string | null = null): Promise<IPhoneCode | null> {
    const row = this.rows.filter(entry => entry.purpose === purpose && entry.target === target && (!userId || entry.userId === userId)).at(-1)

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

let users: Users
let codes: Codes
let sent: IMessage[]
let revoked: string[]
let forgotten: string[]
let smsOpen: boolean
let auth: AuthService

const failure = async (promise: Promise<unknown>): Promise<{ status: number, body: Record<string, unknown> }> => {
  try {
    await promise
  }
  catch (error) {
    if (error instanceof HttpException) {
      const body = error.getResponse()

      return { status: error.getStatus(), body: typeof body === 'object' ? body as Record<string, unknown> : { message: body } }
    }
    throw error
  }

  return { status: 200, body: {} }
}

const status = async (promise: Promise<unknown>): Promise<number> => (await failure(promise)).status

const lastCode = (): string => /(\d{6})/.exec(sent.at(-1)?.text ?? '')?.[1] ?? ''

const otherThan = (code: string): string => code === '000000' ? '000001' : '000000'

const person = (id: string, overrides: Partial<IRow> = {}): IRow => ({
  id,
  email: null,
  passwordHash: null,
  firstName: '',
  lastName: '',
  phoneNumber: '+998900001234',
  phoneVerifiedAt: new Date(),
  role: UserRole.Client,
  deletedAt: null,
  ...overrides,
})

beforeEach(() => {
  users = new Users()
  codes = new Codes()
  sent = []
  revoked = []
  forgotten = []
  smsOpen = true
  users.rows.push(
    person('phone'),
    person('mail', { email: 'aziz@example.uz', passwordHash: 'h:secret-123', firstName: 'Aziz', phoneNumber: '+998901112233' }),
  )

  build()
})

afterEach(() => {
  delete process.env.PHONE_TEST_NUMBERS
  delete process.env.PHONE_TEST_CODE
  delete process.env.AUTH_SMS_ONLY
})

function build(): void {
  const phoneCodes = new PhoneCodeService(
    codes as never,
    { available: () => smsOpen, send: async (message: IMessage) => { sent.push(message) } },
    { store: new MemoryStore() } as never,
  )

  auth = new AuthService(
    users as never,
    { revokeAllForUser: async (id: string) => { revoked.push(id) } } as never,
    { hash: async (value: string) => `h:${value}`, verify: async (value: string, stored: string) => stored === `h:${value}` } as never,
    {} as never,
    phoneCodes,
    { store: new MemoryStore() } as never,
  )
  auth.onAccountDeleted(async (id) => { forgotten.push(id) })
}

describe('profile after a phone sign-in', () => {
  it('says whether the account has a password', async () => {
    expect((await auth.profile('phone')).toPublic().has_password).toBe(false)
    expect((await auth.profile('mail')).toPublic().has_password).toBe(true)
  })

  it('takes the names and a first email, lower-cased', async () => {
    const user = await auth.updateProfile('phone', { first_name: ' Dilnoza ', last_name: 'Rahimova', email: ' Dilnoza@Example.UZ ' })

    expect(user.toPublic()).toMatchObject({ first_name: 'Dilnoza', last_name: 'Rahimova', email: 'dilnoza@example.uz', phone_verified: true })
  })

  it('refuses an email someone else has, whatever its case', async () => {
    expect(await status(auth.updateProfile('phone', { first_name: 'Dilnoza', email: 'AZIZ@example.uz' }))).toBe(409)
  })

  it('refuses an email that is not an email', async () => {
    expect(await status(auth.updateProfile('phone', { first_name: 'Dilnoza', email: 'dilnoza' }))).toBe(400)
  })

  it('leaves an existing email alone, as before', async () => {
    const user = await auth.updateProfile('mail', { first_name: 'Aziz', email: 'new@example.uz' })

    expect(user.get('email')).toBe('aziz@example.uz')
    expect(users.writes.at(-1)).not.toHaveProperty('email')
  })

  it('still sends an empty string, not null, for an account without email', async () => {
    const user = await auth.updateProfile('phone', { first_name: 'Dilnoza' })

    expect(user.toPublic().email).toBe('')
  })

  it('drops the phone confirmation in the same write that changes the number', async () => {
    await auth.updateProfile('mail', { phone_number: '+998 90 111-22-33' })
    expect(users.writes.at(-1)).not.toHaveProperty('phoneVerifiedAt')

    await auth.updateProfile('mail', { phone_number: '+998 90 999-88-77' })
    expect(users.writes.at(-1)).toMatchObject({ phoneNumber: '+998 90 999-88-77', phoneVerifiedAt: null })
  })
})

describe('setting a password', () => {
  it('lets a phone-only account set its first password without a current one', async () => {
    await auth.changePassword('phone', '', 'new-secret-1')

    expect(users.row('phone').passwordHash).toBe('h:new-secret-1')
    expect((await auth.profile('phone')).toPublic().has_password).toBe(true)
  })

  it('still wants eight characters', async () => {
    expect(await status(auth.changePassword('phone', '', 'short'))).toBe(400)
  })

  it('still asks for the current password once there is one', async () => {
    expect(await status(auth.changePassword('mail', '', 'new-secret-1'))).toBe(400)

    await auth.changePassword('mail', 'secret-123', 'new-secret-1')
    expect(users.row('mail').passwordHash).toBe('h:new-secret-1')
  })
})

describe('deleting an account by SMS code', () => {
  it('texts a deletion code to the confirmed phone', async () => {
    expect(await auth.sendDeletionCode('phone', 'ru', '10.0.0.1')).toEqual({ sent: true, resend_in: 60, expires_in: 300, length: 6 })
    expect(sent[0]).toMatchObject({ channel: 'sms', to: '+998900001234' })
    expect(sent[0].text).toMatch(/^Код для удаления аккаунта в приложении TripMe: \d{6}$/)
    expect(codes.rows[0]).toMatchObject({ purpose: 'delete_account', target: '998900001234', userId: 'phone' })
  })

  it('needs a confirmed phone', async () => {
    users.row('phone').phoneVerifiedAt = null

    const { status: code, body } = await failure(auth.sendDeletionCode('phone', 'ru', '10.0.0.1'))

    expect(code).toBe(409)
    expect(body.code).toBe('no_phone')
  })

  it('is closed while there is no SMS channel', async () => {
    smsOpen = false

    expect(await status(auth.sendDeletionCode('phone', 'ru', '10.0.0.1'))).toBe(503)
  })

  it('never deletes staff', async () => {
    users.row('phone').role = UserRole.Agent

    expect(await status(auth.sendDeletionCode('phone', 'ru', '10.0.0.1'))).toBe(403)
    expect(await status(auth.deleteAccount('phone', { password: '', code: '123456' }, '10.0.0.1'))).toBe(403)
  })

  it('makes a phone-only account use a code', async () => {
    const { status: code, body } = await failure(auth.deleteAccount('phone', { password: 'anything', code: '' }, '10.0.0.1'))

    expect(code).toBe(400)
    expect(body.code).toBe('code_required')
    expect(users.row('phone').deletedAt).toBeNull()
  })

  it('counts wrong codes like sign-in, then deletes with the right one', async () => {
    await auth.sendDeletionCode('phone', 'ru', '10.0.0.1')

    const wrong = await failure(auth.deleteAccount('phone', { password: '', code: otherThan(lastCode()) }, '10.0.0.1'))

    expect(wrong).toMatchObject({ status: 400, body: { code: 'invalid_code', attempts_left: 4 } })

    await auth.deleteAccount('phone', { password: '', code: lastCode() }, '10.0.0.1')

    expect(users.row('phone')).toMatchObject({ phoneNumber: '', phoneVerifiedAt: null })
    expect(users.row('phone').deletedAt).not.toBeNull()
    expect(revoked).toEqual(['phone'])
    expect(forgotten).toEqual(['phone'])
  })

  it('locks the code after five wrong tries and expires it like sign-in', async () => {
    await auth.sendDeletionCode('phone', 'ru', '10.0.0.1')

    const right = lastCode()

    for (let index = 0; index < MAX_ATTEMPTS; index++) await failure(auth.deleteAccount('phone', { password: '', code: otherThan(right) }, '10.0.0.1'))

    expect((await failure(auth.deleteAccount('phone', { password: '', code: right }, '10.0.0.1'))).body.code).toBe('too_many_attempts')

    codes.rows = []
    await auth.sendDeletionCode('phone', 'ru', '10.0.0.2')
    codes.rows[0].expiresAt = new Date(Date.now() - 1000)

    expect(await status(auth.deleteAccount('phone', { password: '', code: lastCode() }, '10.0.0.1'))).toBe(410)
    expect(users.row('phone').deletedAt).toBeNull()
  })

  it('never takes a sign-in code as a deletion code', async () => {
    await codes.issueFor('login', '998900001234', '424242', new Date(Date.now() + 60_000))

    expect(await status(auth.deleteAccount('phone', { password: '', code: '424242' }, '10.0.0.1'))).toBe(410)
  })

  it('lets an account with a password use either the password or a code', async () => {
    expect(await status(auth.deleteAccount('mail', { password: 'wrong-one', code: '' }, '10.0.0.1'))).toBe(400)

    await auth.sendDeletionCode('mail', 'ru', '10.0.0.1')
    await auth.deleteAccount('mail', { password: '', code: lastCode() }, '10.0.0.1')
    expect(users.row('mail').deletedAt).not.toBeNull()

    users.rows.push(person('other', { email: 'o@example.uz', passwordHash: 'h:pass-word-9', phoneNumber: '+998905556677' }))
    await auth.deleteAccount('other', { password: 'pass-word-9', code: '' }, '10.0.0.1')
    expect(users.row('other').deletedAt).not.toBeNull()
  })
})

describe('deleting with an allowlisted test number', () => {
  it('stores the fixed code without an SMS and deletes with it, even with SMS closed', async () => {
    smsOpen = false
    process.env.PHONE_TEST_NUMBERS = '998 90 000 12 34'
    process.env.PHONE_TEST_CODE = '271828'
    build()

    expect(await auth.sendDeletionCode('phone', 'ru', '10.0.0.1')).toEqual({ sent: true, resend_in: 60, expires_in: 300, length: 6 })
    expect(sent).toEqual([])

    await auth.deleteAccount('phone', { password: '', code: '271828' }, '10.0.0.1')

    expect(users.row('phone').deletedAt).not.toBeNull()
    expect(await status(auth.sendDeletionCode('mail', 'ru', '10.0.0.1'))).toBe(503)
  })
})

describe('with email sign-in switched off', () => {
  beforeEach(() => {
    process.env.AUTH_SMS_ONLY = '1'
  })

  it('takes only an SMS code as proof for deleting, never the password', async () => {
    const { status: code, body } = await failure(auth.deleteAccount('mail', { password: 'secret-123', code: '' }, '10.0.0.1'))

    expect(code).toBe(400)
    expect(body.code).toBe('code_required')
    expect(users.row('mail').deletedAt).toBeNull()

    await auth.sendDeletionCode('mail', 'ru', '10.0.0.1')
    await auth.deleteAccount('mail', { password: '', code: lastCode() }, '10.0.0.1')
    expect(users.row('mail').deletedAt).not.toBeNull()
  })

  it('refuses a new number through the profile form, since it would skip the code', async () => {
    const { status: code, body } = await failure(auth.updateProfile('mail', { phone_number: '+998 90 999-88-77' }))

    expect(code).toBe(409)
    expect(body.code).toBe('phone_needs_code')
    expect(users.row('mail').phoneNumber).toBe('+998901112233')
  })

  it('still saves names with the same number written differently', async () => {
    const user = await auth.updateProfile('mail', { first_name: 'Aziza', phone_number: '+998 90 111-22-33' })

    expect(user.get('firstName')).toBe('Aziza')
    expect(users.writes.at(-1)).not.toHaveProperty('phoneVerifiedAt')
  })
})
