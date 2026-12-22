import { randomUUID } from 'node:crypto'
import {
  BadRequestException, ConflictException, Injectable, Logger, NotFoundException, UnprocessableEntityException,
} from '@nestjs/common'
import type { OnModuleInit } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { DataSource, In, Repository } from 'typeorm'
import { UserEntity } from '~/modules/auth/entities'
import { PhoneCodeService } from '~/modules/auth/services/phone-code.service'
import { VerificationService } from '~/modules/auth/services/verification.service'
import type { SmsState } from '~/modules/auth/rules/code-channel.rules'
import type { IPhoneCodeSent } from '~/modules/auth/contracts/auth'
import { LeadEntity } from '~/modules/leads/lead.entity'
import type { IViewer } from '~/modules/leads/lead.access'
import { OperatorEntity } from '~/modules/operators/operator.entity'
import { OrderEntity, OrderStatus } from '~/modules/orders/order.entity'
import { DocumentKind, OrderDocumentEntity } from '~/modules/orders/order-document.entity'
import { OrdersService, supplierOf } from '~/modules/orders/orders.service'
import { DocumentsService } from '~/modules/orders/documents/documents.service'
import { INACTIVE, KIND_LABELS } from '~/modules/orders/documents/document-lines'
import { isGift } from '~/modules/orders/items/item-kinds'
import { isEsimOrder } from '~/modules/orders/items/item-kinds'
import type { IOrderItemPayload } from '~/modules/orders/items/order-items.service'
import { PostsService, LEGAL_SLUG_PREFIX } from '~/modules/posts/posts.service'
import { maskPhone } from '~/modules/messages/message.rules'
import { findSupplierMention, operatorTermsOf, withoutSupplier } from '~/shared/helpers/brand'
import { phoneKey } from '~/shared/helpers/phone'
import { maskEmail } from '~/shared/helpers/email'
import { ORDER_PREFIX, reference } from '~/shared/helpers/reference'
import { LegalVersionEntity, OrderSignatureEntity, OrderTravellerEntity, SigningEventEntity } from './signing.entities'
import { buildAcceptanceSheet, SHEET_TITLE } from './signing.pdf'
import {
  MAX_TERMS_LENGTH, OPEN_STATUSES, SignatureStatus,
  codeHmac, codeWays, consentsGiven, groupSums, onlineSigningLive, paperContractAllowed, readinessOf, signingSecret, snapshotChanges, snapshotHash, textHash,
} from './signing.rules'
import type { ICodeWays, IReadinessIssue, ISigningSnapshot, ISnapshotTraveller, LegalDoc, SnapshotChange } from './signing.rules'

/**
 * @author Javlon Khalimjonov
 */
export interface IOrderTravellerInput {
  first_name?: unknown
  last_name?: unknown
  birth_date?: unknown
  gender?: unknown
  citizenship?: unknown
  passport_number?: unknown
  passport_expires_at?: unknown
  source_traveller_id?: unknown
}

export interface IOrderTravellerPayload {
  id: string
  first_name: string
  last_name: string
  birth_date: string | null
  gender: string
  citizenship: string
  passport_number: string
  passport_expires_at: string | null
  source_traveller_id: string | null
}

export interface ISignaturePayload {
  id: string
  version: number
  status: SignatureStatus
  sent_at: string
  signed_at: string | null
  closed_at: string | null
  total_uzs: number | null
  deposit_uzs: number | null
  document_id: string | null
  changes: SnapshotChange[]
  signer: { phone: string, email: string, channel: string, ip: string } | null
}

export interface IStaffSigning {
  readiness: IReadinessIssue[]
  travellers: IOrderTravellerPayload[]
  terms: string
  terms_source: 'order' | 'template' | 'none'
  current: ISignaturePayload | null
  history: ISignaturePayload[]
  paper_allowed: boolean
  online: boolean
}

export interface ILegalPayload {
  id: string
  version: number
  title: string
}

