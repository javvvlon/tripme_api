import { describe, expect, it } from 'vitest'
import { UserRole } from '~/modules/auth/contracts/auth'
import {
  HOUR_MS,
  MAX_ATTEMPTS,
  attemptsLeft,
  codeMatches,
  codeState,
  decidePhoneLogin,
  e164,
  hashCode,
  isCodeShape,
  isNewProfile,
  phoneTestMode,
  sendWindow,
} from './phone-login.rules'
import type { IPhoneMatch } from './phone-login.rules'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const now = new Date('2026-11-28T10:00:00Z')
const ago = (ms: number): Date => new Date(now.getTime() - ms)

const person = (id: string, overrides: Partial<IPhoneMatch> = {}): IPhoneMatch => ({
  id,
  role: UserRole.Client,
  phoneVerified: false,
  archived: false,
  createdAt: new Date('2026-10-01T00:00:00Z'),
  ...overrides,
})

describe('phone normalisation', () => {
  it('reads every way an Uzbek number gets written as one E.164 number', () => {
    for (const raw of ['+998901234567', '+998 90 123-45-67', '998901234567', '(90) 123-45-67', '901234567', ' +998 (90) 123 45 67 ']) {
      expect(e164(raw), raw).toBe('+998901234567')
    }
  })

  it('refuses what is not an Uzbek mobile number', () => {
    for (const raw of ['', '12345', '+99890123456', '+9989012345678', '+79161234567', '+1 415 555 0100', 'call me 901234567', '+998-90-abc-45-67']) {
      expect(e164(raw), raw).toBeNull()
    }

    expect(e164(undefined)).toBeNull()
    expect(e164(998901234567)).toBeNull()
  })
})

describe('codes', () => {
  it('takes exactly six digits', () => {
    expect(isCodeShape('012345')).toBe(true)
    expect(isCodeShape('12345')).toBe(false)
    expect(isCodeShape('1234567')).toBe(false)
    expect(isCodeShape('12a456')).toBe(false)
  })

  it('compares the stored hash, never the code itself', () => {
    const stored = hashCode('482913')

    expect(stored).not.toContain('482913')
    expect(codeMatches('482913', stored)).toBe(true)
    expect(codeMatches('482914', stored)).toBe(false)
    expect(codeMatches('482913', 'not-a-hash')).toBe(false)
  })

  it('tells a usable code from an expired, used or worn-out one', () => {
    const fresh = { expiresAt: new Date(now.getTime() + 60_000), consumedAt: null, attempts: 0 }

    expect(codeState(fresh, now)).toBe('usable')
    expect(codeState(null, now)).toBe('expired')
    expect(codeState({ ...fresh, expiresAt: now }, now)).toBe('expired')
    expect(codeState({ ...fresh, consumedAt: ago(1000) }, now)).toBe('expired')
    expect(codeState({ ...fresh, attempts: MAX_ATTEMPTS - 1 }, now)).toBe('usable')
    expect(codeState({ ...fresh, attempts: MAX_ATTEMPTS }, now)).toBe('exhausted')
  })

  it('counts down the attempts and never goes below zero', () => {
    expect(attemptsLeft(1)).toBe(4)
    expect(attemptsLeft(5)).toBe(0)
    expect(attemptsLeft(9)).toBe(0)
  })
})

describe('send limits per phone', () => {
  it('lets the first code go', () => {
    expect(sendWindow([], now)).toEqual({ allowed: true, retryAfter: 0 })
  })

  it('waits a minute between two codes and says how long is left', () => {
    expect(sendWindow([ago(15_000)], now)).toEqual({ allowed: false, retryAfter: 45 })
    expect(sendWindow([ago(60_000)], now).allowed).toBe(true)
  })

  it('stops at five codes an hour until the oldest one drops out', () => {
    const five = [ago(50 * 60_000), ago(40 * 60_000), ago(30 * 60_000), ago(20 * 60_000), ago(10 * 60_000)]

    expect(sendWindow(five, now)).toEqual({ allowed: false, retryAfter: 10 * 60 })
    expect(sendWindow(five.slice(1), now).allowed).toBe(true)
  })

  it('forgets codes older than an hour', () => {
    const old = Array.from({ length: 8 }, (_, index) => ago(HOUR_MS + index * 1000))

    expect(sendWindow(old, now).allowed).toBe(true)
  })
})

