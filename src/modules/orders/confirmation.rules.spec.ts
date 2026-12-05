import { describe, expect, it } from 'vitest'
import { ESIM_CHECKS, advanceTarget, confirmationOf } from './confirmation.rules'
import type { IConfirmationFacts } from './confirmation.rules'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const facts = (patch: Partial<IConfirmationFacts> = {}): IConfirmationFacts => ({
  items: [
    { title: 'ELAN HOTEL TAKSIM 3*', kind: 'package', status: 'confirmed', required: true },
    { title: 'Трансфер', kind: 'transfer', status: 'draft', required: false },
  ],
  contractSignedAt: new Date('2026-10-08T10:00:00Z'),
  depositMet: true,
  receivedUzs: 5_000_000,
  depositUzs: 4_000_000,
  legacyPaid: false,
  passportExpiresAt: '2029-01-01',
  passportProblem: null,
  ...patch,
})

describe('eSIM order confirmation', () => {
  it('needs only the supplier and the payment', () => {
    const result = confirmationOf(facts({
      items: [{ title: 'eSIM Турция · 10 ГБ · 30 дней', kind: 'esim', status: 'confirmed', required: true }],
      contractSignedAt: null,
      passportExpiresAt: null,
    }), 'enforce', ESIM_CHECKS)

    expect(result.checks).toEqual(['suppliers', 'deposit'])
    expect(result.missing).toEqual([])
    expect(result.ready).toBe(true)
  })

  it('still waits for the payment', () => {
    const result = confirmationOf(facts({ depositMet: false, contractSignedAt: null, passportExpiresAt: null }), 'enforce', ESIM_CHECKS)

    expect(result.missing).toEqual(['deposit'])
  })
})

describe('order confirmation rule', () => {
  it('is ready when suppliers, contract, deposit and passport are all fine', () => {
    const result = confirmationOf(facts(), 'enforce')

    expect(result.ready).toBe(true)
    expect(result.missing).toEqual([])
  })

  it('lists required services still waiting for the supplier', () => {
    const result = confirmationOf(facts({ items: [{ title: 'Rixos', kind: 'package', status: 'requested', required: true }] }), 'enforce')

    expect(result.suppliers).toEqual({ ok: false, pending: ['Rixos'] })
    expect(result.missing).toEqual(['suppliers'])
  })

  it('ignores cancelled and optional services', () => {
    const result = confirmationOf(facts({ items: [
      { title: 'Old tour', kind: 'package', status: 'cancelled', required: true },
      { title: 'Страховка', kind: 'insurance', status: 'draft', required: false },
    ] }), 'enforce')

    expect(result.suppliers.ok).toBe(true)
  })

  it('needs a signed contract, the deposit and a valid passport', () => {
    const result = confirmationOf(facts({ contractSignedAt: null, depositMet: false, passportExpiresAt: null }), 'enforce')

    expect(result.missing).toEqual(['contract', 'deposit', 'passport'])
    expect(result.passport.problem).toBe('missing')
    expect(result.ready).toBe(false)
  })

  it('accepts orders paid before the payment log', () => {
    expect(confirmationOf(facts({ depositMet: false, legacyPaid: true }), 'enforce').deposit.ok).toBe(true)
  })

  it('reports a short passport', () => {
    expect(confirmationOf(facts({ passportProblem: 'short' }), 'warn').passport).toEqual({ ok: false, problem: 'short' })
  })
})

