import { createHash, createHmac } from 'node:crypto'
import { UserRole } from '~/modules/auth/contracts/auth'
import { readPhone } from '~/modules/auth/rules/phone-login.rules'
import { phoneKey } from '~/shared/helpers/phone'

/**
 * @author Javlon Khalimjonov
 */
export enum SignatureStatus {
  Sent = 'sent',
  Signed = 'signed',
  Superseded = 'superseded',
  Withdrawn = 'withdrawn',
}

export const OPEN_STATUSES: SignatureStatus[] = [SignatureStatus.Sent, SignatureStatus.Signed]

export const PASSPORT_MARGIN_DAYS = 180

export const MAX_TERMS_LENGTH = 4000

export const LEGAL_DOCS = ['offer', 'privacy'] as const

export type LegalDoc = typeof LEGAL_DOCS[number]

export interface ISnapshotService {
  kind: string
  title: string
  start: string | null
  end: string | null
  amount: number | null
  currency: string
}

export interface ISnapshotTraveller {
  first_name: string
  last_name: string
  birth_date: string | null
  citizenship: string
  passport_number: string
  passport_expires_at: string | null
}

export interface ISigningSnapshot {
  v: 1
  order: { id: string, ref: string }
  client: { name: string }
  trip: { country: string, hotel: string, check_in: string | null, return_date: string | null, nights: number, adults: number, children: number }
  services: ISnapshotService[]
  travellers: ISnapshotTraveller[]
  deposit_percent: number | null
  balance_due: string | null
  cancellation_terms: string
}

export type ReadinessCode =
  | 'closed'
  | 'esim'
  | 'no_phone'
  | 'no_services'
  | 'no_price'
  | 'no_dates'
  | 'no_travellers'
  | 'traveller_name'
  | 'traveller_birth'
  | 'passport_missing'
  | 'passport_expiry'
  | 'no_terms'
  | 'terms_too_long'
  | 'terms_operator'

export interface IReadinessIssue {
  code: ReadinessCode
  traveller?: string
  term?: string
}

export interface IReadinessInput {
  snapshot: ISigningSnapshot
  phone: string
  esim: boolean
  closed: boolean
  operatorTerm: string | null
}

export type SnapshotChange = 'dates' | 'hotel' | 'services' | 'prices' | 'travellers' | 'deposit' | 'balance_due' | 'terms'

const LATIN_NAME = /^[A-Za-z][A-Za-z' -]*$/

const DAY_MS = 86_400_000

const TASHKENT_OFFSET_MS = 5 * 3_600_000

const pad = (value: number): string => String(value).padStart(2, '0')

export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)
}

export function tripEnd(trip: ISigningSnapshot['trip']): string | null {
  if (trip.return_date) return trip.return_date
  if (trip.check_in && trip.nights > 0) return addDays(trip.check_in, trip.nights)

  return null
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value as Record<string, unknown>)
      .sort()
      .filter(key => (value as Record<string, unknown>)[key] !== undefined)
      .map(key => [key, canonical((value as Record<string, unknown>)[key])]))
  }

  return value
}

export function snapshotHash(snapshot: ISigningSnapshot): string {
  const { client: _client, ...terms } = snapshot

  return createHash('sha256').update(JSON.stringify(canonical(terms))).digest('hex')
}

export function travellerName(traveller: Pick<ISnapshotTraveller, 'first_name' | 'last_name'>): string {
  return `${traveller.last_name} ${traveller.first_name}`.trim()
}

export function readinessOf(input: IReadinessInput): IReadinessIssue[] {
  const issues: IReadinessIssue[] = []
  const { snapshot } = input

  if (input.closed) issues.push({ code: 'closed' })
  if (input.esim) issues.push({ code: 'esim' })
  if (!input.phone) issues.push({ code: 'no_phone' })
  if (!snapshot.services.length) issues.push({ code: 'no_services' })
  else if (snapshot.services.some(service => service.amount === null)) issues.push({ code: 'no_price' })

  const end = tripEnd(snapshot.trip)

  if (!end) issues.push({ code: 'no_dates' })
  if (!snapshot.travellers.length) issues.push({ code: 'no_travellers' })

  for (const traveller of snapshot.travellers) {
    const name = travellerName(traveller)

    if (!LATIN_NAME.test(traveller.first_name) || !LATIN_NAME.test(traveller.last_name)) issues.push({ code: 'traveller_name', traveller: name })
    if (!traveller.birth_date) issues.push({ code: 'traveller_birth', traveller: name })
    if (!traveller.passport_number || !traveller.passport_expires_at) issues.push({ code: 'passport_missing', traveller: name })
    else if (end && traveller.passport_expires_at < addDays(end, PASSPORT_MARGIN_DAYS)) issues.push({ code: 'passport_expiry', traveller: name })
  }

  const terms = snapshot.cancellation_terms.trim()

  if (!terms) issues.push({ code: 'no_terms' })
  else if (terms.length > MAX_TERMS_LENGTH) issues.push({ code: 'terms_too_long' })
  if (input.operatorTerm) issues.push({ code: 'terms_operator', term: input.operatorTerm })

  return issues
}

