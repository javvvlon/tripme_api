import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Brackets, In, IsNull, Repository } from 'typeorm'
import type { EntityManager } from 'typeorm'
import { pageOf } from '~/shared/helpers/pagination'
import type { IPage, IPageRequest } from '~/shared/helpers/pagination'
import { LEAD_PREFIX, numberFromReference, reference } from '~/shared/helpers/reference'
import { phoneKey } from '~/shared/helpers/phone'
import { UserEntity } from '~/modules/auth/entities'
import { isRejectReason, LEAD_STATUSES, LEAD_TRANSITIONS, LeadEntity, LeadSource, LeadStatus } from './lead.entity'
import { LeadEventEntity, LeadEventKind } from './lead-event.entity'
import { autoPath } from './lead.flow'
import type { LeadTrigger } from './lead.flow'
import { agesOf, partyOf } from './lead.party'
import { LEAD_HOLDERS, can } from '~/modules/auth/rules/access.rules'
import { QUEUE_STATUSES, canSeeLead, seesAllLeads } from './lead.access'
import type { IViewer } from './lead.access'
import { assertArchived, orderHasMoney } from '~/shared/helpers/archive'
import { esimSupplierSlug } from '~/modules/esim/provider/provider.config'
import { SupplierPrivacyService } from '~/modules/suppliers/privacy/supplier-privacy.service'

export interface ILeadRemovalHook {
  check: (leadId: string) => Promise<void>
  purge: (leadId: string) => Promise<void>
}

export interface ILeadTripInput {
  hotel_name?: string
  supplier_name?: string
  check_in?: string
  nights?: number
  adults?: number
  children?: number
  price_amount?: number
  price_currency?: string
  route_from?: string
  route_to?: string
  kid_ages?: unknown
  [key: string]: unknown
}

export interface ILeadInput {
  channel?: string
  destination?: string
  planned_dates?: string
  party_size?: number
  adults?: number
  children_ages?: unknown
  budget_amount?: number
  budget_currency?: string
  first_name?: string
  last_name?: string
  phone?: string
  comment?: string
  locale?: string
  consent?: boolean
  trip?: ILeadTripInput
}

export function assertRequest(input: ILeadInput, needsConsent: boolean): void {
  if (!text(input.first_name, 120)) throw new BadRequestException('A first name is required')
  if (!text(input.phone, 40)) throw new BadRequestException('A phone number is required')
  if (needsConsent && input.consent !== true) throw new BadRequestException('Consent to the processing of personal data is required')
}

export const LEAD_SORTS = {
  order: 'lead.orderId',
  created: 'lead.createdAt',
  client: 'lead.firstName',
  phone: 'lead.phone',
  tour: 'lead.hotelName',
  dates: 'lead.checkIn',
  party: 'lead.adults',
  price: 'lead.priceAmount',
  supplier: 'lead.supplierName',
  status: 'lead.status',
} as const

export type LeadSort = keyof typeof LEAD_SORTS

export interface ILeadQuery {
  status?: string
  q?: string
  sort?: string
  dir?: string
  manager?: string
  archived?: string
}

export interface IStaffMember {
  uuid: string
  name: string
  role: string
}

export interface ILeadEventPayload {
  kind: string
  from: string | null
  to: string | null
  from_name: string | null
  to_name: string | null
  subject: string | null
  actor_id: string | null
  actor_name: string | null
  at: string
}

export interface ILeadPatch {
  status?: string
  reject_reason?: string
  channel?: string
  destination?: string
  planned_dates?: string
  adults?: number
  children_ages?: unknown
  budget_amount?: number | null
  budget_currency?: string
  manager_id?: string | null
  first_name?: string
  last_name?: string
  phone?: string
  comment?: string
  trip?: ILeadTripInput | null
}

export interface ILeadOrderRef {
  ref: string
  status: string
  createdAt: Date
}

export interface ILeadAccount {
  first_name: string
  last_name: string
  phone: string
  email: string
}

export interface ILeadRelated {
  uuid: string
  ref: string
  status: string
  visible: boolean
  archived_at: string | null
  destination: string
  hotel_name: string
  check_in: string | null
  nights: number
  manager_name: string
  orders: Array<{ ref: string, status: string }>
  created_at: string
}

