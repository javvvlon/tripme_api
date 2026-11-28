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
export const HOUR_MS = 60 * 60 * 1000
export const IP_SENDS = { limit: 30, windowMs: HOUR_MS }
export const IP_VERIFIES = { limit: 100, windowMs: HOUR_MS }

const WRITTEN_PHONE = /^\+?[\d\s\-()]{9,20}$/
const UZ_MOBILE = /^998\d{9}$/
const CODE_SHAPE = new RegExp(`^\\d{${CODE_LENGTH}}$`)

export function e164(raw: unknown): string | null {
  if (typeof raw !== 'string' || !WRITTEN_PHONE.test(raw.trim())) return null

  const key = phoneKey(raw)

  return UZ_MOBILE.test(key) ? `+${key}` : null
}

export const isCodeShape = (code: string): boolean => CODE_SHAPE.test(code)

export const hashCode = (code: string): string => createHash('sha256').update(code).digest('hex')

export function codeMatches(code: string, storedHash: string): boolean {
  const given = Buffer.from(hashCode(code), 'hex')
  const stored = Buffer.from(storedHash, 'hex')

  return given.length === stored.length && timingSafeEqual(given, stored)
}

export interface ISendWindow {
  allowed: boolean
  retryAfter: number
}

const seconds = (ms: number): number => Math.max(1, Math.ceil(ms / 1000))

export function sendWindow(sentAt: Date[], now: Date = new Date()): ISendWindow {
  const recent = sentAt.map(at => at.getTime()).filter(at => now.getTime() - at < HOUR_MS).sort((a, b) => a - b)
  const waits: number[] = []
  const latest = recent.at(-1)

  if (latest !== undefined && now.getTime() - latest < RESEND_AFTER_MS) waits.push(latest + RESEND_AFTER_MS - now.getTime())
  if (recent.length >= SENDS_PER_HOUR) waits.push(recent[recent.length - SENDS_PER_HOUR] + HOUR_MS - now.getTime())

  return waits.length ? { allowed: false, retryAfter: seconds(Math.max(...waits)) } : { allowed: true, retryAfter: 0 }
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
}

export type PhoneDecision =
  | { kind: 'sign_in', userId: string, confirmPhone: boolean }
  | { kind: 'create' }
  | { kind: 'consent_required' }
  | { kind: 'not_client' }
  | { kind: 'deactivated' }

const oldestFirst = (a: IPhoneMatch, b: IPhoneMatch): number => a.createdAt.getTime() - b.createdAt.getTime()

function signIn(user: IPhoneMatch): PhoneDecision {
  if (user.archived) return { kind: 'deactivated' }

  return { kind: 'sign_in', userId: user.id, confirmPhone: !user.phoneVerified }
}

export function decidePhoneLogin(matches: IPhoneMatch[], consent: boolean): PhoneDecision {
  const sorted = [...matches].sort(oldestFirst)
  const clients = sorted.filter(user => user.role === UserRole.Client)
  const staff = sorted.filter(user => user.role !== UserRole.Client)

  const verifiedClient = clients.find(user => user.phoneVerified)

  if (verifiedClient) return signIn(verifiedClient)
  if (staff.some(user => user.phoneVerified)) return { kind: 'not_client' }

  const unverifiedClient = clients.find(user => !user.archived) ?? clients[0]

  if (unverifiedClient) return signIn(unverifiedClient)
  if (staff.length) return { kind: 'not_client' }
  if (!consent) return { kind: 'consent_required' }

  return { kind: 'create' }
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