export type ClientSigningState = 'none' | 'sent' | 'changed' | 'signed'

export interface IClientSigning {
  state: ClientSigningState
  signature: {
    id: string
    version: number
    sent_at: string
    snapshot: ISigningSnapshot
    total_uzs: number | null
    deposit_uzs: number | null
    changes: SnapshotChange[]
    previous: ISigningSnapshot | null
  } | null
  signed: { at: string, document_id: string | null, email: string } | null
  legal: { offer: ILegalPayload | null, privacy: ILegalPayload | null }
  phone: string
  code: { channel: 'sms' | 'email' | 'none', email: string }
}

export interface ICodeInput {
  signature_id?: unknown
  channel?: unknown
}

export interface ICodeStatus {
  sms: SmsState
  email: string
  email_ready: boolean
  email_in: number | null
}

export interface ISignInput {
  signature_id?: unknown
  code?: unknown
  consents?: unknown
  offer_version_id?: unknown
  privacy_version_id?: unknown
}

interface IContext {
  order: OrderEntity
  lead: LeadEntity | null
  items: IOrderItemPayload[]
  travellers: OrderTravellerEntity[]
  snapshot: ISigningSnapshot
  template: string
}

const MAX_TRAVELLERS = 12
const OPERATOR_TERMS_TTL_MS = 5 * 60 * 1000
const CLOSED_STATUSES: string[] = [OrderStatus.Cancelled, OrderStatus.Completed]

const cleanText = (value: unknown, limit = 120): string => (typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0, limit) : '')
const cleanName = (value: unknown): string => cleanText(value, 60).toUpperCase()
const cleanDate = (value: unknown): string | null => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null)
const cleanId = (value: unknown): string | null => (typeof value === 'string' && /^[0-9a-f-]{36}$/i.test(value) ? value : null)
const numberOf = (value: string | null): number | null => (value === null ? null : Number(value))

const notFound = (): NotFoundException => new NotFoundException('Order not found')

const changed = (): ConflictException =>
  new ConflictException({ statusCode: 409, code: 'order_changed', message: 'Заказ изменился. Проверьте новую версию' })

const noPhone = (): ConflictException =>
  new ConflictException({ statusCode: 409, code: 'no_phone', message: 'В аккаунте нет подтверждённого номера телефона' })

const noEmail = (): ConflictException =>
  new ConflictException({ statusCode: 409, code: 'no_email', message: 'Код на email сейчас недоступен. Напишите менеджеру' })

const emailEarly = (wait: number | null): ConflictException => new ConflictException({
  statusCode: 409,
  code: 'email_not_ready',
  message: 'SMS ещё в пути. Код на email можно запросить, если SMS не придёт за 30 секунд',
  ...(wait ? { retry_after: wait } : {}),
})

const notPending = (): ConflictException =>
  new ConflictException({ statusCode: 409, code: 'not_pending', message: 'Этот заказ сейчас не ждёт подписи' })

export function toTravellerPayload(row: OrderTravellerEntity): IOrderTravellerPayload {
  return {
    id: row.id,
    first_name: row.firstName,
    last_name: row.lastName,
    birth_date: row.birthDate,
    gender: row.gender,
    citizenship: row.citizenship,
    passport_number: row.passportNumber,
    passport_expires_at: row.passportExpiresAt,
    source_traveller_id: row.sourceTravellerId,
  }
}

export function snapshotTraveller(row: OrderTravellerEntity): ISnapshotTraveller {
  return {
    first_name: row.firstName,
    last_name: row.lastName,
    birth_date: row.birthDate,
    citizenship: row.citizenship,
    passport_number: row.passportNumber,
    passport_expires_at: row.passportExpiresAt,
  }
}

