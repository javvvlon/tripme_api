import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { HttpException } from '@nestjs/common'
import { UserRole } from '~/modules/auth/contracts/auth'
import { User } from '~/modules/auth/models/User'
import type { ExtraAccess } from '~/modules/auth/rules/access.rules'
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
  extraAccess: ExtraAccess[]
  archivedAt: Date | null
  deletedAt: Date | null
  createdAt: Date
  passwordHash?: string | null
}

const admin: IViewer = { id: 'admin', role: UserRole.Admin } as IViewer

let rows: IStaffRow[]
let revoked: string[]
let cutOff: string[]
let handedOver: Array<{ from: string, to: string | null }>
let openLeads: number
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
  extraAccess: [],
  archivedAt: null,
  deletedAt: null,
  createdAt: new Date('2026-10-01'),
  ...overrides,
})

beforeEach(() => {
  rows = [staff('admin', { role: UserRole.Admin }), staff('nodira', { phoneNumber: '+998901112233' }), staff('bekzod')]
  revoked = []
  cutOff = []
  handedOver = []
  openLeads = 0

  const find = (id: string) => rows.find(row => row.id === id)

  team = new TeamService(
    {
      findOne: async ({ where }: { where: { id: string } }) => find(where.id) ?? null,
      findOneOrFail: async ({ where }: { where: { id: string } }) => find(where.id)!,
      update: async ({ id }: { id: string }, patch: Partial<IStaffRow>) => { Object.assign(find(id)!, patch) },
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
    {
      assertStaff: async () => undefined,
      handOver: async (from: string, to: string | null) => { handedOver.push({ from, to }) },
    } as never,
    {} as never,
    { query: async (sql: string) => (sql.includes('from leads') && openLeads ? [{ id: 'nodira', n: openLeads }] : []) } as never,
    { changed: (id: string) => { cutOff.push(id) } } as never,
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

describe('changing a colleague\'s role', () => {
  const finance: IViewer = { id: 'finance', role: UserRole.Finance } as IViewer

  it('sets the role and cuts the open streams, without signing the person out', async () => {
    const member = await team.setRole(admin, 'bekzod', { role: UserRole.Agent })

    expect(member.role).toBe(UserRole.Agent)
    expect(cutOff).toEqual(['bekzod'])
    expect(revoked).toEqual([])
  })

  it('asks who takes the open work when the new role cannot hold leads', async () => {
    openLeads = 3

    const { status, body } = await failure(team.setRole(admin, 'nodira', { role: UserRole.Marketing }))

    expect(status).toBe(409)
    expect(body).toMatchObject({ code: 'open_work', leads: 3, orders: 0 })
    expect(rows.find(row => row.id === 'nodira')!.role).toBe(UserRole.Manager)

    await team.setRole(admin, 'nodira', { role: UserRole.Marketing, hand_to: null })

    expect(handedOver).toEqual([{ from: 'nodira', to: null }])
    expect(rows.find(row => row.id === 'nodira')!.role).toBe(UserRole.Marketing)
  })

  it('keeps the work when the new role still holds leads', async () => {
    openLeads = 3
    await team.setRole(admin, 'nodira', { role: UserRole.Agent })

    expect(handedOver).toEqual([])
  })

  it('never makes a client, never touches the actor, and leaves administrators to administrators', async () => {
    expect((await failure(team.setRole(admin, 'bekzod', { role: UserRole.Client }))).status).toBe(400)
    expect((await failure(team.setRole(admin, 'admin', { role: UserRole.Agent }))).status).toBe(403)
    expect((await failure(team.setRole(finance, 'admin', { role: UserRole.Agent }))).status).toBe(403)
    expect((await failure(team.setRole(finance, 'bekzod', { role: UserRole.Admin }))).status).toBe(403)
    expect((await team.setRole(finance, 'bekzod', { role: UserRole.Operations })).role).toBe(UserRole.Operations)
  })
})

describe('extra rights on top of the role', () => {
  const finance: IViewer = { id: 'finance', role: UserRole.Finance }

  it('adds them for an administrator and cuts the open streams', async () => {
    const member = await team.setRole(admin, 'nodira', { role: UserRole.Manager, extra_access: ['marketing.edit'] })

    expect(member).toMatchObject({ role: UserRole.Manager, extra_access: ['marketing.edit'] })
    expect(cutOff).toEqual(['nodira'])
    expect(handedOver).toEqual([])
  })

  it('takes them away again and does nothing when nothing changed', async () => {
    await team.setRole(admin, 'nodira', { role: UserRole.Manager, extra_access: ['marketing.edit', 'site'] })
    await team.setRole(admin, 'nodira', { role: UserRole.Manager, extra_access: ['site', 'marketing.edit'] })
    expect(cutOff).toEqual(['nodira'])

    expect((await team.setRole(admin, 'nodira', { role: UserRole.Manager, extra_access: [] })).extra_access).toEqual([])
    expect(cutOff).toEqual(['nodira', 'nodira'])
  })

  it('keeps what the new role can still use when only the role is sent', async () => {
    await team.setRole(admin, 'nodira', { role: UserRole.Manager, extra_access: ['marketing.edit', 'passports.all'] })

    expect((await team.setRole(admin, 'nodira', { role: UserRole.Agent })).extra_access).toEqual(['marketing.edit'])
    expect((await team.setRole(admin, 'nodira', { role: UserRole.Marketing })).extra_access).toEqual([])
  })

  it('refuses rights that are not on the list or not for this role', async () => {
    for (const extra_access of [['money'], ['leads.edit'], ['marketing.edit', 'nonsense'], 'marketing.edit', [null]]) {
      expect((await failure(team.setRole(admin, 'nodira', { role: UserRole.Manager, extra_access }))).status).toBe(400)
    }

    expect((await failure(team.setRole(admin, 'nodira', { role: UserRole.Agent, extra_access: ['passports.all'] }))).status).toBe(400)
    expect(rows.find(row => row.id === 'nodira')).toMatchObject({ role: UserRole.Manager, extraAccess: [] })
  })

  it('lets only an administrator change them, while finance can still change the role', async () => {
    await team.setRole(admin, 'nodira', { role: UserRole.Manager, extra_access: ['marketing.edit'] })

    expect((await failure(team.setRole(finance, 'nodira', { role: UserRole.Manager, extra_access: [] }))).body.code).toBe('extras_forbidden')
    expect((await failure(team.setRole(finance, 'bekzod', { role: UserRole.Manager, extra_access: ['site.publish'] }))).body.code).toBe('extras_forbidden')
    expect((await team.setRole(finance, 'nodira', { role: UserRole.Agent, extra_access: ['marketing.edit'] })).extra_access).toEqual(['marketing.edit'])
    expect((await failure(team.create(finance, { email: 'a@tripme.uz', first_name: 'Aziz', phone: '93 555 66 77', role: UserRole.Agent, extra_access: ['site'] }))).body.code).toBe('extras_forbidden')
  })

  it('can be given to a new colleague at once', async () => {
    const { member } = await team.create(admin, { email: 'a@tripme.uz', first_name: 'Aziz', phone: '93 555 66 77', role: UserRole.Agent, extra_access: ['marketing.edit'] })

    expect(member).toMatchObject({ role: UserRole.Agent, extra_access: ['marketing.edit'] })
  })

  it('lists what can be added to each role', () => {
    const offer = Object.fromEntries(team.roles().map(({ role, extras }) => [role, extras]))

    expect(offer[UserRole.Admin]).toEqual([])
    expect(offer[UserRole.Manager]).toContain('marketing.edit')
    expect(offer[UserRole.Client]).toBeUndefined()
  })
})

describe('deactivating a colleague', () => {
  it('signs them out everywhere and cuts the open streams at once', async () => {
    await team.archive(admin, 'nodira', null)

    expect(rows.find(row => row.id === 'nodira')!.archivedAt).toBeInstanceOf(Date)
    expect(revoked).toEqual(['nodira'])
    expect(cutOff).toEqual(['nodira'])
  })
})