export interface ILeadPayload {
  uuid: string
  /** Only on the archive list: money was recorded on one of its orders, so the lead can't be deleted. */
  has_payments?: boolean
  archived_at: string | null
  order_id: number
  ref: string
  first_response_at: string | null
  consent_at: string | null
  source: string
  status: string
  reject_reason: string
  channel: string
  destination: string
  planned_dates: string
  party_size: number
  budget_amount: number | null
  budget_currency: string
  manager_id: string | null
  manager_name: string
  user_id: string | null
  account: ILeadAccount | null
  first_name: string
  last_name: string
  phone: string
  comment: string
  locale: string
  hotel_name: string
  supplier_name: string
  check_in: string | null
  nights: number
  adults: number
  children: number
  children_ages: number[]
  price_amount: number | null
  price_currency: string
  route_from: string
  route_to: string
  trip: Record<string, unknown>
  created_at: string
  updated_at: string
}

const MAX_COMMENT = 2000

const PERSON_KINDS: string[] = [LeadEventKind.Created, LeadEventKind.Taken, LeadEventKind.Assigned, LeadEventKind.OrderAssigned]

const displayName = (user: Pick<UserEntity, 'firstName' | 'lastName' | 'email'>): string =>
  [user.firstName, user.lastName].filter(Boolean).join(' ') || (user.email ?? '')

const PHONE_FRAGMENT_MIN = 4

const responded = (lead: LeadEntity): void => {
  if (!lead.firstResponseAt) lead.firstResponseAt = new Date()
}

const text = (value: unknown, limit = 160): string =>
  typeof value === 'string' ? value.trim().slice(0, limit) : ''

const asDate = (value: unknown): string | null =>
  /^\d{4}-\d{2}-\d{2}$/.test(String(value ?? '')) ? String(value) : null

const count = (value: unknown): number =>
  Number.isFinite(Number(value)) ? Math.max(0, Math.trunc(Number(value))) : 0

const tripParty = (trip: ILeadTripInput): Partial<LeadEntity> =>
  partyOf(count(trip.adults), agesOf(trip.kid_ages), count(trip.children))

const PHONE_KEY_SQL = `(case when length(regexp_replace(lead.phone, '\\D', '', 'g')) = 9
  then '998' || regexp_replace(lead.phone, '\\D', '', 'g')
  else regexp_replace(lead.phone, '\\D', '', 'g') end)`

const tripColumns = (trip: ILeadTripInput): Partial<LeadEntity> => {
  const amount = Number(trip.price_amount)

  return {
    hotelName: text(trip.hotel_name, 240),
    supplierName: text(trip.supplier_name, 120),
    checkIn: asDate(trip.check_in),
    nights: count(trip.nights),
    priceAmount: Number.isFinite(amount) && amount > 0 ? String(amount) : null,
    priceCurrency: text(trip.price_currency, 8),
    routeFrom: text(trip.route_from, 120),
    routeTo: text(trip.route_to, 120),
    trip: trip as Record<string, unknown>,
  }
}

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Injectable()
export class LeadsService {
  constructor(
    @InjectRepository(LeadEntity)
    private readonly leads: Repository<LeadEntity>,
    @InjectRepository(LeadEventEntity)
    private readonly events: Repository<LeadEventEntity>,
    @InjectRepository(UserEntity)
    private readonly users: Repository<UserEntity>,
    private readonly privacy: SupplierPrivacyService,
  ) {}

  private guard: ((leadId: string, next: string) => Promise<void>) | null = null

  private restoreTrip(trip: ILeadTripInput): ILeadTripInput {
    const privacy = this.privacy.privacy()
    const raw = trip as Record<string, unknown>

    if (raw.product === 'esim') return this.esimTrip(trip)

    const offerId = privacy.realOfferId(raw.offer_id)
    const fromOffer = typeof offerId === 'string' ? privacy.realId(offerId.split(':')[0]) : null
    const supplierId = privacy.realId(typeof raw.supplier_id === 'string' ? raw.supplier_id : null) ?? fromOffer

    if (!supplierId && offerId === raw.offer_id) return trip

    return {
      ...trip,
      ...(typeof offerId === 'string' ? { offer_id: offerId } : {}),
      ...(supplierId ? { supplier_id: supplierId, supplier_name: trip.supplier_name || this.privacy.supplierName(supplierId) || undefined } : {}),
    } as ILeadTripInput
  }