export function travellerFields(input: IOrderTravellerInput): Omit<IOrderTravellerPayload, 'id'> {
  return {
    first_name: cleanName(input.first_name),
    last_name: cleanName(input.last_name),
    birth_date: cleanDate(input.birth_date),
    gender: cleanText(input.gender, 10),
    citizenship: cleanText(input.citizenship, 60),
    passport_number: cleanText(input.passport_number, 20).replace(/\s+/g, '').toUpperCase(),
    passport_expires_at: cleanDate(input.passport_expires_at),
    source_traveller_id: cleanId(input.source_traveller_id),
  }
}

@Injectable()
export class SigningService implements OnModuleInit {
  private readonly logger = new Logger('Signing')
  private operatorNames: { at: number, list: string[] } | null = null

  constructor(
    private readonly dataSource: DataSource,
    private readonly orders: OrdersService,
    private readonly documents: DocumentsService,
    private readonly phoneCodes: PhoneCodeService,
    private readonly verification: VerificationService,
    private readonly posts: PostsService,
    @InjectRepository(OrderEntity) private readonly orderRows: Repository<OrderEntity>,
    @InjectRepository(LeadEntity) private readonly leads: Repository<LeadEntity>,
    @InjectRepository(UserEntity) private readonly users: Repository<UserEntity>,
    @InjectRepository(OperatorEntity) private readonly operators: Repository<OperatorEntity>,
    @InjectRepository(OrderTravellerEntity) private readonly travellers: Repository<OrderTravellerEntity>,
    @InjectRepository(OrderSignatureEntity) private readonly signatures: Repository<OrderSignatureEntity>,
    @InjectRepository(SigningEventEntity) private readonly events: Repository<SigningEventEntity>,
    @InjectRepository(LegalVersionEntity) private readonly legal: Repository<LegalVersionEntity>,
  ) {}

  onModuleInit(): void {
    this.orders.registerSignatureCheck(orderId => this.recheck(orderId))
  }

  async staffView(orderId: string, viewer: IViewer): Promise<IStaffSigning> {
    await this.orders.assertVisible(orderId, viewer)
    await this.recheck(orderId)

    const context = await this.context(orderId)
    const rows = await this.signatures.find({ where: { orderId }, order: { version: 'DESC' } })
    const events = await this.events.find({ where: { orderId } })
    const byId = new Map(events.map(event => [event.id, event]))
    const history = rows.map((row, index) => this.toSignaturePayload(row, rows[index + 1] ?? null, row.eventId ? byId.get(row.eventId) ?? null : null))
    const current = history.find(row => OPEN_STATUSES.includes(row.status)) ?? null

    return {
      readiness: await this.readiness(context),
      travellers: context.travellers.map(toTravellerPayload),
      terms: context.snapshot.cancellation_terms,
      terms_source: context.order.cancellationTerms.trim() ? 'order' : context.template.trim() ? 'template' : 'none',
      current,
      history,
      paper_allowed: paperContractAllowed(viewer.role),
      online: onlineSigningLive(),
    }
  }

  async setTravellers(orderId: string, viewer: IViewer, input: unknown): Promise<IStaffSigning> {
    await this.orders.assertVisible(orderId, viewer)

    const list = Array.isArray(input) ? input as IOrderTravellerInput[] : []

    if (list.length > MAX_TRAVELLERS) throw new BadRequestException(`At most ${MAX_TRAVELLERS} travellers`)

    await this.dataSource.transaction(async (manager) => {
      const repository = manager.getRepository(OrderTravellerEntity)

      await repository.delete({ orderId })

      if (list.length) {
        await repository.save(list.map((item, position) => {
          const fields = travellerFields(item ?? {})

          return repository.create({
            orderId,
            position,
            firstName: fields.first_name,
            lastName: fields.last_name,
            birthDate: fields.birth_date,
            gender: fields.gender,
            citizenship: fields.citizenship,
            passportNumber: fields.passport_number,
            passportExpiresAt: fields.passport_expires_at,
            sourceTravellerId: fields.source_traveller_id,
          })
        }))
      }
    })

    await this.recheck(orderId)

    return this.staffView(orderId, viewer)
  }