describe('who a confirmed phone signs in', () => {
  it('signs in the client whose confirmed phone matches', () => {
    expect(decidePhoneLogin([person('a', { phoneVerified: true })], false)).toEqual({ kind: 'sign_in', userId: 'a', confirmPhone: false })
  })

  it('prefers the confirmed client over one who only typed the number', () => {
    const matches = [person('typed'), person('confirmed', { phoneVerified: true, createdAt: new Date('2026-11-01') })]

    expect(decidePhoneLogin(matches, false)).toEqual({ kind: 'sign_in', userId: 'confirmed', confirmPhone: false })
  })

  it('signs in the oldest client who typed the number and confirms it', () => {
    const matches = [person('newer', { createdAt: new Date('2026-11-01') }), person('older', { createdAt: new Date('2026-09-01') })]

    expect(decidePhoneLogin(matches, false)).toEqual({ kind: 'sign_in', userId: 'older', confirmPhone: true })
  })

  it('creates a client for an unknown number once consent is given', () => {
    expect(decidePhoneLogin([], true)).toEqual({ kind: 'create' })
  })

  it('asks for consent before creating an account', () => {
    expect(decidePhoneLogin([], false)).toEqual({ kind: 'consent_required' })
  })

  it('never needs consent again from someone who already has an account', () => {
    expect(decidePhoneLogin([person('a')], false).kind).toBe('sign_in')
  })

  it('never signs staff in by phone, confirmed or not', () => {
    for (const role of [UserRole.Agent, UserRole.Freelancer, UserRole.Manager, UserRole.Admin]) {
      expect(decidePhoneLogin([person('s', { role })], true), role).toEqual({ kind: 'not_client' })
      expect(decidePhoneLogin([person('s', { role, phoneVerified: true })], true), role).toEqual({ kind: 'not_client' })
    }
  })

  it('leaves a phone confirmed by staff with staff, even when a client typed it too', () => {
    const matches = [person('client'), person('agent', { role: UserRole.Agent, phoneVerified: true })]

    expect(decidePhoneLogin(matches, true)).toEqual({ kind: 'not_client' })
  })

  it('lets a client in when staff only typed the same number', () => {
    const matches = [person('client'), person('agent', { role: UserRole.Agent })]

    expect(decidePhoneLogin(matches, true)).toEqual({ kind: 'sign_in', userId: 'client', confirmPhone: true })
  })

  it('keeps a deactivated client out instead of opening a second account', () => {
    expect(decidePhoneLogin([person('a', { phoneVerified: true, archived: true })], true)).toEqual({ kind: 'deactivated' })
    expect(decidePhoneLogin([person('a', { archived: true })], true)).toEqual({ kind: 'deactivated' })
    expect(decidePhoneLogin([person('old', { archived: true }), person('live', { createdAt: new Date('2026-11-01') })], true))
      .toEqual({ kind: 'sign_in', userId: 'live', confirmPhone: true })
  })
})

describe('new profile', () => {
  it('is new when just created or still nameless', () => {
    expect(isNewProfile(true, 'Aziz')).toBe(true)
    expect(isNewProfile(false, '  ')).toBe(true)
    expect(isNewProfile(false, 'Aziz')).toBe(false)
  })
})

describe('phone test mode', () => {
  it('reads the numbers in any written form and needs a six-digit code', () => {
    expect(phoneTestMode({ PHONE_TEST_NUMBERS: '+998 90 000 12 34, 998900005678,901112233', PHONE_TEST_CODE: ' 271828 ' }))
      .toEqual({ numbers: new Set(['998900001234', '998900005678', '998901112233']), code: '271828' })
  })

  it('is off without a valid code or without numbers', () => {
    expect(phoneTestMode({ PHONE_TEST_NUMBERS: '+998900001234' })).toBeNull()
    expect(phoneTestMode({ PHONE_TEST_NUMBERS: '+998900001234', PHONE_TEST_CODE: '12345' })).toBeNull()
    expect(phoneTestMode({ PHONE_TEST_NUMBERS: '+998900001234', PHONE_TEST_CODE: '12a456' })).toBeNull()
    expect(phoneTestMode({ PHONE_TEST_NUMBERS: ' , ', PHONE_TEST_CODE: '271828' })).toBeNull()
    expect(phoneTestMode({})).toBeNull()
  })
})