  private esimTrip(trip: ILeadTripInput): ILeadTripInput {
    const slug = esimSupplierSlug()

    const name = slug ? this.privacy.operatorName(slug) : null

    return { ...trip, ...(name ? { supplier_id: slug } : {}), supplier_name: name ?? slug ?? '' } as ILeadTripInput
  }

  registerStatusGuard(guard: (leadId: string, next: string) => Promise<void>): void {
    this.guard = guard
  }

  private ordersOf: ((leadId: string) => Promise<ILeadOrderRef[]>) | null = null

  registerOrdersReader(reader: (leadId: string) => Promise<ILeadOrderRef[]>): void {
    this.ordersOf = reader
  }

  async newRequest(id: string, viewer: IViewer): Promise<ILeadPayload> {
    const lead = await this.visible(id, viewer)
    const previousRef = reference(LEAD_PREFIX, Number(lead.orderId ?? 0), lead.createdAt)

    const created = await this.leads.manager.transaction(async (manager) => {
      const leads = manager.getRepository(LeadEntity)
      const saved = await leads.save(leads.create({
        status: LeadStatus.InProgress,
        source: LeadSource.Manual,
        channel: 'manual',
        firstName: lead.firstName,
        lastName: lead.lastName,
        phone: lead.phone,
        locale: lead.locale,
        userId: lead.userId,
        managerId: viewer.id,
        firstResponseAt: new Date(),
        consentAt: lead.consentAt,
        ...partyOf(lead.adults, lead.childrenAges ?? [], lead.children),
      }))
      const stored = await leads.findOneOrFail({ where: { id: saved.id } })
      const ref = reference(LEAD_PREFIX, Number(stored.orderId ?? 0), stored.createdAt)

      await this.record(manager, stored.id, LeadEventKind.Created, { from: lead.id, to: viewer.id, subject: previousRef, actorId: viewer.id })
      await this.record(manager, lead.id, LeadEventKind.NextRequest, { to: stored.id, subject: ref, actorId: viewer.id })

      return stored
    })

    return this.one(created.id, viewer)
  }

  async related(id: string, viewer: IViewer): Promise<ILeadRelated[]> {
    const lead = await this.visible(id, viewer)
    const key = phoneKey(lead.phone)
    const matches: string[] = []

    if (lead.userId) matches.push('lead.userId = :user')
    if (key) matches.push(`${PHONE_KEY_SQL} = :key`)
    if (!matches.length) return []

    const rows = await this.leads.createQueryBuilder('lead')
      .where('lead.id <> :id', { id })
      .andWhere(`(${matches.join(' or ')})`, { user: lead.userId, key })
      .orderBy('lead.createdAt', 'DESC')
      .take(20)
      .getMany()

    const [names, orders] = await Promise.all([
      this.namesOf(rows.map(row => row.managerId)),
      Promise.all(rows.map(row => this.ordersOf?.(row.id) ?? Promise.resolve([] as ILeadOrderRef[]))),
    ])

    return rows.map((row, index) => ({
      uuid: row.id,
      ref: reference(LEAD_PREFIX, Number(row.orderId ?? 0), row.createdAt),
      status: row.status,
      visible: canSeeLead(viewer, row),
      archived_at: row.archivedAt ? row.archivedAt.toISOString() : null,
      destination: row.destination ?? '',
      hotel_name: row.hotelName,
      check_in: row.checkIn,
      nights: row.nights,
      manager_name: row.managerId ? names.get(row.managerId) ?? '' : '',
      orders: orders[index].map(order => ({ ref: order.ref, status: order.status })),
      created_at: row.createdAt.toISOString(),
    }))
  }

  async quoteAnswered(leadId: string, clientId: string, answer: { accepted: boolean, title: string, trip: ILeadTripInput }): Promise<void> {
    const lead = await this.leads.findOne({ where: { id: leadId } })

    if (!lead || lead.userId !== clientId) throw new NotFoundException('Lead not found')

    await this.leads.manager.transaction(async (manager) => {
      await this.record(manager, lead.id, answer.accepted ? LeadEventKind.QuoteAccepted : LeadEventKind.QuoteDeclined, {
        subject: answer.title,
        actorId: clientId,
      })

      if (!answer.accepted || lead.archivedAt || !text(answer.trip.hotel_name, 240)) return

      Object.assign(lead, tripColumns(this.restoreTrip(answer.trip)))

      if (count(answer.trip.adults)) Object.assign(lead, tripParty(answer.trip))
      if (!lead.destination) lead.destination = text(answer.trip.route_to_label, 120) || lead.routeTo

      lead.updatedAt = new Date()

      await manager.getRepository(LeadEntity).save(lead)
    })
  }