  async setTerms(orderId: string, viewer: IViewer, text: unknown): Promise<IStaffSigning> {
    await this.orders.assertVisible(orderId, viewer)

    const terms = typeof text === 'string' ? text.trim() : ''

    if (terms.length > MAX_TERMS_LENGTH) throw new BadRequestException(`The cancellation terms are longer than ${MAX_TERMS_LENGTH} characters`)

    await this.orderRows.update({ id: orderId }, { cancellationTerms: terms, updatedAt: new Date() })
    await this.recheck(orderId)

    return this.staffView(orderId, viewer)
  }

  async send(orderId: string, viewer: IViewer): Promise<IStaffSigning> {
    await this.orders.assertVisible(orderId, viewer)
    await this.recheck(orderId)

    const context = await this.context(orderId)
    const issues = await this.readiness(context)

    if (issues.length) throw new UnprocessableEntityException({ statusCode: 422, code: 'not_ready', issues, message: 'The order is not ready to be signed' })

    const hash = snapshotHash(context.snapshot)
    const money = await this.orders.signingMoney(orderId)

    await this.dataSource.transaction(async (manager) => {
      const repository = manager.getRepository(OrderSignatureEntity)
      const open = await repository.find({ where: { orderId, status: In(OPEN_STATUSES) }, lock: { mode: 'pessimistic_write' } })

      if (open.some(row => row.status === SignatureStatus.Signed && row.snapshotHash === hash)) {
        throw new ConflictException({ statusCode: 409, code: 'already_signed', message: 'This version of the order is already signed' })
      }

      for (const row of open) {
        row.status = SignatureStatus.Superseded
        row.closedAt = new Date()
        row.closedBy = viewer.id
      }

      if (open.length) await repository.save(open)

      const latest = await repository.findOne({ where: { orderId }, order: { version: 'DESC' } })

      await repository.save(repository.create({
        orderId,
        version: (latest?.version ?? 0) + 1,
        status: SignatureStatus.Sent,
        snapshot: context.snapshot,
        snapshotHash: hash,
        totalUzs: String(money.totalUzs),
        depositUzs: String(money.depositUzs),
        sentBy: viewer.id,
        sentAt: new Date(),
      }))

      if (!context.order.cancellationTerms.trim()) {
        await manager.getRepository(OrderEntity).update({ id: orderId }, { cancellationTerms: context.snapshot.cancellation_terms })
      }
    })

    this.orders.emit({ type: 'signature', orderId })

    return this.staffView(orderId, viewer)
  }

  async remind(orderId: string, viewer: IViewer): Promise<IStaffSigning> {
    await this.orders.assertVisible(orderId, viewer)
    await this.recheck(orderId)

    const open = await this.signatures.findOne({ where: { orderId, status: SignatureStatus.Sent } })

    if (!open) throw notPending()

    this.orders.emit({ type: 'signature', orderId })

    return this.staffView(orderId, viewer)
  }

  async withdraw(orderId: string, viewer: IViewer): Promise<IStaffSigning> {
    await this.orders.assertVisible(orderId, viewer)

    const open = await this.signatures.findOne({ where: { orderId, status: SignatureStatus.Sent } })

    if (!open) throw notPending()

    open.status = SignatureStatus.Withdrawn
    open.closedAt = new Date()
    open.closedBy = viewer.id
    await this.signatures.save(open)

    return this.staffView(orderId, viewer)
  }

