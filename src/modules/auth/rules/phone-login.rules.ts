import { createHash, timingSafeEqual } from 'node:crypto'
import { phoneKey } from '~/shared/helpers/phone'
import { UserRole } from '~/modules/auth/contracts/auth'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export const CODE_LENGTH = 6
export const CODE_TTL_MS = 5 * 60 * 1000
export const MAX_ATTEMPTS = 5
export const RESEND_AFTER_MS = 60 * 1000
export const SENDS_PER_HOUR = 5
export const SENDS_PER_DAY = 10
export const HOUR_MS = 60 * 60 * 1000
export const DAY_MS = 24 * HOUR_MS
export const LOCKOUT_MS = 15 * 60 * 1000
export const SEND_LOCK_MS = 40 * 1000
export const IP_SENDS = { limit: 30, windowMs: HOUR_MS }
export const IP_VERIFIES = { limit: 100, windowMs: HOUR_MS }
export const UNDELIVERED = ['undelivered', 'rejected', 'expired']

const WRITTEN_PHONE = /^\+?[\d\s\-()]{9,22}$/
const UZ_MOBILE = /^998\d{9}$/
const CODE_SHAPE = new RegExp(`^\\d{${CODE_LENGTH}}$`)

export type PhoneProblem = 'invalid_phone' | 'phone_not_uz'

export type PhoneReading = { phone: string } | { problem: PhoneProblem }

function national(digits: string): string | null {
  if (digits.length === 9) return `998${digits}`
  if (digits.length === 12 && digits.startsWith('998')) return digits
  if (digits.length === 10 && digits.startsWith('8')) return `998${digits.slice(1)}`

  return null
}

export function readPhone(raw: unknown): PhoneReading {
  const written = typeof raw === 'string' ? raw.trim() : ''

  if (!WRITTEN_PHONE.test(written)) return { problem: 'invalid_phone' }

  const all = written.replace(/\D/g, '')
  const dialled = !written.startsWith('+') && all.length > 9 && all.startsWith('00')
  const abroad = written.startsWith('+') || dialled
  const digits = dialled ? all.slice(2) : all
  const key = abroad ? digits : national(digits) ?? digits

  const shortest = abroad ? 8 : 11

  if (UZ_MOBILE.test(key)) return { phone: `+${key}` }
  if (key.startsWith('998') || digits.length < shortest || digits.length > 15) return { problem: 'invalid_phone' }

  return { problem: 'phone_not_uz' }
}

export function e164(raw: unknown): string | null {
  const reading = readPhone(raw)

  return 'phone' in reading ? reading.phone : null
}

export const isCodeShape = (code: string): boolean => CODE_SHAPE.test(code)

export const hashCode = (code: string): string => createHash('sha256').update(code).digest('hex')

export function codeMatches(code: string, storedHash: string): boolean {
  const given = Buffer.from(hashCode(code), 'hex')
  const stored = Buffer.from(storedHash, 'hex')

  return given.length === stored.length && timingSafeEqual(given, stored)
}

export type SendRefusal = 'locked' | 'cooldown' | 'hourly' | 'daily'

export interface ISendWindow {
  allowed: boolean
  retryAfter: number
  reason?: SendRefusal
}

export interface ISendHistory {
  lockedSince?: Date | null
  lastUndelivered?: boolean
}

const seconds = (ms: number): number => Math.max(1, Math.ceil(ms / 1000))

export function sendWindow(sentAt: Date[], now: Date = new Date(), history: ISendHistory = {}): ISendWindow {
  const at = now.getTime()
  const today = sentAt.map(sent => sent.getTime()).filter(sent => at - sent < DAY_MS).sort((a, b) => a - b)
  const recent = today.filter(sent => at - sent < HOUR_MS)
  const waits: Array<[SendRefusal, number]> = []
  const latest = recent.at(-1)
  const locked = history.lockedSince?.getTime()

  if (locked !== undefined && at - locked < LOCKOUT_MS) waits.push(['locked', locked + LOCKOUT_MS - at])
  if (latest !== undefined && !history.lastUndelivered && at - latest < RESEND_AFTER_MS) waits.push(['cooldown', latest + RESEND_AFTER_MS - at])
  if (recent.length >= SENDS_PER_HOUR) waits.push(['hourly', recent[recent.length - SENDS_PER_HOUR] + HOUR_MS - at])
  if (today.length >= SENDS_PER_DAY) waits.push(['daily', today[today.length - SENDS_PER_DAY] + DAY_MS - at])

  if (!waits.length) return { allowed: true, retryAfter: 0 }

  const [reason, wait] = waits.reduce((longest, entry) => (entry[1] > longest[1] ? entry : longest))

  return { allowed: false, retryAfter: seconds(wait), reason }
}

export interface IStoredCode {
  expiresAt: Date
  consumedAt: Date | null
  attempts: number
}

export type CodeState = 'usable' | 'expired' | 'exhausted'

export function codeState(code: IStoredCode | null, now: Date = new Date()): CodeState {
  if (!code || code.consumedAt || code.expiresAt.getTime() <= now.getTime()) return 'expired'
  if (code.attempts >= MAX_ATTEMPTS) return 'exhausted'

  return 'usable'
}

export const attemptsLeft = (attempts: number): number => Math.max(0, MAX_ATTEMPTS - attempts)

export interface IPhoneMatch {
  id: string
  role: UserRole
  phoneVerified: boolean
  archived: boolean
  createdAt: Date
  lastSeenAt?: Date | null
}

export type PhoneDecision =
  | { kind: 'sign_in', userId: string, confirmPhone: boolean, staff: boolean }
  | { kind: 'create' }
  | { kind: 'consent_required' }
  | { kind: 'ambiguous' }
  | { kind: 'deactivated' }

export const isStaffRole = (role: UserRole): boolean => role !== UserRole.Client

const seen = (user: IPhoneMatch): number => user.lastSeenAt?.getTime() ?? 0

const recentFirst = (a: IPhoneMatch, b: IPhoneMatch): number => seen(b) - seen(a) || a.createdAt.getTime() - b.createdAt.getTime()

const signIn = (user: IPhoneMatch, confirmPhone: boolean): PhoneDecision =>
  ({ kind: 'sign_in', userId: user.id, confirmPhone, staff: isStaffRole(user.role) })

export function decidePhoneLogin(matches: IPhoneMatch[], consent: boolean): PhoneDecision {
  const verified = [...matches].sort(recentFirst).find(user => user.phoneVerified)

  if (verified) return verified.archived ? { kind: 'deactivated' } : signIn(verified, false)
  if (!matches.length) return consent ? { kind: 'create' } : { kind: 'consent_required' }

  const live = matches.filter(user => !user.archived).sort(recentFirst)

  if (!live.length) return { kind: 'deactivated' }

  const staff = live.filter(user => isStaffRole(user.role))

  if (staff.length && live.length > 1) return { kind: 'ambiguous' }

  return signIn(live[0], true)
}

export const isNewProfile = (created: boolean, firstName: string): boolean => created || !firstName.trim()

export interface IPhoneTestMode {
  numbers: Set<string>
  code: string
}

export function phoneTestMode(env: NodeJS.ProcessEnv = process.env): IPhoneTestMode | null {
  const code = env.PHONE_TEST_CODE?.trim() ?? ''

  if (!CODE_SHAPE.test(code)) return null

  const numbers = new Set((env.PHONE_TEST_NUMBERS ?? '').split(',').map(entry => phoneKey(entry)).filter(Boolean))

  return numbers.size ? { numbers, code } : null
}