  async submit(
    input: ILeadInput,
    source = LeadSource.Site,
    userId: string | null = null,
    actorId: string | null = null,
    signedIn = Boolean(userId),
  ): Promise<{ uuid: string, order_id: number }> {
    const firstName = text(input.first_name, 120)
    const phone = text(input.phone, 40)

    assertRequest(input, source === LeadSource.Site && !signedIn)

    const trip = input.trip ?? {}
    const ages = agesOf(input.children_ages ?? trip.kid_ages)
    const adults = count(input.adults) || count(trip.adults) || (ages.length ? 0 : count(input.party_size))

    const manual = source === LeadSource.Manual && Boolean(actorId)

    const lead = this.leads.create({
      status: manual ? LeadStatus.InProgress : LeadStatus.New,
      firstResponseAt: manual ? new Date() : null,
      source,
      firstName,
      lastName: text(input.last_name, 120),
      phone,
      comment: text(input.comment, MAX_COMMENT),
      locale: text(input.locale, 8) || 'ru',
      channel: text(input.channel, 24) || (source === LeadSource.Manual ? 'manual' : 'site'),
      destination: text(input.destination, 120) || text(trip.route_to_label, 120) || text(trip.route_to, 120),
      plannedDates: text(input.planned_dates, 120),
      budgetAmount: Number.isFinite(Number(input.budget_amount)) && Number(input.budget_amount) > 0
        ? String(input.budget_amount)
        : null,
      budgetCurrency: text(input.budget_currency, 8),
      managerId: source === LeadSource.Manual ? actorId : null,
      userId,
      ...tripColumns(this.restoreTrip(trip)),
      ...partyOf(adults, ages, count(trip.children)),
      consentAt: input.consent === true ? new Date() : null,
    })

    const saved = await this.leads.save(lead)
    const stored = await this.leads.findOne({ where: { id: saved.id } })

    await this.record(this.events.manager, saved.id, LeadEventKind.Created, {
      to: saved.managerId,
      actorId: actorId ?? userId,
    })

    return { uuid: saved.id, order_id: Number(stored?.orderId ?? 0) }
  }

  async one(id: string, viewer: IViewer): Promise<ILeadPayload> {
    const lead = await this.visible(id, viewer)

    return (await this.present([lead]))[0]
  }

  async list(query: ILeadQuery, viewer: IViewer): Promise<ILeadPayload[]> {
    const rows = await this.filtered(query, viewer).take(500).getMany()

    return this.present(rows)
  }

  async page(
    query: ILeadQuery,
    request: IPageRequest,
    viewer: IViewer,
  ): Promise<IPage<ILeadPayload, { all: number, fresh: number, free: number, mine: number }>> {
    const [rows, total] = await this.filtered(query, viewer).skip(request.skip).take(request.perPage).getManyAndCount()
    const scope = { archived: query.archived }
    const [all, fresh, free, mine, payloads, paid] = await Promise.all([
      this.filtered(scope, viewer).getCount(),
      this.filtered({ ...scope, status: LeadStatus.New }, viewer).getCount(),
      this.filtered({ ...scope, manager: 'none' }, viewer).getCount(),
      this.filtered({ ...scope, manager: 'me' }, viewer).getCount(),
      this.present(rows),
      query.archived === '1' ? this.paidLeadIds(rows.map(row => row.id)) : Promise.resolve(null),
    ])
    const items = paid ? payloads.map(item => ({ ...item, has_payments: paid.has(item.uuid) })) : payloads

    return pageOf(items, total, request, { all, fresh, free, mine })
  }

