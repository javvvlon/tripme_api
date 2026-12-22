import { describe, expect, it } from 'vitest'
import { UserRole } from '~/modules/auth/contracts/auth'
import {
  codeHmac, codeWays, consentsGiven, groupSums, paperContractAllowed, readinessOf, signingSecret, snapshotChanges, snapshotHash, tashkentStamp, tripEnd,
} from './signing.rules'
import type { IReadinessInput, ISigningSnapshot } from './signing.rules'
import { travellerFields } from './signing.service'

/**
 * @author Javlon Khalimjonov
 */
const snapshot = (patch: Partial<ISigningSnapshot> = {}): ISigningSnapshot => ({
  v: 1,
  order: { id: 'o-1', ref: 'ORD-2026-0341' },
  client: { name: 'Timur Rakhimov' },
  trip: { country: 'Турция', hotel: 'Constantinopolis Hotel 3*', check_in: '2026-12-13', return_date: '2026-12-19', nights: 6, adults: 2, children: 0 },
  services: [{ kind: 'Турпакет', title: 'Стамбул, 6 ночей', start: '2026-12-13', end: '2026-12-19', amount: 980, currency: 'USD' }],
  travellers: [
    { first_name: 'TIMUR', last_name: 'RAKHIMOV', birth_date: '1988-03-12', citizenship: 'UZ', passport_number: 'AD4817265', passport_expires_at: '2031-05-14' },
    { first_name: 'NIGORA', last_name: 'RAKHIMOVA', birth_date: '1990-08-27', citizenship: 'UZ', passport_number: 'AD5203918', passport_expires_at: '2029-09-02' },
  ],
  deposit_percent: 30,
  balance_due: '2026-12-06',
  cancellation_terms: 'до 6 декабря — до 30% стоимости',
  ...patch,
})

const ready = (patch: Partial<IReadinessInput> = {}): IReadinessInput => ({
  snapshot: snapshot(),
  phone: '998901234547',
  esim: false,
  closed: false,
  operatorTerm: null,
  ...patch,
})

describe('order snapshot hash', () => {
  it('does not depend on key order or the client contact', () => {
    const a = snapshot()
    const b = { ...snapshot(), client: { name: 'Another spelling' } }
    const reordered = Object.fromEntries(Object.entries(a).reverse()) as unknown as ISigningSnapshot

    expect(snapshotHash(b)).toBe(snapshotHash(a))
    expect(snapshotHash(reordered)).toBe(snapshotHash(a))
  })

  it('changes when anything the client agrees to changes', () => {
    const base = snapshotHash(snapshot())

    expect(snapshotHash(snapshot({ cancellation_terms: 'до 7 декабря — до 30%' }))).not.toBe(base)
    expect(snapshotHash(snapshot({ deposit_percent: 50 }))).not.toBe(base)
    expect(snapshotHash(snapshot({ balance_due: '2026-12-07' }))).not.toBe(base)
    expect(snapshotHash(snapshot({ trip: { ...snapshot().trip, check_in: '2026-12-14' } }))).not.toBe(base)
    expect(snapshotHash(snapshot({ services: [{ ...snapshot().services[0]!, amount: 990 }] }))).not.toBe(base)
    expect(snapshotHash(snapshot({ travellers: [snapshot().travellers[0]!] }))).not.toBe(base)
  })

  it('names what changed between two versions', () => {
    const before = snapshot()
    const after = snapshot({
      trip: { ...before.trip, check_in: '2026-12-14', return_date: '2026-12-20' },
      services: [{ ...before.services[0]!, amount: 1000 }],
      cancellation_terms: 'новые условия',
    })

    expect(snapshotChanges(before, after)).toEqual(['dates', 'prices', 'terms'])
    expect(snapshotChanges(before, snapshot())).toEqual([])
  })
})

describe('ready to send for signature', () => {
  it('passes a complete order', () => {
    expect(readinessOf(ready())).toEqual([])
  })

  it('needs a passport valid 180 days after the return date', () => {
    const short = snapshot({ travellers: [{ ...snapshot().travellers[0]!, passport_expires_at: '2027-06-16' }] })
    const exact = snapshot({ travellers: [{ ...snapshot().travellers[0]!, passport_expires_at: '2027-06-17' }] })

    expect(readinessOf(ready({ snapshot: short }))).toEqual([{ code: 'passport_expiry', traveller: 'RAKHIMOV TIMUR' }])
    expect(readinessOf(ready({ snapshot: exact }))).toEqual([])
  })

  it('counts the end of the trip from the nights when the return date is unknown', () => {
    expect(tripEnd({ ...snapshot().trip, return_date: null })).toBe('2026-12-19')
    expect(readinessOf(ready({ snapshot: snapshot({ trip: { ...snapshot().trip, return_date: null, nights: 0 } }) }))).toEqual([{ code: 'no_dates' }])
  })

  it('names each traveller with a missing or non-Latin field', () => {
    const issues = readinessOf(ready({ snapshot: snapshot({ travellers: [
      { first_name: 'Тимур', last_name: 'RAKHIMOV', birth_date: null, citizenship: '', passport_number: '', passport_expires_at: null },
    ] }) }))

    expect(issues.map(issue => issue.code)).toEqual(['traveller_name', 'traveller_birth', 'passport_missing'])
    expect(issues[0]!.traveller).toBe('RAKHIMOV Тимур')
  })

  it('refuses empty, priceless, closed, eSIM and phoneless orders', () => {
    const codes = readinessOf(ready({
      snapshot: snapshot({ services: [{ ...snapshot().services[0]!, amount: null }], travellers: [], cancellation_terms: '  ' }),
      phone: '',
      esim: true,
      closed: true,
    })).map(issue => issue.code)

    expect(codes).toEqual(['closed', 'esim', 'no_phone', 'no_price', 'no_travellers', 'no_terms'])
    expect(readinessOf(ready({ snapshot: snapshot({ services: [] }) })).map(issue => issue.code)).toEqual(['no_services'])
  })

  it('blocks terms that name an operator or run too long', () => {
    expect(readinessOf(ready({ operatorTerm: 'Kompas' }))).toEqual([{ code: 'terms_operator', term: 'Kompas' }])
    expect(readinessOf(ready({ snapshot: snapshot({ cancellation_terms: 'x'.repeat(4001) }) }))).toEqual([{ code: 'terms_too_long' }])
  })
})

