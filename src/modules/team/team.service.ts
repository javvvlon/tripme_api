import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { DataSource, In, IsNull, Repository } from 'typeorm'
import { UserEntity } from '~/modules/auth/entities'
import { UserRole } from '~/modules/auth/contracts/auth'
import { UserRepository, normaliseEmail } from '~/modules/auth/repositories/user.repository'
import { SessionRepository } from '~/modules/auth/repositories/session.repository'
import { AccessHub } from '~/modules/auth/services/access.hub'
import { can, extrasFor, extrasOf } from '~/modules/auth/rules/access.rules'
import type { ExtraAccess, IRights } from '~/modules/auth/rules/access.rules'
import { extrasForbidden, openWork } from '~/modules/auth/rules/access.errors'
import { PasswordService } from '~/modules/auth/services/password.service'
import { emailLoginDisabled, smsOnly } from '~/modules/auth/rules/sms-only.rules'
import type { AuthLocale } from '~/modules/auth/rules/sms-only.rules'
import { parseUzPhone } from '~/modules/auth/validation/payloads'
import { phoneKey } from '~/shared/helpers/phone'
import { LeadsService } from '~/modules/leads/leads.service'
import { QUEUE_STATUSES } from '~/modules/leads/lead.access'
import type { IViewer } from '~/modules/leads/lead.access'
import { MessagesService } from '~/modules/messages/messages.service'
import { randomBytes } from 'node:crypto'
import { assertArchived } from '~/shared/helpers/archive'
import { DELETED_STAFF, TEAM_ROLES, canManage, isEmail, phoneTakenByOther, temporaryPassword } from './team.rules'
import { giftDueDay, giftEsimDueSql } from '~/modules/orders/gifts/gift.rules'
import { esimNotIssuedSql } from '~/modules/esim/esim.rules'

export interface ITeamMember {
  uuid: string
  email: string
  first_name: string
  last_name: string
  phone: string
  phone_verified: boolean
  role: UserRole
  extra_access: ExtraAccess[]
  archived_at: string | null
  last_seen_at: string | null
  open_leads: number
  open_orders: number
  created_at: string
}

export interface IMemberInput {
  email?: string
  first_name?: string
  last_name?: string
  phone?: string
  role?: string
  extra_access?: unknown
}

export interface IRoleInput {
  role?: string
  extra_access?: unknown
  hand_to?: string | null
}

export interface IRoleOffer {
  role: UserRole
  extras: ExtraAccess[]
}

export interface IMyWork {
  free_leads: number
  unanswered_leads: number
  draft_orders: number
  requested_orders: number
  unread_messages: number
  overdue_replies: number
  gift_esims_due: number
  esims_not_issued: number
}

const sameExtras = (first: ExtraAccess[], second: ExtraAccess[]): boolean =>
  first.length === second.length && first.every(extra => second.includes(extra))

const text = (value: unknown, limit: number): string => (typeof value === 'string' ? value.trim().slice(0, limit) : '')

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Injectable()
export class TeamService {
  constructor(
    @InjectRepository(UserEntity) private readonly users: Repository<UserEntity>,
    private readonly accounts: UserRepository,
    private readonly sessions: SessionRepository,
    private readonly passwords: PasswordService,
    private readonly leads: LeadsService,
    private readonly messages: MessagesService,
    private readonly dataSource: DataSource,
    private readonly access: AccessHub,
  ) {}

  async members(): Promise<ITeamMember[]> {
    const rows = await this.users.find({ where: { role: In(TEAM_ROLES), deletedAt: IsNull() }, order: { firstName: 'ASC', lastName: 'ASC' } })

    return this.present(rows)
  }

  roles(): IRoleOffer[] {
    return TEAM_ROLES.map(role => ({ role, extras: extrasFor(role) }))
  }

  async create(actor: IViewer, input: IMemberInput): Promise<{ member: ITeamMember, password: string | null }> {
    const email = normaliseEmail(text(input.email, 200))
    const role = input.role as UserRole
    const firstName = text(input.first_name, 120)
    const phoneOnly = smsOnly()

    if (email ? !isEmail(email) : !phoneOnly) throw new BadRequestException('Enter a valid email')
    if (!firstName) throw new BadRequestException('A first name is required')

    const phone = parseUzPhone(input.phone)

    if (!canManage(actor.role, role)) throw new ForbiddenException('You cannot create this role')

    const extraAccess = this.extras(actor, { role }, input.extra_access)

    if (email && await this.accounts.emailExists(email)) throw new ConflictException('That email is already registered')

    await this.assertPhoneFree(phone, null)

    const password = phoneOnly ? null : temporaryPassword()
    const user = await this.accounts.create({
      email: email || null,
      passwordHash: password ? await this.passwords.hash(password) : null,
      firstName,
      lastName: text(input.last_name, 120),
      phoneNumber: phone,
      role,
      extraAccess,
    })

    if (email) await this.accounts.markVerified(user.get('id'))

    return { member: await this.one(user.get('id')), password }
  }