  private filtered(query: ILeadQuery, viewer: IViewer) {
    const column = LEAD_SORTS[query.sort as LeadSort] ?? LEAD_SORTS.order
    const direction = query.dir === 'asc' ? 'ASC' : 'DESC'

    const builder = this.leads.createQueryBuilder('lead')

    builder.andWhere(query.archived === '1' ? 'lead.archivedAt is not null' : 'lead.archivedAt is null')

    if (!seesAllLeads(viewer)) {
      builder.andWhere(new Brackets((where) => {
        where
          .where('lead.managerId = :viewer', { viewer: viewer.id })
          .orWhere('(lead.managerId is null and lead.status in (:...queue))', { queue: QUEUE_STATUSES })
      }))
    }

    if (query.manager === 'me') builder.andWhere('lead.managerId = :me', { me: viewer.id })
    else if (query.manager === 'none') builder.andWhere('lead.managerId is null')
    else if (query.manager && /^[0-9a-f-]{36}$/i.test(query.manager)) {
      builder.andWhere('lead.managerId = :manager', { manager: query.manager })
    }

    if (query.status && LEAD_STATUSES.includes(query.status as LeadStatus)) {
      builder.andWhere('lead.status = :status', { status: query.status })
    }

    const needle = (query.q ?? '').trim()
    const byRef = numberFromReference(needle, LEAD_PREFIX)

    if (byRef !== null) {
      builder.andWhere('lead.orderId = :number', { number: byRef })
    }
    else if (needle) {
      const like = `%${needle.toLowerCase()}%`
      const digits = needle.replace(/\D/g, '')

      builder.andWhere(new Brackets((where) => {
        where
          .where('lower(lead.firstName) like :like', { like })
          .orWhere('lower(lead.lastName) like :like', { like })
          .orWhere('lower(lead.hotelName) like :like', { like })
          .orWhere('lower(lead.supplierName) like :like', { like })
          .orWhere('cast(lead.orderId as text) like :like', { like })

        if (digits.length >= PHONE_FRAGMENT_MIN) {
          where.orWhere('lead.phone like :phone', { phone: `%${digits}%` })
        }
      }))
    }

    return builder
      .orderBy(column, direction, 'NULLS LAST')
      .addOrderBy('lead.orderId', 'DESC')
  }

  async patch(id: string, input: ILeadPatch, viewer: IViewer): Promise<ILeadPayload> {
    const lead = await this.visible(id, viewer)

    if (input.reject_reason !== undefined && input.reject_reason !== '' && !isRejectReason(input.reject_reason)) {
      throw new BadRequestException('Choose a refusal reason from the list')
    }

    if (input.status === LeadStatus.Rejected && lead.status !== LeadStatus.Rejected && !isRejectReason(input.reject_reason ?? lead.rejectReason)) {
      throw new BadRequestException('Choose a refusal reason from the list')
    }

    const noted = input.comment !== undefined && Boolean(text(input.comment, MAX_COMMENT)) && text(input.comment, MAX_COMMENT) !== lead.comment

    return this.leads.manager.transaction(async (manager) => {
      let handed = false
      let moved = false

      if (input.manager_id !== undefined && (input.manager_id || null) !== lead.managerId) {
        await this.reassign(manager, lead, input.manager_id || null, viewer)

        handed = Boolean(lead.managerId)
      }

      if (input.status !== undefined && input.status !== lead.status) {
        if (!LEAD_STATUSES.includes(input.status as LeadStatus)) {
          throw new BadRequestException('Unknown status')
        }

        const allowed = LEAD_TRANSITIONS[lead.status as LeadStatus] ?? []

        if (!allowed.includes(input.status as LeadStatus)) {
          throw new ConflictException(`A lead cannot go from ${lead.status} to ${input.status}`)
        }

        await this.guard?.(id, input.status)

        if (lead.status === LeadStatus.New && !lead.firstResponseAt) lead.firstResponseAt = new Date()

        if (!lead.managerId) await this.assign(manager, lead, viewer.id, LeadEventKind.Taken, viewer.id)

        await this.record(manager, lead.id, LeadEventKind.Status, {
          from: lead.status,
          to: input.status,
          actorId: viewer.id,
        })

        lead.status = input.status
        moved = true
      }

      if (!moved && noted && autoPath(lead.status, 'noted').length) {
        if (!lead.managerId) await this.assign(manager, lead, viewer.id, LeadEventKind.Taken, viewer.id)

        responded(lead)

        await this.follow(manager, lead, 'noted', viewer.id)
      }
      else if (!moved && handed) {
        await this.follow(manager, lead, 'taken', viewer.id)
      }

      if (input.comment !== undefined) lead.comment = text(input.comment, MAX_COMMENT)
      if (input.reject_reason !== undefined) lead.rejectReason = text(input.reject_reason, 500)
      if (input.channel !== undefined) lead.channel = text(input.channel, 24)
      if (input.destination !== undefined) lead.destination = text(input.destination, 120)
      if (input.planned_dates !== undefined) lead.plannedDates = text(input.planned_dates, 120)
      if (input.budget_currency !== undefined) lead.budgetCurrency = text(input.budget_currency, 8)
      if (input.first_name !== undefined) lead.firstName = text(input.first_name, 120)
      if (input.last_name !== undefined) lead.lastName = text(input.last_name, 120)
      if (input.phone !== undefined) lead.phone = text(input.phone, 40)

      if (input.budget_amount !== undefined) {
        lead.budgetAmount = input.budget_amount === null ? null : String(input.budget_amount)
      }

      if (input.adults !== undefined || input.children_ages !== undefined) {
        const ages = input.children_ages === undefined ? lead.childrenAges ?? [] : agesOf(input.children_ages)
        const adults = input.adults === undefined ? lead.adults : count(input.adults)

        Object.assign(lead, partyOf(adults, ages))
      }

      if (input.trip === null) Object.assign(lead, tripColumns({}))

      if (input.trip && typeof input.trip === 'object') {
        if (!text(input.trip.hotel_name, 240)) throw new BadRequestException('A tour needs a hotel')

        Object.assign(lead, tripColumns(this.restoreTrip(input.trip)))

        if (count(input.trip.adults)) Object.assign(lead, tripParty(input.trip))
        if (!lead.destination) lead.destination = text(input.trip.route_to_label, 120) || lead.routeTo
      }

      lead.updatedAt = new Date()

      await manager.getRepository(LeadEntity).save(lead)

      return lead
    }).then(async saved => (await this.present([saved]))[0])
  }