describe('signing details', () => {
  it('groups sums with plain spaces so the SMS stays in the cheap alphabet', () => {
    expect(groupSums(11978000)).toBe('11 978 000')
    expect(groupSums(999.6)).toBe('1 000')
    expect(groupSums(0)).toBe('0')
    expect(groupSums(11978000)).not.toMatch(/ /)
  })

  it('takes both ticks, and only real true values', () => {
    expect(consentsGiven({ privacy: true, offer: true })).toBe(true)
    expect(consentsGiven({ privacy: true, offer: 'true' })).toBe(false)
    expect(consentsGiven({ privacy: true })).toBe(false)
    expect(consentsGiven(null)).toBe(false)
  })

  it('binds the stored code to one signature', () => {
    const a = codeHmac('secret', 'sig-1', '482910')

    expect(a).toMatch(/^[0-9a-f]{64}$/)
    expect(codeHmac('secret', 'sig-2', '482910')).not.toBe(a)
    expect(codeHmac('other', 'sig-1', '482910')).not.toBe(a)
  })

  it('takes its key from SIGNING_SECRET, or derives one from the JWT secret', () => {
    expect(signingSecret({ SIGNING_SECRET: 's1', JWT_SECRET: 'j' } as NodeJS.ProcessEnv)).toBe('s1')
    expect(signingSecret({ JWT_SECRET: 'j' } as NodeJS.ProcessEnv)).toMatch(/^[0-9a-f]{64}$/)
    expect(signingSecret({ JWT_SECRET: 'j' } as NodeJS.ProcessEnv)).not.toBe('j')
    expect(() => signingSecret({} as NodeJS.ProcessEnv)).toThrow()
  })

  it('prints Tashkent time to the second', () => {
    expect(tashkentStamp(new Date('2026-12-03T09:22:07.400Z'))).toBe('03.12.2026 14:22:07')
    expect(tashkentStamp(new Date('2026-12-31T20:00:00Z'))).toBe('01.01.2027 01:00:00')
  })

  it('lets only an admin upload a paper contract once online signing is live', () => {
    const live = { ONLINE_SIGNING: '1' } as NodeJS.ProcessEnv

    expect(paperContractAllowed(UserRole.Manager, {} as NodeJS.ProcessEnv)).toBe(true)
    expect(paperContractAllowed(UserRole.Manager, live)).toBe(false)
    expect(paperContractAllowed(UserRole.Agent, live)).toBe(false)
    expect(paperContractAllowed(UserRole.Admin, live)).toBe(true)
  })

  it('cleans traveller input: Latin capitals, passport without spaces, real dates only', () => {
    expect(travellerFields({ first_name: '  timur ', last_name: 'rakhimov', passport_number: 'ad 481 7265', birth_date: '12.03.1988', passport_expires_at: '2031-05-14', source_traveller_id: 'x' })).toEqual({
      first_name: 'TIMUR',
      last_name: 'RAKHIMOV',
      birth_date: null,
      gender: '',
      citizenship: '',
      passport_number: 'AD4817265',
      passport_expires_at: '2031-05-14',
      source_traveller_id: null,
    })
  })
})

describe('how the signing code can reach the client', () => {
  const sentAt = new Date('2026-12-22T10:00:00Z')
  const signer = { phoneNumber: '+998 90 123 45 47', phoneVerifiedAt: sentAt, email: 'timur@example.com', emailAddedAt: null }

  it('uses SMS for a confirmed +998 number, with the email on the account behind it', () => {
    expect(codeWays(signer, sentAt, true)).toEqual({ phone: '+998901234547', sms: true, email: 'timur@example.com' })
    expect(codeWays({ ...signer, email: null }, sentAt, true)).toMatchObject({ sms: true, email: '' })
    expect(codeWays(signer, sentAt, false)).toMatchObject({ sms: true, email: '' })
  })

  it('uses email alone for a foreign number', () => {
    expect(codeWays({ ...signer, phoneNumber: '+7 701 123-45-67', phoneVerifiedAt: null }, sentAt, true)).toEqual({ phone: '+77011234567', sms: false, email: 'timur@example.com' })
  })

  it('leaves no way until a +998 number is confirmed or a number is there', () => {
    expect(codeWays({ ...signer, phoneVerifiedAt: null }, sentAt, true)).toEqual({ phone: '+998901234547', sms: false, email: '' })
    expect(codeWays({ ...signer, phoneNumber: '' }, sentAt, true)).toEqual({ phone: '', sms: false, email: '' })
    expect(codeWays({ ...signer, phoneNumber: '+99890123454' }, sentAt, true)).toEqual({ phone: '', sms: false, email: '' })
  })

  it('does not trust an email added after the order was sent for signing', () => {
    expect(codeWays({ ...signer, emailAddedAt: new Date(sentAt.getTime() + 1000) }, sentAt, true).email).toBe('')
    expect(codeWays({ ...signer, emailAddedAt: new Date(sentAt.getTime() - 1000) }, sentAt, true).email).toBe('timur@example.com')
  })
})