  async setPhone(actor: IViewer, id: string, raw: unknown): Promise<ITeamMember> {
    const target = await this.managed(actor, id)
    const phone = parseUzPhone(raw)
    const previous = target.phoneNumber.trim()

    if (phoneKey(previous) === phone.slice(1)) return this.one(id)

    await this.assertPhoneFree(phone, id)
    await this.accounts.setStaffPhone(id, phone)

    if (previous) await this.sessions.revokeAllForUser(id)

    return this.one(id)
  }

  async resetPassword(actor: IViewer, id: string, locale: AuthLocale = 'ru'): Promise<{ password: string }> {
    if (smsOnly()) throw emailLoginDisabled(locale)

    const target = await this.managed(actor, id)

    if (target.archivedAt) throw new ConflictException('Restore the account first')

    const password = temporaryPassword()

    await this.accounts.setPassword(id, await this.passwords.hash(password))
    await this.sessions.revokeAllForUser(id)

    return { password }
  }

  async setRole(actor: IViewer, id: string, input: IRoleInput): Promise<ITeamMember> {
    const target = await this.managed(actor, id)
    const role = input.role as UserRole

    if (target.archivedAt) throw new ConflictException('Restore the account first')
    if (!TEAM_ROLES.includes(role)) throw new BadRequestException('Unknown role')
    if (!canManage(actor.role, role)) throw new ForbiddenException('You cannot give this role')

    const held = extrasOf(target)
    const extraAccess = this.extras(actor, { role, extraAccess: held }, input.extra_access)

    if (role === target.role && sameExtras(held, extraAccess)) return this.one(id)
    if (role !== target.role && !can({ role }, 'leads.edit')) await this.release(actor, id, input.hand_to)

    await this.users.update({ id }, { role, extraAccess })
    this.access.changed(id)

    return this.one(id)
  }

  private extras(actor: IViewer, next: IRights, wanted: unknown): ExtraAccess[] {
    const kept = extrasOf(next)

    if (wanted === undefined) return kept
    if (!Array.isArray(wanted)) throw new BadRequestException('Unknown extra right')

    const picked = extrasFor(next.role).filter(extra => wanted.includes(extra))

    if (picked.length !== new Set(wanted).size) throw new BadRequestException('Unknown extra right')
    if (actor.role !== UserRole.Admin && !sameExtras(kept, picked)) throw extrasForbidden()

    return picked
  }

  private async release(actor: IViewer, id: string, handTo: string | null | undefined): Promise<void> {
    const { open_leads: leads, open_orders: orders } = await this.one(id)

    if (!leads && !orders) return
    if (handTo === undefined) throw openWork(leads, orders)
    if (handTo === id) throw new BadRequestException('Pick someone else to take over')
    if (handTo) await this.leads.assertStaff(handTo)

    await this.leads.handOver(id, handTo || null, actor.id)
  }

  async archive(actor: IViewer, id: string, handTo: string | null): Promise<ITeamMember> {
    const target = await this.managed(actor, id)

    if (target.archivedAt) return this.one(id)

    if (handTo) {
      if (handTo === id) throw new BadRequestException('Pick someone else to take over')

      await this.leads.assertStaff(handTo)
    }

    await this.leads.handOver(id, handTo || null, actor.id)
    await this.users.update({ id }, { archivedAt: new Date() })
    await this.sessions.revokeAllForUser(id)
    this.access.changed(id)

    return this.one(id)
  }

  async restore(actor: IViewer, id: string): Promise<ITeamMember> {
    await this.managed(actor, id)
    await this.users.update({ id }, { archivedAt: null })

    return this.one(id)
  }

  async remove(actor: IViewer, id: string): Promise<void> {
    const target = await this.managed(actor, id)

    assertArchived(target.archivedAt)

    await this.accounts.anonymise(id, await this.passwords.hash(randomBytes(24).toString('hex')), DELETED_STAFF)
    await this.sessions.revokeAllForUser(id)
  }