  async take(id: string, viewer: IViewer): Promise<ILeadPayload> {
    const lead = await this.visible(id, viewer)

    if (lead.managerId && lead.managerId !== viewer.id) {
      throw new ConflictException('This lead is already handled by another manager')
    }

    if (!lead.managerId) {
      await this.leads.manager.transaction(async (manager) => {
        await this.assign(manager, lead, viewer.id, LeadEventKind.Taken, viewer.id)

        responded(lead)

        await this.follow(manager, lead, 'taken', viewer.id)

        lead.updatedAt = new Date()

        await manager.getRepository(LeadEntity).save(lead)
      })
    }

    return (await this.present([lead]))[0]
  }

  async orderPlaced(manager: EntityManager, lead: LeadEntity, viewer: IViewer): Promise<void> {
    if (!lead.managerId) await this.assign(manager, lead, viewer.id, LeadEventKind.Taken, viewer.id)

    responded(lead)

    await this.follow(manager, lead, 'ordered', viewer.id)

    lead.updatedAt = new Date()

    await manager.getRepository(LeadEntity).save(lead)
  }

  async quoted(leadId: string, viewer: IViewer): Promise<void> {
    await this.leads.manager.transaction(async (manager) => {
      const repository = manager.getRepository(LeadEntity)
      const lead = await repository.findOne({ where: { id: leadId } })

      if (!lead || lead.archivedAt || !autoPath(lead.status, 'quoted').length) return

      if (!lead.managerId) await this.assign(manager, lead, viewer.id, LeadEventKind.Taken, viewer.id)

      responded(lead)

      await this.follow(manager, lead, 'quoted', viewer.id)

      lead.updatedAt = new Date()

      await repository.save(lead)
    })
  }

  async follow(manager: EntityManager, lead: LeadEntity, trigger: LeadTrigger, actorId: string | null): Promise<boolean> {
    const path = autoPath(lead.status, trigger)

    for (const next of path) {
      await this.record(manager, lead.id, LeadEventKind.Status, { from: lead.status, to: next, actorId })

      lead.status = next
    }

    return path.length > 0
  }

