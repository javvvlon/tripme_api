import { describe, expect, it } from 'vitest'
import { esimFiscalCodes, isPrincipalTin } from './fiscal'
import { EsimPaymentState } from './gateway'
import { capturedUzs, nextPaymentNumber, sessionLive, settledState } from './payment.rules'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const at = new Date('2026-12-22T10:00:00Z')

const row = { state: EsimPaymentState.Registered, url: 'https://pay.example/1', externalId: 'x-1', createdAt: at }

const remote = (state: EsimPaymentState, paidUzs = 0) => ({ state, paidUzs, refundedUzs: 0 })

describe('eSIM payment rules', () => {
  it('numbers every attempt of a purchase', () => {
    expect(nextPaymentNumber(1001, [])).toBe('ESIM-1001-1')
    expect(nextPaymentNumber(1001, ['ESIM-1001-1', 'ESIM-1001-4', 'ESIM-10011-9'])).toBe('ESIM-1001-5')
  })

  it('returns the same payment page until its session ends', () => {
    expect(sessionLive(row, 1200, at.getTime() + 1_199_000)).toBe(true)
    expect(sessionLive(row, 1200, at.getTime() + 1_200_000)).toBe(false)
    expect(sessionLive({ ...row, state: EsimPaymentState.Failed }, 1200, at.getTime())).toBe(false)
  })

  it('closes an unpaid session only after it can no longer be paid', () => {
    expect(settledState(row, remote(EsimPaymentState.Registered), 1200, at.getTime() + 1_230_000)).toBe(EsimPaymentState.Registered)
    expect(settledState(row, remote(EsimPaymentState.Registered), 1200, at.getTime() + 1_260_000)).toBe(EsimPaymentState.Closed)
    expect(settledState(row, remote(EsimPaymentState.Paid, 1), 1200, at.getTime() + 9_999_000)).toBe(EsimPaymentState.Paid)
  })

  it('counts a payment as captured only for the full amount', () => {
    expect(capturedUzs(19_550, remote(EsimPaymentState.Paid, 19_550))).toBe(true)
    expect(capturedUzs(19_550, remote(EsimPaymentState.Paid, 19_549))).toBe(false)
    expect(capturedUzs(19_550, remote(EsimPaymentState.Registered, 19_550))).toBe(false)
  })
})

describe('eSIM receipt codes', () => {
  const env = { ESIM_SPIC: '10703999001000000', ESIM_PACKAGE_CODE: '1495086', ESIM_VAT_PERCENT: '0' }

  it('has no defaults: a missing code closes online payment', () => {
    expect(esimFiscalCodes(env)).toEqual({ productCode: '10703999001000000', packageCode: '1495086', vatPercent: 0 })
    expect(esimFiscalCodes({})).toBeNull()

    for (const key of Object.keys(env)) expect(esimFiscalCodes({ ...env, [key]: '' }), key).toBeNull()
  })

  it('takes a company or a personal tax number', () => {
    expect(isPrincipalTin('123456789')).toBe(true)
    expect(isPrincipalTin('12345678901234')).toBe(true)
    expect(isPrincipalTin('')).toBe(false)
  })
})
