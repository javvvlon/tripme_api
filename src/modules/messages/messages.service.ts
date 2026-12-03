import { ForbiddenException, Inject, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { DataSource, In, Repository } from 'typeorm'
import { UserEntity } from '~/modules/auth/entities'
import { UserRole } from '~/modules/auth/contracts/auth'
import { canSeeLead, seesEveryone } from '~/modules/leads/lead.access'
import type { IViewer } from '~/modules/leads/lead.access'
import { MESSENGER } from '~/shared/messaging/messenger'
import type { IMessenger } from '~/shared/messaging/messenger'
import { messageText } from '~/shared/messaging/templates'
import { smsNotificationsOn } from '~/shared/messaging/sms.rules'
import { siteUrl } from '~/modules/esim/esim.links'
import { routeOf } from '~/modules/notifications/notification.rules'
import { ConversationEntity, MessageEntity } from './message.entities'
import { AuthorRole, REPLY_WINDOW_MS, inboxSearch, maskPhone, messageBody, unreadFor } from './message.rules'
import { MessageKind, decide, decisionReply, quoteVariants } from './quote.rules'
import type { IQuoteData, VariantDecision } from './quote.rules'
import { LeadEntity } from '~/modules/leads/lead.entity'
import { LeadsService } from '~/modules/leads/leads.service'
import { LEAD_PREFIX, ORDER_PREFIX, reference } from '~/shared/helpers/reference'
import { MessagesHub } from './messages.hub'
import { OperatorEntity } from '~/modules/operators/operator.entity'
import { findSupplierMention } from '~/shared/helpers/brand'

export interface IMessagePayload {
  id: string
  author: string
  author_name: string
  body: string
  kind: string
  order_id: string | null
  quote: IQuoteData | null
  created_at: string
}

export interface IQuoteInput {
  body?: string
  lead_id?: string
  locale?: string
  variants?: unknown
}

export interface IThreadPayload {
  client: { id: string, name: string, email: string, phone: string }
  messages: IMessagePayload[]
  unread: number
}

export interface IInboxRow {
  client_id: string
  name: string
  email: string
  phone: string
  last_body: string
  last_author: string
  last_message_at: string | null
  unread: number
  awaiting_since: string | null
  ref: { kind: 'order' | 'lead', id: string, label: string, status: string } | null
  manager: { id: string, name: string } | null
}

interface IInboxSqlRow {
  client_id: string
  name: string | null
  email: string | null
  phone: string | null
  last_message_at: Date | null
  last_body: string | null
  last_author: string | null
  unread: string
  awaiting_since: Date | null
  order_id: string | null
  order_no: string | null
  order_status: string | null
  order_created_at: Date | null
  lead_id: string | null
  lead_no: string | null
  lead_status: string | null
  lead_created_at: Date | null
  manager_id: string | null
  manager_name: string | null
}

const iso = (value: Date | null): string | null => (value ? new Date(value).toISOString() : null)

function inboxRef(row: IInboxSqlRow): IInboxRow['ref'] {
  if (row.order_id) {
    return { kind: 'order', id: row.order_id, label: reference(ORDER_PREFIX, Number(row.order_no ?? 0), row.order_created_at ?? new Date()), status: row.order_status ?? '' }
  }

  if (row.lead_id) {
    return { kind: 'lead', id: row.lead_id, label: reference(LEAD_PREFIX, Number(row.lead_no ?? 0), row.lead_created_at ?? new Date()), status: row.lead_status ?? '' }
  }

  return null
}

function inboxRow(row: IInboxSqlRow): IInboxRow {
  return {
    client_id: row.client_id,
    name: row.name || row.email || maskPhone(row.phone) || '',
    email: row.email ?? '',
    phone: maskPhone(row.phone),
    last_body: row.last_body ?? '',
    last_author: row.last_author ?? '',
    last_message_at: iso(row.last_message_at),
    unread: Number(row.unread),
    awaiting_since: iso(row.awaiting_since),
    ref: inboxRef(row),
    manager: row.manager_id ? { id: row.manager_id, name: row.manager_name ?? '' } : null,
  }
}

const THREAD_LIMIT = 300

const OPERATOR_TERMS_TTL_MS = 5 * 60 * 1000

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Injectable()
export class MessagesService {
  constructor(
    @InjectRepository(ConversationEntity) private readonly conversations: Repository<ConversationEntity>,
    @InjectRepository(MessageEntity) private readonly messages: Repository<MessageEntity>,
    @InjectRepository(UserEntity) private readonly users: Repository<UserEntity>,
    @InjectRepository(LeadEntity) private readonly leads: Repository<LeadEntity>,
    @InjectRepository(OperatorEntity) private readonly operators: Repository<OperatorEntity>,
    private readonly leadsService: LeadsService,
    private readonly dataSource: DataSource,
    @Inject(MESSENGER) private readonly messenger: IMessenger,
    private readonly hub: MessagesHub,
  ) {}

  private terms: { at: number, list: string[] } | null = null

  private async operatorTerms(): Promise<string[]> {
    if (this.terms && Date.now() - this.terms.at < OPERATOR_TERMS_TTL_MS) return this.terms.list

    const rows = await this.operators.find({ select: { slug: true, name: true, tin: true } })
    const list = [...new Set(rows
      .flatMap(row => [row.name, row.name.replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2'), row.slug, row.tin])
      .map(value => (value ?? '').trim())
      .filter(value => value.length >= 3))]

    this.terms = { at: Date.now(), list }

    return list
  }

  private async assertNoOperator(texts: string[]): Promise<void> {
    const terms = await this.operatorTerms()

    for (const text of texts) {
      const term = findSupplierMention(text, terms)

      if (term) {
        throw new UnprocessableEntityException({ statusCode: 422, code: 'operator_named', term, message: 'A message to a client cannot name a tour operator' })
      }
    }
  }

  private readonly staffListeners: Array<(message: MessageEntity) => Promise<void>> = []

  onStaffMessage(listener: (message: MessageEntity) => Promise<void>): void {
    this.staffListeners.push(listener)
  }

  private readonly clientListeners: Array<(message: MessageEntity) => Promise<void>> = []

  onClientMessage(listener: (message: MessageEntity) => Promise<void>): void {
    this.clientListeners.push(listener)
  }

  async clientThread(clientId: string): Promise<IThreadPayload> {
    const thread = await this.thread(clientId)

    await this.markRead(clientId, 'client')

    return thread
  }

  async staffThread(viewer: IViewer, clientId: string): Promise<IThreadPayload> {
    await this.assertStaffSees(viewer, clientId)

    const thread = await this.thread(clientId, 'staff')

    await this.markRead(clientId, 'staff')

    return thread
  }

  async postAsClient(clientId: string, raw: unknown): Promise<IMessagePayload> {
    const message = await this.post(clientId, AuthorRole.Client, clientId, messageBody(raw))

    this.clientMessaged(message)

    return this.announce(message)
  }

  async postAsStaff(viewer: IViewer, clientId: string, raw: unknown): Promise<IMessagePayload> {
    await this.assertStaffSees(viewer, clientId)

    const body = messageBody(raw)

    await this.assertNoOperator([body])

    const message = await this.post(clientId, AuthorRole.Staff, viewer.id, body)

    await this.markRead(clientId, 'staff')
    void this.alertClient(clientId).catch(() => undefined)
    this.staffMessaged(message)

    return this.announce(message)
  }

  async postQuote(viewer: IViewer, clientId: string, input: IQuoteInput): Promise<IMessagePayload> {
    await this.assertStaffSees(viewer, clientId)

    const lead = input.lead_id ? await this.leads.findOne({ where: { id: input.lead_id } }) : null

    if (!lead || lead.userId !== clientId || !canSeeLead(viewer, lead)) throw new NotFoundException('Lead not found')

    const data: IQuoteData = {
      lead_id: lead.id,
      lead_ref: reference(LEAD_PREFIX, Number(lead.orderId ?? 0), lead.createdAt),
      locale: ['ru', 'uz', 'en'].includes(String(input.locale)) ? String(input.locale) : 'ru',
      variants: quoteVariants(input.variants),
    }
    const body = messageBody(input.body)

    await this.assertNoOperator([body, ...data.variants.flatMap(variant => [variant.title, variant.summary])])

    const message = await this.post(clientId, AuthorRole.Staff, viewer.id, body, null, MessageKind.Quote, data)

    await this.leadsService.quoted(lead.id, viewer)
    await this.markRead(clientId, 'staff')
    void this.alertClient(clientId).catch(() => undefined)
    this.staffMessaged(message)

    return this.announce(message)
  }

  async answerQuote(clientId: string, messageId: string, n: number, decision: VariantDecision): Promise<IMessagePayload> {
    const message = await this.messages.findOne({ where: { id: messageId, clientId, kind: MessageKind.Quote } })

    if (!message?.data) throw new NotFoundException('Offer not found')

    const data = decide(message.data, n, decision, new Date())
    const variant = data.variants.find(entry => entry.n === n)!

    await this.leadsService.quoteAnswered(data.lead_id, clientId, {
      accepted: decision === 'accepted',
      title: variant.title,
      trip: variant.trip,
    })

    message.data = data
    await this.messages.save(message)

    const updated = await this.announce(message)

    const reply = await this.post(clientId, AuthorRole.Client, clientId, decisionReply(data.locale, variant, decision))

    this.clientMessaged(reply)
    await this.announce(reply)

    return updated
  }

  async postSystem(clientId: string, body: string, orderId: string | null = null): Promise<void> {
    const client = await this.users.findOne({ where: { id: clientId } })

    if (!client || client.deletedAt || client.role !== UserRole.Client) return

    await this.announce(await this.post(clientId, AuthorRole.System, null, body.slice(0, 2000), orderId))
  }

  async canStaffSee(viewer: IViewer, clientId: string): Promise<boolean> {
    try {
      await this.assertStaffSees(viewer, clientId)

      return true
    }
    catch {
      return false
    }
  }

  private async announce(message: MessageEntity): Promise<IMessagePayload> {
    const payload = (await this.payloads([message]))[0]!

    this.hub.emit({ type: 'message', clientId: message.clientId, message: payload })

    return payload
  }

  async clientUnread(clientId: string): Promise<number> {
    const conversation = await this.conversations.findOne({ where: { clientId } })

    if (!conversation) return 0

    const rows = await this.messages.find({ where: { clientId }, select: { authorRole: true, createdAt: true } })

    return unreadFor(rows, 'client', conversation.clientReadAt)
  }

  async inbox(viewer: IViewer, query = ''): Promise<IInboxRow[]> {
    const params: unknown[] = []
    const where: string[] = ['u.deleted_at is null', 'c.last_message_at is not null']
    const param = (value: unknown): string => {
      params.push(value)

      return `$${params.length}`
    }

    if (!seesEveryone(viewer)) {
      const me = param(viewer.id)

      where.push(`(exists (select 1 from leads l where l.user_id = c.client_id and l.manager_id = ${me})
        or exists (select 1 from orders o join leads l on l.id = o.lead_id where l.user_id = c.client_id and o.manager_id = ${me}))`)
    }

    const search = inboxSearch(query)

    if (search.kind === 'order') {
      where.push(`exists (select 1 from orders o join leads l on l.id = o.lead_id where l.user_id = c.client_id and o.order_no = ${param(search.value)})`)
    }
    else if (search.kind === 'lead') {
      where.push(`exists (select 1 from leads l where l.user_id = c.client_id and l.order_id = ${param(search.value)})`)
    }
    else if (search.kind === 'digits') {
      const like = param(`%${search.value}%`)
      const number = param(Number(search.value))

      where.push(`(regexp_replace(coalesce(u.phone_number, ''), '[^0-9]', '', 'g') like ${like}
        or exists (select 1 from orders o join leads l on l.id = o.lead_id where l.user_id = c.client_id and o.order_no = ${number})
        or exists (select 1 from leads l where l.user_id = c.client_id and l.order_id = ${number}))`)
    }
    else if (search.kind === 'text') {
      const like = param(`%${search.value}%`)

      where.push(`(trim(u.first_name || ' ' || u.last_name) ilike ${like} or coalesce(u.email, '') ilike ${like})`)
    }

    const rows = await this.dataSource.query(
      `select c.client_id, trim(u.first_name || ' ' || u.last_name) as name, u.email, u.phone_number as phone, c.last_message_at,
         last.body as last_body, last.author_role as last_author,
         (select count(*) from messages m where m.client_id = c.client_id and m.author_role = 'client'
           and (c.staff_read_at is null or m.created_at > c.staff_read_at)) as unread,
         (select min(m.created_at) from messages m where m.client_id = c.client_id and m.author_role = 'client'
           and m.created_at > coalesce((select max(s.created_at) from messages s where s.client_id = c.client_id and s.author_role = 'staff'), 'epoch'::timestamptz)) as awaiting_since,
         ao.id as order_id, ao.order_no, ao.status as order_status, ao.created_at as order_created_at,
         al.id as lead_id, al.order_id as lead_no, al.status as lead_status, al.created_at as lead_created_at,
         mu.id as manager_id, trim(mu.first_name || ' ' || mu.last_name) as manager_name
       from conversations c
       join users u on u.id = c.client_id
       left join lateral (select m.body, m.author_role from messages m where m.client_id = c.client_id order by m.created_at desc limit 1) last on true
       left join lateral (select o.id, o.order_no, o.status, o.created_at, o.manager_id from orders o join leads l on l.id = o.lead_id
         where l.user_id = c.client_id and o.archived_at is null and l.archived_at is null and o.status not in ('completed', 'cancelled')
         order by o.created_at desc limit 1) ao on true
       left join lateral (select l.id, l.order_id, l.status, l.created_at, l.manager_id from leads l
         where l.user_id = c.client_id and l.archived_at is null and l.status in ('new', 'in_progress', 'quote_sent')
         order by l.created_at desc limit 1) al on true
       left join users mu on mu.id = coalesce(ao.manager_id, al.manager_id)
       where ${where.join(' and ')}
       order by c.last_message_at desc
       limit 200`,
      params,
    ) as IInboxSqlRow[]

    return rows.map(row => inboxRow(row))
  }

  async overdueFor(viewer: IViewer, now = Date.now()): Promise<number> {
    return (await this.inbox(viewer)).filter(row =>
      row.manager?.id === viewer.id && row.awaiting_since && now - Date.parse(row.awaiting_since) >= REPLY_WINDOW_MS).length
  }

  async staffUnreadFor(viewer: IViewer, clientId: string): Promise<number> {
    await this.assertStaffSees(viewer, clientId)

    const conversation = await this.conversations.findOne({ where: { clientId } })

    if (!conversation) return 0

    const rows = await this.messages.find({ where: { clientId }, select: { authorRole: true, createdAt: true } })

    return unreadFor(rows, 'staff', conversation.staffReadAt)
  }

  async staffUnread(viewer: IViewer): Promise<number> {
    return (await this.inbox(viewer)).reduce((total, row) => total + row.unread, 0)
  }

  async forget(clientId: string): Promise<void> {
    await this.conversations.delete({ clientId })
  }

  private async assertStaffSees(viewer: IViewer, clientId: string): Promise<void> {
    const client = await this.users.findOne({ where: { id: clientId } })

    if (!client || client.deletedAt || client.role !== UserRole.Client) throw new NotFoundException('Client not found')
    if (seesEveryone(viewer)) return

    const [row] = await this.dataSource.query(
      `select (exists (select 1 from leads l where l.user_id = $1 and l.manager_id = $2)
        or exists (select 1 from orders o join leads l on l.id = o.lead_id where l.user_id = $1 and o.manager_id = $2)) as visible`,
      [clientId, viewer.id],
    )

    if (!row?.visible) throw new ForbiddenException('This client belongs to another agent')
  }

  private async thread(clientId: string, reader: 'client' | 'staff' = 'client'): Promise<IThreadPayload> {
    const [client, conversation, rows] = await Promise.all([
      this.users.findOne({ where: { id: clientId } }),
      this.conversations.findOne({ where: { clientId } }),
      this.messages.find({ where: { clientId }, order: { createdAt: 'DESC' }, take: THREAD_LIMIT }),
    ])

    if (!client) throw new NotFoundException('Client not found')

    const ordered = rows.reverse()

    return {
      client: {
        id: client.id,
        name: [client.firstName, client.lastName].filter(Boolean).join(' '),
        email: client.email ?? '',
        phone: client.phoneNumber,
      },
      messages: await this.payloads(ordered),
      unread: unreadFor(ordered, reader, reader === 'client' ? conversation?.clientReadAt ?? null : conversation?.staffReadAt ?? null),
    }
  }

  private async post(
    clientId: string,
    role: AuthorRole,
    authorId: string | null,
    body: string,
    orderId: string | null = null,
    kind: MessageKind = MessageKind.Text,
    data: IQuoteData | null = null,
  ): Promise<MessageEntity> {
    return this.dataSource.transaction(async (manager) => {
      const conversations = manager.getRepository(ConversationEntity)
      const now = new Date()

      await conversations.upsert({ clientId, lastMessageAt: now }, ['clientId'])

      if (role === AuthorRole.Client) await conversations.update({ clientId }, { clientReadAt: now })

      return manager.getRepository(MessageEntity).save({ clientId, authorId, authorRole: role, body, orderId, kind, data, createdAt: now })
    })
  }

  private async markRead(clientId: string, reader: 'client' | 'staff'): Promise<void> {
    await this.conversations.update({ clientId }, reader === 'client' ? { clientReadAt: new Date() } : { staffReadAt: new Date() })
    this.hub.emit({ type: 'read', clientId, side: reader })
  }

  private async payloads(rows: MessageEntity[]): Promise<IMessagePayload[]> {
    const ids = [...new Set(rows.map(row => row.authorId).filter((id): id is string => Boolean(id)))]
    const authors = ids.length ? await this.users.find({ where: { id: In(ids) }, select: { id: true, firstName: true, lastName: true } }) : []
    const names = new Map(authors.map(user => [user.id, [user.firstName, user.lastName].filter(Boolean).join(' ')]))

    return rows.map(row => ({
      id: row.id,
      author: row.authorRole,
      author_name: row.authorRole === AuthorRole.System ? 'TripMe' : names.get(row.authorId ?? '') ?? '',
      body: row.body,
      kind: row.kind ?? MessageKind.Text,
      order_id: row.orderId,
      quote: row.kind === MessageKind.Quote ? row.data : null,
      created_at: row.createdAt.toISOString(),
    }))
  }

  private staffMessaged(message: MessageEntity): void {
    for (const listener of this.staffListeners) void listener(message).catch(() => undefined)
  }

  private clientMessaged(message: MessageEntity): void {
    for (const listener of this.clientListeners) void listener(message).catch(() => undefined)
  }

  private async alertClient(clientId: string): Promise<void> {
    const client = await this.users.findOne({ where: { id: clientId } })

    if (!client) return

    const route = routeOf({
      email: client.email,
      phone: client.phoneVerifiedAt ? client.phoneNumber : null,
      open: { email: this.messenger.available('email'), sms: this.messenger.available('sms') && smsNotificationsOn() },
    })

    if (!route) return

    await this.messenger.send({ ...route, kind: 'new_message', ...messageText('new_message', 'ru', { link: `${siteUrl()}/ru/account/messages` }) })
  }
}