export function snapshotChanges(before: ISigningSnapshot, after: ISigningSnapshot): SnapshotChange[] {
  const same = (a: unknown, b: unknown): boolean => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b))
  const changes: SnapshotChange[] = []
  const prices = (snapshot: ISigningSnapshot) => snapshot.services.map(service => [service.amount, service.currency])
  const services = (snapshot: ISigningSnapshot) => snapshot.services.map(({ amount: _amount, currency: _currency, ...rest }) => rest)

  if (before.trip.check_in !== after.trip.check_in || before.trip.return_date !== after.trip.return_date || before.trip.nights !== after.trip.nights) changes.push('dates')
  if (before.trip.hotel !== after.trip.hotel) changes.push('hotel')
  if (!same(services(before), services(after))) changes.push('services')
  if (!same(prices(before), prices(after))) changes.push('prices')
  if (!same(before.travellers, after.travellers)) changes.push('travellers')
  if (before.deposit_percent !== after.deposit_percent) changes.push('deposit')
  if (before.balance_due !== after.balance_due) changes.push('balance_due')
  if (before.cancellation_terms.trim() !== after.cancellation_terms.trim()) changes.push('terms')

  return changes
}

export function groupSums(amount: number): string {
  const whole = Math.round(amount)
  const sign = whole < 0 ? '-' : ''

  return sign + String(Math.abs(whole)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')
}

export function consentsGiven(consents: unknown): boolean {
  if (!consents || typeof consents !== 'object') return false

  const given = consents as Record<string, unknown>

  return given.privacy === true && given.offer === true
}

export function signingSecret(env: NodeJS.ProcessEnv = process.env): string {
  if (env.SIGNING_SECRET) return env.SIGNING_SECRET
  if (env.JWT_SECRET) return createHmac('sha256', env.JWT_SECRET).update('tripme-signing-events').digest('hex')

  throw new Error('SIGNING_SECRET is not set')
}

export function codeHmac(secret: string, signatureId: string, code: string): string {
  return createHmac('sha256', secret).update(`${signatureId}:${code}`).digest('hex')
}

export function textHash(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

export function tashkentStamp(at: Date): string {
  const local = new Date(at.getTime() + TASHKENT_OFFSET_MS)

  return `${pad(local.getUTCDate())}.${pad(local.getUTCMonth() + 1)}.${local.getUTCFullYear()} ${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}:${pad(local.getUTCSeconds())}`
}

export function onlineSigningLive(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ONLINE_SIGNING?.trim() === '1'
}

export function paperContractAllowed(role: string, env: NodeJS.ProcessEnv = process.env): boolean {
  return role === UserRole.Admin || !onlineSigningLive(env)
}

export interface ISigner {
  phoneNumber: string
  phoneVerifiedAt: Date | null
  email: string | null
  emailAddedAt: Date | null
}

export interface ICodeWays {
  phone: string
  sms: boolean
  email: string
}

export function codeWays(signer: ISigner, sentAt: Date, emailOpen: boolean): ICodeWays {
  const reading = readPhone(signer.phoneNumber)
  const abroad = 'problem' in reading && reading.problem === 'phone_not_uz'
  const phone = 'phone' in reading ? reading.phone : abroad ? `+${phoneKey(signer.phoneNumber)}` : ''
  const sms = 'phone' in reading && Boolean(signer.phoneVerifiedAt)
  const known = !signer.emailAddedAt || signer.emailAddedAt <= sentAt

  return { phone, sms, email: (sms || abroad) && known && emailOpen ? signer.email ?? '' : '' }
}