  async history(id: string, viewer: IViewer): Promise<ILeadEventPayload[]> {
    await this.visible(id, viewer)

    const rows = await this.events.find({ where: { leadId: id }, order: { createdAt: 'ASC' } })
    const people = rows.flatMap(row => [row.actorId, ...(PERSON_KINDS.includes(row.kind) ? [row.fromValue, row.toValue] : [])])
    const names = await this.namesOf(people)
    const person = (kind: string, value: string | null) =>
      PERSON_KINDS.includes(kind) && value ? names.get(value) ?? null : null

    return rows.map(row => ({
      kind: row.kind,
      from: row.fromValue,
      to: row.toValue,
      from_name: person(row.kind, row.fromValue),
      to_name: person(row.kind, row.toValue),
      subject: row.subject,
      actor_id: row.actorId,
      actor_name: row.actorId ? names.get(row.actorId) ?? null : null,
      at: row.createdAt.toISOString(),
    }))
  }

  async staff(): Promise<IStaffMember[]> {
    const rows = await this.users.find({
      where: { role: In(LEAD_HOLDERS), archivedAt: IsNull() },
      select: { id: true, firstName: true, lastName: true, email: true, role: true },
      order: { firstName: 'ASC', lastName: 'ASC' },
    })

    return rows.map(row => ({ uuid: row.id, name: displayName(row), role: row.role }))
  }

  async record(
    manager: EntityManager,
    leadId: string,
    kind: LeadEventKind,
    change: { from?: string | null, to?: string | null, subject?: string | null, actorId: string | null },
  ): Promise<void> {
    await manager.getRepository(LeadEventEntity).save({
      leadId,
      kind,
      fromValue: change.from ?? null,
      toValue: change.to ?? null,
      subject: change.subject ?? null,
      actorId: change.actorId,
    })
  }

