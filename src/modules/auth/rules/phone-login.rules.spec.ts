import { describe, expect, it } from 'vitest'
import { UserRole } from '~/modules/auth/contracts/auth'
import {
  DAY_MS,
  HOUR_MS,
  LOCKOUT_MS,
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
  readPhone,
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
    const written = [
      '+998901234567', '+998 90 123-45-67', '998901234567', '998 90 123 45 67', '(90) 123-45-67', '901234567',
      ' +998 (90) 123 45 67 ', '8 90 123 45 67', '8(90)1234567', '00998901234567', '00 998 90 123 45 67',
    ]

    for (const raw of written) expect(e164(raw), raw).toBe('+998901234567')
  })

  it('reads a national number on the unused operator code 00 (review numbers) as Uzbek', () => {
    expect(e164('000000001')).toBe('+998000000001')
    expect(e164('00 000 00 01')).toBe('+998000000001')
    expect(e164('+998 00 000 00 01')).toBe('+998000000001')
  })

  it('keeps a national number on code 99 that starts like the country code', () => {
    expect(e164('99 812 34 56')).toBe('+998998123456')
    expect(e164('998998123456')).toBe('+998998123456')
  })

  it('refuses what is not an Uzbek mobile number', () => {
    for (const raw of ['', '12345', '+99890123456', '+9989012345678', '+79161234567', '+1 415 555 0100', 'call me 901234567', '+998-90-abc-45-67', '0901234567']) {
      expect(e164(raw), raw).toBeNull()
    }

    expect(e164(undefined)).toBeNull()
    expect(e164(998901234567)).toBeNull()
  })

  it('tells a foreign number apart from a mistyped one', () => {
    for (const raw of ['+7 916 123-45-67', '89161234567', '79161234567', '+1 415 555 0100', '0044 20 7946 0958', '+90 532 123 45 67']) {
      expect(readPhone(raw), raw).toEqual({ problem: 'phone_not_uz' })
    }

    for (const raw of ['', '12345', '+99890123456', '99890123456', '+9989012345678', '0901234567', '+998-90-abc-45-67', 'abc']) {
      expect(readPhone(raw), raw).toEqual({ problem: 'invalid_phone' })
    }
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
    expect(sendWindow([ago(15_000)], now)).toEqual({ allowed: false, retryAfter: 45, reason: 'cooldown' })
    expect(sendWindow([ago(60_000)], now).allowed).toBe(true)
  })

  it('stops at five codes an hour until the oldest one drops out', () => {
    const five = [ago(50 * 60_000), ago(40 * 60_000), ago(30 * 60_000), ago(20 * 60_000), ago(10 * 60_000)]

    expect(sendWindow(five, now)).toEqual({ allowed: false, retryAfter: 10 * 60, reason: 'hourly' })
    expect(sendWindow(five.slice(1), now).allowed).toBe(true)
  })

  it('forgets codes older than an hour', () => {
    const old = Array.from({ length: 8 }, (_, index) => ago(HOUR_MS + index * 1000))

    expect(sendWindow(old, now).allowed).toBe(true)
  })

  it('locks the number for fifteen minutes after a code ran out of attempts', () => {
    const issued = ago(3 * 60_000)

    expect(sendWindow([issued], now, { lockedSince: issued })).toEqual({ allowed: false, retryAfter: 12 * 60, reason: 'locked' })
    expect(sendWindow([issued], new Date(issued.getTime() + LOCKOUT_MS), { lockedSince: issued }).allowed).toBe(true)
  })

  it('stops at ten codes a day, counting codes older than an hour', () => {
    const spread = Array.from({ length: 10 }, (_, index) => ago((index + 2) * HOUR_MS))

    expect(sendWindow(spread, now)).toEqual({ allowed: false, retryAfter: 13 * 3600, reason: 'daily' })
    expect(sendWindow(spread.slice(0, 9), now).allowed).toBe(true)
    expect(sendWindow(spread, new Date(spread[9].getTime() + DAY_MS)).allowed).toBe(true)
  })

  it('keeps the daily cap when the last SMS never arrived', () => {
    const spread = Array.from({ length: 10 }, (_, index) => ago((index + 2) * HOUR_MS))

    expect(sendWindow(spread, now, { lastUndelivered: true }).reason).toBe('daily')
  })

  it('lets the next code go at once when the last SMS never arrived, but keeps the hourly cap', () => {
    expect(sendWindow([ago(10_000)], now, { lastUndelivered: true })).toEqual({ allowed: true, retryAfter: 0 })

    const five = [ago(50 * 60_000), ago(40 * 60_000), ago(30 * 60_000), ago(20 * 60_000), ago(10_000)]

    expect(sendWindow(five, now, { lastUndelivered: true }).reason).toBe('hourly')
  })
})