  async clientView(userId: string, orderId: string, locale: string): Promise<IClientSigning> {
    const { user } = await this.owned(userId, orderId)

    await this.recheck(orderId)

    const rows = await this.signatures.find({ where: { orderId }, order: { version: 'DESC' }, take: 2 })
    const [latest, previous] = rows
    const [offer, privacy] = await Promise.all([this.legalVersion('offer', locale), this.legalVersion('privacy', locale)])
    const legal = {
      offer: offer ? { id: offer.id, version: offer.version, title: offer.title } : null,
      privacy: privacy ? { id: privacy.id, version: privacy.version, title: privacy.title } : null,
    }
    const phone = maskPhone(user.phoneNumber)

    if (!latest || latest.status === SignatureStatus.Withdrawn) return { state: 'none', signature: null, signed: null, legal, phone, code: { channel: 'none', email: '' } }

    const state: ClientSigningState = latest.status === SignatureStatus.Sent ? 'sent' : latest.status === SignatureStatus.Signed ? 'signed' : 'changed'
    const before = previous && previous.status === SignatureStatus.Superseded ? previous.snapshot : null
    const event = latest.status === SignatureStatus.Signed && latest.eventId ? await this.events.findOne({ where: { id: latest.eventId } }) : null

    return {
      state,
      signature: {
        id: latest.id,
        version: latest.version,
        sent_at: latest.sentAt.toISOString(),
        snapshot: latest.snapshot,
        total_uzs: numberOf(latest.totalUzs),
        deposit_uzs: numberOf(latest.depositUzs),
        changes: before ? snapshotChanges(before, latest.snapshot) : [],
        previous: before,
      },
      signed: latest.status === SignatureStatus.Signed && latest.signedAt
        ? { at: latest.signedAt.toISOString(), document_id: latest.documentId, email: maskEmail(event?.email ?? '') }
        : null,
      legal,
      phone,
      code: this.codeRoute(this.waysOf(user, latest.sentAt)),
    }
  }

  async requestCode(userId: string, orderId: string, input: ICodeInput, locale: string, ip: string): Promise<IPhoneCodeSent> {
    const { user } = await this.owned(userId, orderId)

    await this.recheck(orderId)

    const signature = await this.pending(orderId, input.signature_id)
    const ways = this.waysOf(user, signature.sentAt)
    const params = { ref: signature.snapshot.order.ref, amount: groupSums(Number(signature.totalUzs ?? 0)) }

    if (input.channel !== 'email') {
      if (!ways.sms) throw noPhone()

      return this.phoneCodes.send('sign', ways.phone, 'sign_code', locale, ip, userId, { target: signature.id, params })
    }

    if (!ways.email) throw noEmail()

    if (ways.sms) {
      const fallback = await this.phoneCodes.fallback({ purpose: 'sign', phone: ways.phone, kind: 'sign_code', userId, target: signature.id })

      if (!fallback.ready) throw emailEarly(fallback.wait)
    }

    return this.phoneCodes.sendByEmail({ purpose: 'sign', email: ways.email, kind: 'sign_code', locale, ip, userId, target: signature.id, params })
  }

  async codeStatus(userId: string, orderId: string, signatureId: unknown): Promise<ICodeStatus> {
    const { user } = await this.owned(userId, orderId)
    const signature = await this.pending(orderId, signatureId)
    const ways = this.waysOf(user, signature.sentAt)
    const email = maskEmail(ways.email)

    if (!ways.sms) return { sms: 'closed', email, email_ready: Boolean(email), email_in: email ? 0 : null }

    const { sms, ready, wait } = await this.phoneCodes.fallback({ purpose: 'sign', phone: ways.phone, kind: 'sign_code', userId, target: signature.id })

    return { sms, email, email_ready: ready && Boolean(email), email_in: email ? wait : null }
  }