describe('moving the order on by itself', () => {
  const base = (over: Partial<IConfirmationFacts> = {}): IConfirmationFacts => ({
    items: [{ title: 'Rixos', kind: 'package', status: 'confirmed', required: true }],
    contractSignedAt: null,
    depositMet: false,
    receivedUzs: 0,
    depositUzs: 1000,
    legacyPaid: false,
    passportExpiresAt: null,
    passportProblem: null,
    ...over,
  })

  const secured = (over: Partial<IConfirmationFacts> = {}): IConfirmationFacts =>
    base({ contractSignedAt: new Date(), depositMet: true, ...over })

  it('confirms the order once the supplier confirms, while the rule only warns', () => {
    expect(advanceTarget('requested', confirmationOf(base(), 'warn'), null)).toBe('confirmed')
    expect(advanceTarget('draft', confirmationOf(secured(), 'warn'), null)).toBe('confirmed')
  })

  it('waits for every check when the rule is enforced', () => {
    expect(advanceTarget('requested', confirmationOf(base(), 'enforce'), null)).toBeNull()
    expect(advanceTarget('draft', confirmationOf(secured(), 'enforce'), null)).toBe('requested')

    const ready = base({ contractSignedAt: new Date(), depositMet: true, passportExpiresAt: '2030-01-01' })

    expect(advanceTarget('requested', confirmationOf(ready, 'enforce'), null)).toBe('confirmed')
  })

  it('never moves without the supplier, past a bad passport, or out of a later status', () => {
    const pending = base({ items: [{ title: 'Rixos', kind: 'package', status: 'requested', required: true }] })

    expect(advanceTarget('requested', confirmationOf(pending, 'warn'), null)).toBeNull()
    expect(advanceTarget('requested', confirmationOf(base(), 'warn'), 'short')).toBeNull()
    expect(advanceTarget('draft', confirmationOf(secured(), 'warn'), 'expired')).toBe('requested')
    expect(advanceTarget('issued', confirmationOf(base(), 'warn'), null)).toBeNull()
    expect(advanceTarget('cancelled', confirmationOf(base(), 'warn'), null)).toBeNull()
  })
})

describe('sending the request to the operator', () => {
  it('needs the signed contract and the deposit before a tour leaves the draft', () => {
    expect(confirmationOf(facts()).request).toEqual({ ready: true, missing: [] })
    expect(confirmationOf(facts({ contractSignedAt: null })).request).toEqual({ ready: false, missing: ['contract'] })
    expect(confirmationOf(facts({ depositMet: false })).request).toEqual({ ready: false, missing: ['deposit'] })
  })

  it('holds the request when the passport ends within six months of the return, but not when it is still unknown', () => {
    expect(confirmationOf(facts({ passportProblem: 'short' })).request).toEqual({ ready: false, missing: ['passport'] })
    expect(confirmationOf(facts({ passportProblem: 'expired', depositMet: false })).request).toEqual({ ready: false, missing: ['deposit', 'passport'] })
    expect(confirmationOf(facts({ passportProblem: 'short' }), 'warn', ESIM_CHECKS).request.ready).toBe(true)
  })

  it('ignores a missing passport and the supplier, which come later', () => {
    const later = facts({ passportExpiresAt: null, items: [{ title: 'Rixos', kind: 'package', status: 'draft', required: true }] })

    expect(confirmationOf(later).request.ready).toBe(true)
    expect(confirmationOf(later).ready).toBe(false)
  })

  it('needs only the full payment for eSIM', () => {
    expect(confirmationOf(facts({ contractSignedAt: null }), 'warn', ESIM_CHECKS).request.ready).toBe(true)
    expect(confirmationOf(facts({ depositMet: false }), 'warn', ESIM_CHECKS).request.missing).toEqual(['deposit'])
  })

  it('counts orders paid before the payment log as secured', () => {
    expect(confirmationOf(facts({ depositMet: false, legacyPaid: true })).request.ready).toBe(true)
  })

  it('keeps an unsecured draft where it is, even when the operator already confirmed', () => {
    const facts = { items: [{ title: 'Rixos', kind: 'package', status: 'confirmed', required: true }], contractSignedAt: null, depositMet: false, receivedUzs: 0, depositUzs: 1000, legacyPaid: false, passportExpiresAt: '2030-01-01', passportProblem: null }

    expect(advanceTarget('draft', confirmationOf(facts, 'warn'), null)).toBeNull()
    expect(advanceTarget('draft', confirmationOf({ ...facts, depositMet: true }, 'warn'), null)).toBeNull()
  })
})