describe('who a confirmed phone signs in', () => {
  const client = (id: string, confirmPhone: boolean) => ({ kind: 'sign_in', userId: id, confirmPhone, staff: false })

  it('signs in the account whose confirmed phone matches', () => {
    expect(decidePhoneLogin([person('a', { phoneVerified: true })], false)).toEqual(client('a', false))
  })

  it('prefers the confirmed account over one that only typed the number', () => {
    const matches = [person('typed'), person('confirmed', { phoneVerified: true, createdAt: new Date('2026-11-01') })]

    expect(decidePhoneLogin(matches, false)).toEqual(client('confirmed', false))
  })

  it('signs in the client who used the account last when several typed the number, and confirms it', () => {
    const matches = [
      person('older', { createdAt: new Date('2026-09-01'), lastSeenAt: new Date('2026-10-01') }),
      person('recent', { createdAt: new Date('2026-11-01'), lastSeenAt: new Date('2026-11-20') }),
      person('never', { createdAt: new Date('2026-08-01') }),
    ]

    expect(decidePhoneLogin(matches, false)).toEqual(client('recent', true))
  })

  it('falls back to the oldest client when none of them ever signed in', () => {
    const matches = [person('newer', { createdAt: new Date('2026-11-01') }), person('older', { createdAt: new Date('2026-09-01') })]

    expect(decidePhoneLogin(matches, false)).toEqual(client('older', true))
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

  it('signs staff in by phone, confirmed or typed by an administrator', () => {
    for (const role of [UserRole.Agent, UserRole.Freelancer, UserRole.Manager, UserRole.Admin]) {
      expect(decidePhoneLogin([person('s', { role, phoneVerified: true })], false), role).toEqual({ kind: 'sign_in', userId: 's', confirmPhone: false, staff: true })
      expect(decidePhoneLogin([person('s', { role })], false), role).toEqual({ kind: 'sign_in', userId: 's', confirmPhone: true, staff: true })
    }
  })

  it('leaves a phone confirmed by staff with staff, even when a client typed it too', () => {
    const matches = [person('client'), person('agent', { role: UserRole.Agent, phoneVerified: true })]

    expect(decidePhoneLogin(matches, true)).toEqual({ kind: 'sign_in', userId: 'agent', confirmPhone: false, staff: true })
  })

  it('opens nothing when an unconfirmed number sits on staff and another account', () => {
    expect(decidePhoneLogin([person('client'), person('agent', { role: UserRole.Agent })], true)).toEqual({ kind: 'ambiguous' })
    expect(decidePhoneLogin([person('a', { role: UserRole.Manager }), person('b', { role: UserRole.Manager })], true)).toEqual({ kind: 'ambiguous' })
  })

  it('keeps a deactivated account out instead of opening a second one', () => {
    expect(decidePhoneLogin([person('a', { phoneVerified: true, archived: true })], true)).toEqual({ kind: 'deactivated' })
    expect(decidePhoneLogin([person('a', { archived: true })], true)).toEqual({ kind: 'deactivated' })
    expect(decidePhoneLogin([person('s', { role: UserRole.Manager, archived: true })], true)).toEqual({ kind: 'deactivated' })
    expect(decidePhoneLogin([person('old', { archived: true }), person('live', { createdAt: new Date('2026-11-01') })], true))
      .toEqual(client('live', true))
  })

  it('does not count a deactivated colleague as a second holder of the number', () => {
    const matches = [person('gone', { role: UserRole.Agent, archived: true }), person('agent', { role: UserRole.Agent })]

    expect(decidePhoneLogin(matches, false)).toEqual({ kind: 'sign_in', userId: 'agent', confirmPhone: true, staff: true })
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