  async sign(userId: string, orderId: string, input: ISignInput, ip: string, userAgent: string, locale: string): Promise<IClientSigning> {
    if (!consentsGiven(input.consents)) {
      throw new BadRequestException({ statusCode: 400, code: 'consents_required', message: 'Отметьте согласие с политикой и договором-офертой' })
    }

    const { user } = await this.owned(userId, orderId)
    const signatureId = cleanId(input.signature_id)

    if (signatureId) {
      const done = await this.signatures.findOne({ where: { id: signatureId, orderId } })

      if (done?.status === SignatureStatus.Signed) return this.clientView(userId, orderId, locale)
    }

    await this.recheck(orderId)

    const signature = await this.pending(orderId, signatureId)
    const [offer, privacy] = await Promise.all([this.legalVersion('offer', locale), this.legalVersion('privacy', locale)])

    if (!offer || !privacy) throw new ConflictException({ statusCode: 409, code: 'legal_missing', message: 'Договор-оферта ещё не опубликован. Напишите менеджеру' })
    if (input.offer_version_id !== offer.id || input.privacy_version_id !== privacy.id) {
      throw new ConflictException({ statusCode: 409, code: 'legal_changed', message: 'Текст договора обновился. Проверьте его ещё раз' })
    }

    const ways = this.waysOf(user, signature.sentAt)

    if (!ways.sms && !ways.email) throw noPhone()

    const checked = await this.phoneCodes.checkSent('sign', signature.id, typeof input.code === 'string' ? input.code.trim() : '', ip, userId)
    const codeId = checked.id
    const byEmail = checked.channel === 'email'
    const phone = byEmail ? ways.phone : checked.address || ways.phone
    const email = byEmail ? checked.address : ''
    const fresh = await this.context(orderId)

    if (snapshotHash(fresh.snapshot) !== signature.snapshotHash) {
      await this.recheck(orderId)
      throw changed()
    }

    const eventId = randomUUID()
    const signedAt = new Date()
    const channel = byEmail ? 'email' : this.phoneCodes.channelFor(phone)
    const totalUzs = numberOf(signature.totalUzs)
    const name = `${SHEET_TITLE} ${signature.snapshot.order.ref}.pdf`
    const pdf = await buildAcceptanceSheet({
      snapshot: signature.snapshot,
      version: signature.version,
      totalUzs,
      depositUzs: numberOf(signature.depositUzs),
      signedAt,
      phone,
      email,
      channel,
      otpSessionId: codeId,
      eventId,
      snapshotHash: signature.snapshotHash,
      offer: { version: offer.version, sha256: offer.sha256 },
      privacy: { version: privacy.version, sha256: privacy.sha256 },
    })
    const stored = await this.documents.uploadPdf(name, pdf)

    const documentId = await this.dataSource.transaction(async (manager) => {
      const repository = manager.getRepository(OrderSignatureEntity)
      const locked = await repository.findOne({ where: { id: signature.id }, lock: { mode: 'pessimistic_write' } })

      if (!locked || locked.status !== SignatureStatus.Sent || locked.snapshotHash !== signature.snapshotHash) throw changed()

      const document = await manager.getRepository(OrderDocumentEntity).save(manager.getRepository(OrderDocumentEntity).create({
        orderId,
        kind: DocumentKind.Contract,
        name,
        path: stored.path,
        url: '',
        size: pdf.length,
        createdBy: null,
      }))

      await manager.getRepository(SigningEventEntity).insert({
        id: eventId,
        signatureId: signature.id,
        orderId,
        orderRef: signature.snapshot.order.ref,
        version: signature.version,
        userId,
        phone,
        email,
        channel,
        otpSessionId: codeId,
        codeHmac: codeHmac(signingSecret(), signature.id, String(input.code).trim()),
        signedAt,
        ip: ip.slice(0, 64),
        userAgent: userAgent.slice(0, 400),
        offerVersionId: offer.id,
        privacyVersionId: privacy.id,
        snapshotHash: signature.snapshotHash,
        cancellationTerms: signature.snapshot.cancellation_terms,
        consents: { privacy: true, offer: true },
        totalUzs: signature.totalUzs,
      })

      locked.status = SignatureStatus.Signed
      locked.signedAt = signedAt
      locked.eventId = eventId
      locked.documentId = document.id
      await repository.save(locked)

      await manager.getRepository(OrderEntity).update({ id: orderId }, { contractSignedAt: signedAt, contractDocumentId: document.id, updatedAt: signedAt })

      return document.id
    })

    await this.phoneCodes.consume(codeId).catch(() => undefined)

    if (byEmail && user.email === email && !user.isVerified) {
      await this.verification.emailConfirmed(userId, email).catch(error => this.logger.warn(`email of ${userId} not marked confirmed: ${(error as Error).message}`))
    }

    await this.orders.advance(orderId, null).catch(error => this.logger.warn(`advance after signing ${orderId}: ${(error as Error).message}`))

    this.logger.log(`order ${signature.snapshot.order.ref} v${signature.version} signed, document ${documentId}`)

    return this.clientView(userId, orderId, locale)
  }

