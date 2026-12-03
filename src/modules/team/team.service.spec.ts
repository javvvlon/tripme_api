import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { HttpException } from '@nestjs/common'
import { UserRole } from '~/modules/auth/contracts/auth'
import { User } from '~/modules/auth/models/User'
import type { IPhoneMatch } from '~/modules/auth/rules/phone-login.rules'
import type { IViewer } from '~/modules/leads/lead.access'
import { TeamService } from './team.service'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
interface IStaffRow {
  id: string
  email: string | null
  firstName: string
  lastName: string
  phoneNumber: string
  phoneVerifiedAt: Date | null
  role: UserRole
  archivedAt: Date | null
  deletedAt: Date | null
  createdAt: Date
  passwordHash?: string | null
}

const admin: IViewer = { id: 'admin', role: UserRole.Admin } as IViewer

let rows: IStaffRow[]
let revoked: string[]
let team: TeamService

const keyOf = (phone: string): string => {
  const digits = phone.replace(/\D/g, '')

  return digits.length === 9 ? `998${digits}` : digits
}

async function failure(promise: Promise<unknown>): Promise<{ status: number, body: Record<string, unknown> }> {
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

  throw new Error('expected a failure')
}

const staff = (id: string, overrides: Partial<IStaffRow> = {}): IStaffRow => ({
  id,
  email: `${id}@tripme.uz`,
  firstName: id,
  lastName: '',
  phoneNumber: '',
  phoneVerifiedAt: null,
  role: UserRole.Manager,
  archivedAt: null,
  deletedAt: null,
  createdAt: new Date('2026-10-01'),
  ...overrides,
})

beforeEach(() => {
  rows = [staff('admin', { role: UserRole.Admin }), staff('nodira', { phoneNumber: '+998901112233' }), staff('bekzod')]
  revoked = []

  const find = (id: string) => rows.find(row => row.id === id)

  team = new TeamService(
    {
      findOne: async ({ where }: { where: { id: string } }) => find(where.id) ?? null,
      findOneOrFail: async ({ where }: { where: { id: string } }) => find(where.id)!,
    } as never,
    {
      emailExists: async (email: string) => rows.some(row => row.email === email),
      findByPhoneKey: async (key: string): Promise<IPhoneMatch[]> => rows
        .filter(row => row.phoneNumber && keyOf(row.phoneNumber) === key)
        .map(row => ({ id: row.id, role: row.role, phoneVerified: Boolean(row.phoneVerifiedAt), archived: Boolean(row.archivedAt), createdAt: row.createdAt })),
      create: async (data: Omit<IStaffRow, 'id' | 'archivedAt' | 'deletedAt' | 'createdAt' | 'phoneVerifiedAt'>) => {
        const row = staff(`new${rows.length}`, { ...data })

        rows.push(row)

        return User.fromRaw({ ...row, isVerified: false })
      },
      markVerified: async () => undefined,
      setStaffPhone: async (id: string, phone: string) => Object.assign(find(id)!, { phoneNumber: phone, phoneVerifiedAt: null }),
      setPassword: async () => undefined,
    } as never,
    { revokeAllForUser: async (id: string) => { revoked.push(id) } } as never,
    { hash: async (value: string) => `h:${value}` } as never,
    {} as never,
    {} as never,
    { query: async () => [] } as never,
  )
})

afterEach(() => {
  delete process.env.AUTH_SMS_ONLY
})

describe('adding a colleague', () => {
  it('needs an Uzbek mobile number and keeps it unconfirmed until their first sign-in', async () => {
    expect((await failure(team.create(admin, { email: 'a@tripme.uz', first_name: 'Aziz', role: UserRole.Agent }))).body.code).toBe('invalid_phone')
    expect((await failure(team.create(admin, { email: 'a@tripme.uz', first_name: 'Aziz', phone: '+7 916 123 45 67', role: UserRole.Agent }))).body.code).toBe('phone_not_uz')

    const { member, password } = await team.create(admin, { email: 'a@tripme.uz', first_name: 'Aziz', phone: '93 555 66 77', role: UserRole.Agent })

    expect(member).toMatchObject({ phone: '+998935556677', phone_verified: false, role: UserRole.Agent })
    expect(password).toMatch(/^[A-Za-z2-9]{4}-[A-Za-z2-9]{4}-[A-Za-z2-9]{4}$/)
  })

  it('refuses a number another account already holds', async () => {
    const { status, body } = await failure(team.create(admin, { email: 'a@tripme.uz', first_name: 'Aziz', phone: '+998 90 111 22 33', role: UserRole.Agent }))

    expect(status).toBe(409)
    expect(body.code).toBe('phone_taken')
  })

  it('needs no email and hands out no password once sign-in is SMS only', async () => {
    process.env.AUTH_SMS_ONLY = '1'

    const { member, password } = await team.create(admin, { first_name: 'Aziz', phone: '+998935556677', role: UserRole.Agent })

    expect(password).toBeNull()
    expect(member).toMatchObject({ email: '', phone: '+998935556677' })
    expect(rows.at(-1)).toMatchObject({ email: null, passwordHash: null })
  })

  it('still wants an email while email sign-in is on', async () => {
    expect((await failure(team.create(admin, { first_name: 'Aziz', phone: '+998935556677', role: UserRole.Agent }))).status).toBe(400)
  })
})

describe('setting a colleague\'s number', () => {
  it('gives a member without a number one, unconfirmed, without signing them out', async () => {
    const member = await team.setPhone(admin, 'bekzod', '+998 97 777 88 99')

    expect(member).toMatchObject({ phone: '+998977778899', phone_verified: false })
    expect(revoked).toEqual([])
  })

  it('signs a member out when their number is replaced, and does nothing for the same number', async () => {
    await team.setPhone(admin, 'nodira', '90 111 22 33')
    expect(revoked).toEqual([])

    await team.setPhone(admin, 'nodira', '+998935556677')
    expect(rows.find(row => row.id === 'nodira')).toMatchObject({ phoneNumber: '+998935556677', phoneVerifiedAt: null })
    expect(revoked).toEqual(['nodira'])
  })

  it('refuses a number another account holds, and never touches the admin\'s own account', async () => {
    expect((await failure(team.setPhone(admin, 'bekzod', '+998901112233'))).body.code).toBe('phone_taken')
    expect((await failure(team.setPhone(admin, 'admin', '+998935556677'))).status).toBe(403)
  })
})

describe('resetting a password', () => {
  it('answers 410 in the admin\'s language once sign-in is SMS only', async () => {
    process.env.AUTH_SMS_ONLY = '1'

    const { status, body } = await failure(team.resetPassword(admin, 'nodira', 'en'))

    expect(status).toBe(410)
    expect(body).toMatchObject({ code: 'email_login_disabled', message: expect.stringMatching(/^Email and password sign-in is turned off/) })
    expect(revoked).toEqual([])
  })
})
