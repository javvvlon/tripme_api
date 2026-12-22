import { beforeEach, describe, expect, it } from 'vitest'
import { ConflictException, HttpException } from '@nestjs/common'
import { MemoryStore } from '~/shared/cache/cache.store'
import { UserRole } from '~/modules/auth/contracts/auth'
import { User } from '~/modules/auth/models/User'
import { MAX_ATTEMPTS, hashCode } from '~/modules/auth/rules/phone-login.rules'
import type { IPhoneCode, PhoneCodePurpose } from '~/modules/auth/repositories/verification.repository'
import type { IMessage } from '~/shared/messaging/messenger'
import { PhoneCodeService } from './phone-code.service'
import { VerificationService } from './verification.service'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
interface IAccount {
  id: string
  phoneNumber: string
  phoneVerifiedAt: Date | null
  role: UserRole
}

interface ICodeRow extends IPhoneCode {
  purpose: PhoneCodePurpose
  target: string
  userId: string | null
}

class Accounts {
  rows: IAccount[] = []
  taken = new Set<string>()

  async findById(id: string): Promise<User | null> {
    const row = this.rows.find(entry => entry.id === id)

    return row
      ? User.fromRaw({ ...row, email: null, firstName: 'Aziz', lastName: '', isVerified: false, archivedAt: null, deletedAt: null, createdAt: new Date() })
      : null
  }

  async confirmPhone(id: string, phone: string): Promise<void> {
    if (this.taken.has(phone)) throw new ConflictException({ statusCode: 409, code: 'phone_taken', message: 'taken' })

    Object.assign(this.row(id), { phoneNumber: phone, phoneVerifiedAt: new Date() })
  }

  row(id: string): IAccount {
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

let accounts: Accounts
let codes: Codes
let sent: IMessage[]
let linked: Array<[string, string]>
let verification: VerificationService

const lastCode = (): string => /(\d{6})/.exec(sent.at(-1)?.text ?? '')?.[1] ?? ''

const otherThan = (code: string): string => code === '000000' ? '000001' : '000000'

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

beforeEach(() => {
  accounts = new Accounts()
  codes = new Codes()
  sent = []
  linked = []
  accounts.rows.push(
    { id: 'legacy', phoneNumber: '90 111 22 33', phoneVerifiedAt: null, role: UserRole.Client },
    { id: 'phone', phoneNumber: '+998900001234', phoneVerifiedAt: new Date(), role: UserRole.Client },
    { id: 'staff', phoneNumber: '', phoneVerifiedAt: null, role: UserRole.Manager },
  )

  const phoneCodes = new PhoneCodeService(
    codes as never,
    { available: () => true, send: async (message: IMessage) => { sent.push(message) } },
    { store: new MemoryStore() } as never,
  )

  verification = new VerificationService(accounts as never, {} as never, {} as never, {} as never, {} as never, phoneCodes, { available: () => true } as never)
  verification.onPhoneVerified(async (userId, phone) => { linked.push([userId, phone]) })
})

describe('confirming the number already in the account', () => {
  it('texts a confirmation code to that number and confirms it in E.164', async () => {
    expect(await verification.sendPhoneCode('legacy', null, 'ru', '10.0.0.1')).toEqual({ sent: true, resend_in: 60, expires_in: 300, length: 6 })
    expect(sent[0]).toMatchObject({ to: '+998901112233', kind: 'phone_code' })
    expect(sent[0].text).toMatch(/^Код для подтверждения номера телефона в аккаунте TripMe: \d{6}$/)

    await verification.verifyPhone('legacy', null, lastCode(), '10.0.0.1')

    expect(accounts.row('legacy')).toMatchObject({ phoneNumber: '+998901112233' })
    expect(accounts.row('legacy').phoneVerifiedAt).not.toBeNull()
    expect(linked).toEqual([['legacy', '998901112233']])
  })

  it('says there is nothing to confirm for a confirmed number, and asks for one when there is none', async () => {
    expect((await failure(verification.sendPhoneCode('phone', null, 'ru', '10.0.0.1'))).body.code).toBe('phone_unchanged')
    expect((await failure(verification.sendPhoneCode('staff', null, 'ru', '10.0.0.1'))).body.code).toBe('no_phone')
    expect(sent).toEqual([])
  })
})

describe('changing the number', () => {
  it('texts the code to the new number only and switches once it is entered', async () => {
    await verification.sendPhoneCode('phone', '+998935556677', 'uz', '10.0.0.1')

    expect(sent).toHaveLength(1)
    expect(sent[0].to).toBe('+998935556677')
    expect(sent[0].text).toMatch(/^TripMe hisobida telefon raqamini tasdiqlash kodi: \d{6}$/)
    expect(accounts.row('phone').phoneNumber).toBe('+998900001234')

    await verification.verifyPhone('phone', '+998935556677', lastCode(), '10.0.0.1')

    expect(accounts.row('phone').phoneNumber).toBe('+998935556677')
    expect(linked).toEqual([['phone', '998935556677']])
  })

  it('lets staff add a first number the same way', async () => {
    await verification.sendPhoneCode('staff', '+998977778899', 'ru', '10.0.0.1')
    await verification.verifyPhone('staff', '+998977778899', lastCode(), '10.0.0.1')

    expect(accounts.row('staff').phoneNumber).toBe('+998977778899')
  })

  it('never takes a code sent to one number for another number', async () => {
    await verification.sendPhoneCode('phone', '+998935556677', 'ru', '10.0.0.1')

    expect((await failure(verification.verifyPhone('phone', '+998935550000', lastCode(), '10.0.0.1'))).status).toBe(410)
    expect(accounts.row('phone').phoneNumber).toBe('+998900001234')
  })

  it('never takes a code that was sent for someone else\'s account', async () => {
    await verification.sendPhoneCode('legacy', '+998935556677', 'ru', '10.0.0.1')

    expect((await failure(verification.verifyPhone('phone', '+998935556677', lastCode(), '10.0.0.1'))).status).toBe(410)
  })

  it('counts wrong codes down and then wants a new code', async () => {
    await verification.sendPhoneCode('phone', '+998935556677', 'ru', '10.0.0.1')

    const right = lastCode()

    for (let left = MAX_ATTEMPTS - 1; left >= 0; left--) {
      expect((await failure(verification.verifyPhone('phone', '+998935556677', otherThan(right), '10.0.0.1'))).body.attempts_left).toBe(left)
    }

    expect((await failure(verification.verifyPhone('phone', '+998935556677', right, '10.0.0.1'))).body.code).toBe('too_many_attempts')
    expect(accounts.row('phone').phoneNumber).toBe('+998900001234')
  })

  it('tells the owner of the new number it already belongs to another account, only after the code', async () => {
    accounts.taken.add('+998935556677')

    expect((await verification.sendPhoneCode('phone', '+998935556677', 'ru', '10.0.0.1')).sent).toBe(true)

    const { status, body } = await failure(verification.verifyPhone('phone', '+998935556677', lastCode(), '10.0.0.1'))

    expect(status).toBe(409)
    expect(body.code).toBe('phone_taken')
    expect(accounts.row('phone').phoneNumber).toBe('+998900001234')
  })
})