  async recheck(orderId: string): Promise<void> {
    const open = await this.signatures.findOne({ where: { orderId, status: In(OPEN_STATUSES) }, order: { version: 'DESC' } })

    if (!open) return

    const context = await this.context(orderId).catch(() => null)

    if (!context || snapshotHash(context.snapshot) === open.snapshotHash) return

    const wasSigned = open.status === SignatureStatus.Signed

    open.status = SignatureStatus.Superseded
    open.closedAt = new Date()
    await this.signatures.save(open)

    if (wasSigned && open.documentId && context.order.contractDocumentId === open.documentId) {
      await this.orderRows.update({ id: orderId }, { contractSignedAt: null, contractDocumentId: null, updatedAt: new Date() })
    }

    this.logger.log(`order ${context.snapshot.order.ref} changed after v${open.version} was ${wasSigned ? 'signed' : 'sent'}: needs a new signature`)
  }

  private async context(orderId: string): Promise<IContext> {
    const order = await this.orderRows.findOne({ where: { id: orderId } })

    if (!order) throw notFound()

    const [lead, items, travellers, template] = await Promise.all([
      this.leads.findOne({ where: { id: order.leadId } }),
      this.orders.itemsOf(orderId),
      this.travellers.find({ where: { orderId }, order: { position: 'ASC' } }),
      this.template(order),
    ])
    const suppliers = [order.supplierName, ...items.map(item => item.supplier_name)]
    const terms = order.cancellationTerms.trim() || template.trim()

    const snapshot: ISigningSnapshot = {
      v: 1,
      order: { id: order.id, ref: reference(ORDER_PREFIX, Number(order.orderNo ?? 0), order.createdAt) },
      client: { name: [lead?.firstName, lead?.lastName].filter(Boolean).join(' ') },
      trip: {
        country: order.country ?? '',
        hotel: withoutSupplier(order.hotelName ?? '', suppliers),
        check_in: order.checkIn,
        return_date: order.returnDate,
        nights: order.nights ?? 0,
        adults: order.adults ?? 0,
        children: order.children ?? 0,
      },
      services: items
        .filter(item => !INACTIVE.includes(item.status) && !isGift(item))
        .map(item => ({
          kind: KIND_LABELS[item.kind] ?? item.kind,
          title: withoutSupplier(item.title || KIND_LABELS[item.kind] || item.kind, suppliers),
          start: item.service_start,
          end: item.service_end,
          amount: item.price_amount,
          currency: item.price_currency || 'UZS',
        })),
      travellers: travellers.map(snapshotTraveller),
      deposit_percent: order.depositPercent,
      balance_due: order.balanceDueDate,
      cancellation_terms: terms,
    }

    return { order, lead, items, travellers, snapshot, template }
  }

  private async readiness(context: IContext): Promise<IReadinessIssue[]> {
    const names = await this.operatorTerms()

    return readinessOf({
      snapshot: context.snapshot,
      phone: phoneKey(context.lead?.phone),
      esim: isEsimOrder(context.order),
      closed: Boolean(context.order.archivedAt) || CLOSED_STATUSES.includes(context.order.status),
      operatorTerm: findSupplierMention(context.snapshot.cancellation_terms, names),
    })
  }