  async work(viewer: IViewer): Promise<IMyWork> {
    const [counts] = await this.dataSource.query(
      `select
         (select count(*) from leads where archived_at is null and manager_id is null and status = any($2)) as free_leads,
         (select count(*) from leads where archived_at is null and manager_id = $1 and status = 'new') as unanswered_leads,
         (select count(*) from orders o join leads l on l.id = o.lead_id
           where o.archived_at is null and l.archived_at is null and o.manager_id = $1 and o.status = 'draft') as draft_orders,
         (select count(*) from orders o join leads l on l.id = o.lead_id
           where o.archived_at is null and l.archived_at is null and o.manager_id = $1 and o.status = 'requested') as requested_orders,
         (select count(*) from orders o join leads l on l.id = o.lead_id
           where o.archived_at is null and l.archived_at is null and o.manager_id = $1
             and ${giftEsimDueSql('o').replace(':giftDay', '$3')}) as gift_esims_due,
         (select count(*) from esim_purchases e where $4::boolean and ${esimNotIssuedSql('e')}) as esims_not_issued`,
      [viewer.id, QUEUE_STATUSES, giftDueDay(), can(viewer, 'esim')],
    )

    return {
      free_leads: Number(counts.free_leads),
      unanswered_leads: Number(counts.unanswered_leads),
      draft_orders: Number(counts.draft_orders),
      requested_orders: Number(counts.requested_orders),
      gift_esims_due: Number(counts.gift_esims_due),
      esims_not_issued: Number(counts.esims_not_issued),
      unread_messages: await this.messages.staffUnread(viewer),
      overdue_replies: await this.messages.overdueFor(viewer),
    }
  }

  private async assertPhoneFree(phone: string, selfId: string | null): Promise<void> {
    if (phoneTakenByOther(await this.accounts.findByPhoneKey(phone.slice(1)), selfId)) {
      throw new ConflictException({ statusCode: 409, code: 'phone_taken', message: 'Этот номер уже указан в другом аккаунте' })
    }
  }

  private async managed(actor: IViewer, id: string): Promise<UserEntity> {
    const target = await this.users.findOne({ where: { id, role: In(TEAM_ROLES), deletedAt: IsNull() } })

    if (!target) throw new NotFoundException('Team member not found')
    if (target.id === actor.id) throw new ForbiddenException('Use your own profile for your account')
    if (!canManage(actor.role, target.role)) throw new ForbiddenException('You cannot manage this account')

    return target
  }

  private async one(id: string): Promise<ITeamMember> {
    const row = await this.users.findOneOrFail({ where: { id } })

    return (await this.present([row]))[0]!
  }

  private async present(rows: UserEntity[]): Promise<ITeamMember[]> {
    const ids = rows.map(row => row.id)

    if (!ids.length) return []

    const [leads, orders, seen] = await Promise.all([
      this.dataSource.query(
        `select manager_id as id, count(*)::int as n from leads
         where archived_at is null and manager_id = any($1) and status = any($2) group by manager_id`,
        [ids, QUEUE_STATUSES],
      ),
      this.dataSource.query(
        `select manager_id as id, count(*)::int as n from orders
         where archived_at is null and manager_id = any($1) and status not in ('completed', 'cancelled') group by manager_id`,
        [ids],
      ),
      this.dataSource.query(`select user_id as id, max(created_at) as at from sessions where user_id = any($1) group by user_id`, [ids]),
    ]) as [Array<{ id: string, n: number }>, Array<{ id: string, n: number }>, Array<{ id: string, at: Date }>]

    const count = (list: Array<{ id: string, n: number }>) => new Map(list.map(entry => [entry.id, Number(entry.n)]))
    const leadCounts = count(leads)
    const orderCounts = count(orders)
    const lastSeen = new Map(seen.map(entry => [entry.id, new Date(entry.at).toISOString()]))

    return rows.map(row => ({
      uuid: row.id,
      email: row.email ?? '',
      first_name: row.firstName,
      last_name: row.lastName,
      phone: row.phoneNumber,
      phone_verified: Boolean(row.phoneVerifiedAt),
      role: row.role,
      extra_access: extrasOf(row),
      archived_at: row.archivedAt ? row.archivedAt.toISOString() : null,
      last_seen_at: lastSeen.get(row.id) ?? null,
      open_leads: leadCounts.get(row.id) ?? 0,
      open_orders: orderCounts.get(row.id) ?? 0,
      created_at: row.createdAt.toISOString(),
    }))
  }
}