  async namesOf(ids: Array<string | null | undefined>): Promise<Map<string, string>> {
    const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))]

    if (!wanted.length) return new Map()

    const rows = await this.users.find({
      where: { id: In(wanted) },
      select: { id: true, firstName: true, lastName: true, email: true },
    })

    return new Map(rows.map(row => [row.id, displayName(row)]))
  }

  private async present(rows: LeadEntity[]): Promise<ILeadPayload[]> {
    const [names, accounts] = await Promise.all([
      this.namesOf(rows.map(row => row.managerId)),
      this.accountsOf(rows.map(row => row.userId)),
    ])

    return rows.map(row => this.toPayload(row, names, row.userId ? accounts.get(row.userId) ?? null : null))
  }

  private async accountsOf(ids: Array<string | null | undefined>): Promise<Map<string, ILeadAccount>> {
    const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))]

    if (!wanted.length) return new Map()

    const rows = await this.users.find({
      where: { id: In(wanted) },
      select: { id: true, firstName: true, lastName: true, email: true, phoneNumber: true },
    })

    return new Map(rows.map(row => [row.id, {
      first_name: row.firstName ?? '',
      last_name: row.lastName ?? '',
      phone: row.phoneNumber ?? '',
      email: row.email ?? '',
    }]))
  }

  async assertStaff(id: string): Promise<void> {
    const found = await this.users.findOne({ where: { id, role: In(LEAD_HOLDERS), archivedAt: IsNull() }, select: { id: true } })

    if (!found) throw new BadRequestException('A lead can only go to an agent or a manager')
  }

  private async visible(id: string, viewer: IViewer): Promise<LeadEntity> {
    const lead = await this.leads.findOne({ where: { id } })

    if (!lead || !canSeeLead(viewer, lead)) throw new NotFoundException('Lead not found')

    return lead
  }

  private async reassign(manager: EntityManager, lead: LeadEntity, target: string | null, viewer: IViewer): Promise<void> {
    if (!can(viewer.role, 'leads.assign')) throw new ForbiddenException('Only a manager can reassign a lead')

    if (target) await this.assertStaff(target)

    await this.assign(manager, lead, target, LeadEventKind.Assigned, viewer.id)
  }

  private async assign(
    manager: EntityManager,
    lead: LeadEntity,
    target: string | null,
    kind: LeadEventKind,
    actorId: string,
  ): Promise<void> {
    const previous = lead.managerId

    await manager.query(
      `update orders set manager_id = $1, updated_at = now()
       where lead_id = $2 and (manager_id is null or manager_id = $3)`,
      [target, lead.id, previous],
    )

    await this.record(manager, lead.id, kind, { from: previous, to: target, actorId })

    lead.managerId = target
  }

  async handOver(fromId: string, toId: string | null, actorId: string): Promise<number> {
    const rows = await this.leads.find({ where: { managerId: fromId, archivedAt: IsNull() } })

    await this.leads.manager.transaction(async (manager) => {
      for (const lead of rows) {
        await this.assign(manager, lead, toId, LeadEventKind.Assigned, actorId)

        if (toId) await this.follow(manager, lead, 'taken', actorId)

        lead.updatedAt = new Date()

        await manager.getRepository(LeadEntity).save(lead)
      }

      await manager.query(
        `update orders set manager_id = $1, updated_at = now()
         where manager_id = $2 and archived_at is null and status not in ('completed', 'cancelled')`,
        [toId, fromId],
      )
    })

    return rows.length
  }

  async archive(id: string, viewer: IViewer): Promise<ILeadPayload> {
    return this.setArchived(id, viewer, true)
  }

  private async paidLeadIds(leadIds: string[]): Promise<Set<string>> {
    if (!leadIds.length) return new Set()

    const rows = await this.leads.query(
      `select distinct o.lead_id as id from orders o where o.lead_id = any($1::uuid[]) and ${orderHasMoney('o.id')}`,
      [leadIds],
    ) as Array<{ id: string }>

    return new Set(rows.map(row => row.id))
  }

  private readonly removalHooks: ILeadRemovalHook[] = []

  onRemove(hook: ILeadRemovalHook): void {
    this.removalHooks.push(hook)
  }

  async remove(id: string, viewer: IViewer): Promise<void> {
    const lead = await this.visible(id, viewer)

    assertArchived(lead.archivedAt)

    for (const hook of this.removalHooks) await hook.check(id)
    for (const hook of this.removalHooks) await hook.purge(id)

    await this.leads.delete({ id })
  }

  async restore(id: string, viewer: IViewer): Promise<ILeadPayload> {
    return this.setArchived(id, viewer, false)
  }

  private async setArchived(id: string, viewer: IViewer, archived: boolean): Promise<ILeadPayload> {
    await this.visible(id, viewer)

    await this.leads.manager.transaction(async (manager) => {
      const leads = manager.getRepository(LeadEntity)
      const lead = await leads.findOne({ where: { id } })

      if (!lead) throw new NotFoundException('Lead not found')
      if (Boolean(lead.archivedAt) === archived) return

      lead.archivedAt = archived ? new Date() : null
      lead.archivedBy = archived ? viewer.id : null
      lead.updatedAt = new Date()

      await leads.save(lead)
      await this.record(manager, id, archived ? LeadEventKind.Archived : LeadEventKind.Restored, { actorId: viewer.id })
    })

    return this.one(id, viewer)
  }

  private toPayload(row: LeadEntity, names: Map<string, string>, account: ILeadAccount | null): ILeadPayload {
    return {
      uuid: row.id,
      order_id: Number(row.orderId ?? 0),
      ref: reference(LEAD_PREFIX, Number(row.orderId ?? 0), row.createdAt),
      first_response_at: row.firstResponseAt ? row.firstResponseAt.toISOString() : null,
      consent_at: row.consentAt ? row.consentAt.toISOString() : null,
      archived_at: row.archivedAt ? row.archivedAt.toISOString() : null,
      source: row.source,
      status: row.status,
      reject_reason: row.rejectReason ?? '',
      channel: row.channel ?? 'site',
      destination: row.destination ?? '',
      planned_dates: row.plannedDates ?? '',
      party_size: row.partySize ?? 0,
      budget_amount: row.budgetAmount === null ? null : Number(row.budgetAmount),
      budget_currency: row.budgetCurrency ?? '',
      manager_id: row.managerId,
      manager_name: row.managerId ? names.get(row.managerId) ?? '' : '',
      user_id: row.userId,
      account,
      first_name: account?.first_name || row.firstName,
      last_name: account?.last_name || row.lastName,
      phone: account?.phone || row.phone,
      comment: row.comment,
      locale: row.locale,
      hotel_name: row.hotelName,
      supplier_name: row.supplierName,
      check_in: row.checkIn,
      nights: row.nights,
      adults: row.adults,
      children: row.children,
      children_ages: row.childrenAges ?? [],
      price_amount: row.priceAmount === null ? null : Number(row.priceAmount),
      price_currency: row.priceCurrency,
      route_from: row.routeFrom,
      route_to: row.routeTo,
      trip: row.trip ?? {},
      created_at: row.createdAt.toISOString(),
      updated_at: row.updatedAt.toISOString(),
    }
  }
}