  private async template(order: OrderEntity): Promise<string> {
    const supplier = supplierOf(order)
    const operator = supplier
      ? await this.operators.findOne({ where: { slug: supplier }, select: { id: true, cancellationTerms: true } })
      : null

    if (operator) return operator.cancellationTerms ?? ''
    if (!order.supplierName) return ''

    const byName = await this.operators.findOne({ where: { name: order.supplierName }, select: { id: true, cancellationTerms: true } })

    return byName?.cancellationTerms ?? ''
  }

  private async operatorTerms(): Promise<string[]> {
    if (this.operatorNames && Date.now() - this.operatorNames.at < OPERATOR_TERMS_TTL_MS) return this.operatorNames.list

    const list = operatorTermsOf(await this.operators.find({ select: { slug: true, name: true, tin: true } }))

    this.operatorNames = { at: Date.now(), list }

    return list
  }

  private async owned(userId: string, orderId: string): Promise<{ order: OrderEntity, user: UserEntity }> {
    const order = await this.orderRows.findOne({ where: { id: orderId } })

    if (!order || order.archivedAt) throw notFound()

    const lead = await this.leads.findOne({ where: { id: order.leadId }, select: { id: true, userId: true, archivedAt: true } })

    if (!lead || lead.userId !== userId || lead.archivedAt) throw notFound()

    const user = await this.users.findOne({ where: { id: userId } })

    if (!user) throw notFound()

    return { order, user }
  }

  private async pending(orderId: string, signatureId: unknown): Promise<OrderSignatureEntity> {
    const latest = await this.signatures.findOne({ where: { orderId }, order: { version: 'DESC' } })

    if (!latest) throw notPending()
    if (latest.status === SignatureStatus.Superseded) throw changed()
    if (latest.status !== SignatureStatus.Sent) throw notPending()
    if (cleanId(signatureId) !== latest.id) throw changed()

    return latest
  }

  private waysOf(user: UserEntity, sentAt: Date): ICodeWays {
    return codeWays(user, sentAt, this.phoneCodes.emailOpen())
  }

  private codeRoute(ways: ICodeWays): IClientSigning['code'] {
    return { channel: ways.sms ? 'sms' : ways.email ? 'email' : 'none', email: maskEmail(ways.email) }
  }

  private async legalVersion(doc: LegalDoc, locale: string): Promise<LegalVersionEntity | null> {
    const post = await this.posts.bySlug(`${LEGAL_SLUG_PREFIX}${doc}`).catch(() => null)
    const translation = post?.translations.find(item => item.locale === locale)
      ?? post?.translations.find(item => item.locale === 'ru')
      ?? post?.translations[0]

    if (!translation || !translation.body.trim()) return null

    const body = `${translation.title}\n\n${translation.body}`
    const sha256 = textHash(body)
    const where = { doc, locale: translation.locale, sha256 }
    const known = await this.legal.findOne({ where })

    if (known) return known

    try {
      const version = (await this.legal.count({ where: { doc, locale: translation.locale } })) + 1

      return await this.legal.save(this.legal.create({ ...where, version, title: translation.title, body }))
    }
    catch {
      return this.legal.findOne({ where })
    }
  }

  private toSignaturePayload(row: OrderSignatureEntity, previous: OrderSignatureEntity | null, event: SigningEventEntity | null): ISignaturePayload {
    return {
      id: row.id,
      version: row.version,
      status: row.status,
      sent_at: row.sentAt.toISOString(),
      signed_at: row.signedAt ? row.signedAt.toISOString() : null,
      closed_at: row.closedAt ? row.closedAt.toISOString() : null,
      total_uzs: numberOf(row.totalUzs),
      deposit_uzs: numberOf(row.depositUzs),
      document_id: row.documentId,
      changes: previous ? snapshotChanges(previous.snapshot, row.snapshot) : [],
      signer: event ? { phone: maskPhone(event.phone), email: maskEmail(event.email), channel: event.channel, ip: event.ip } : null,
    }
  }
}
