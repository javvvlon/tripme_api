import type { HttpException } from '@nestjs/common'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ESIM_ERRORS, localizedEsimBody } from './esim.errors'
import { PAYMENT_WINDOW_MS, PurchaseStatus, checkoutOf, expired, idempotencyKeyOf, incomeUzs, issueOverdue, marginPercent, maskEmail, newToken, priceUzs } from './esim.rules'
import { SandboxEsimProvider } from './provider/sandbox.provider'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const valid = { plan_id: 'sbx-tr-3072-15', email: ' Aziz@Example.UZ ', phone: '+998 93 555-11-22', locale: 'uz', accept_offer: true, accept_final: true }

const codeOf = (run: () => unknown): string => {
  try {
    run()
  }
  catch (error) {
    return ((error as HttpException).getResponse() as { code: string }).code
  }

  return ''
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('eSIM prices', () => {
  it('sells at the supplier price in sum, with no margin by default', () => {
    vi.stubEnv('ESIM_MARGIN_PERCENT', '')

    expect(marginPercent()).toBe(0)
    expect(priceUzs({ wholesaleUsd: 8.51, retailUzs: 103_040 }, null, 0)).toBe(103_040)
  })

  it('adds a margin only when one is set, rounded up to a thousand', () => {
    vi.stubEnv('ESIM_MARGIN_PERCENT', '25')

    expect(marginPercent()).toBe(25)
    expect(priceUzs({ wholesaleUsd: 8.51, retailUzs: 103_040 }, null, 25)).toBe(129_000)
  })

  it('converts a dollar price by the rate, and refuses without one', () => {
    expect(priceUzs({ wholesaleUsd: 9 }, 11809.19, 35)).toBe(144_000)
    expect(priceUzs({ wholesaleUsd: 4.5 }, 12000, 0)).toBe(54_000)
    expect(() => priceUzs({ wholesaleUsd: 9 }, null, 0)).toThrow()
    expect(() => priceUzs({ wholesaleUsd: 0 }, 12000, 0)).toThrow()
  })

  it('counts our income as the supplier commission plus any margin', () => {
    const row = { priceUzs: 100_000, wholesaleUsd: 8, fxRate: 0, marginPercent: 0, commissionPercent: 8 }

    expect(incomeUzs(row)).toBe(8_000)
    expect(incomeUzs({ ...row, priceUzs: 125_000, marginPercent: 25 })).toBe(33_000)
    expect(incomeUzs({ ...row, commissionPercent: 0 })).toBe(0)
    expect(incomeUzs({ ...row, commissionPercent: 0, fxRate: 10_000 })).toBe(20_000)
  })
})

describe('eSIM rules', () => {
  it('reads a checkout', () => {
    expect(checkoutOf(valid)).toEqual({ planId: 'sbx-tr-3072-15', email: 'aziz@example.uz', phone: '+998935551122', locale: 'uz' })
    expect(checkoutOf({ ...valid, locale: 'de' }).locale).toBe('ru')
  })

  it('refuses a checkout it cannot deliver', () => {
    expect(codeOf(() => checkoutOf({ ...valid, plan_id: '' }))).toBe('esim_plan_required')
    expect(codeOf(() => checkoutOf({ ...valid, email: 'aziz@' }))).toBe('esim_email')
    expect(codeOf(() => checkoutOf({ ...valid, phone: '935551122' }))).toBe('esim_phone')
  })

  it('refuses a checkout without both consents, and takes only a real yes', () => {
    expect(codeOf(() => checkoutOf({ ...valid, accept_final: undefined }))).toBe('esim_consent_final')
    expect(codeOf(() => checkoutOf({ ...valid, accept_offer: false }))).toBe('esim_consent_offer')
    expect(codeOf(() => checkoutOf({ ...valid, accept_final: 'true' as never }))).toBe('esim_consent_final')
  })

  it('needs an idempotency key', () => {
    expect(idempotencyKeyOf(' 2f1c9a52-7d3e-4b7e-9c55-0f0f8f1f2a3b ')).toBe('2f1c9a52-7d3e-4b7e-9c55-0f0f8f1f2a3b')
    expect(codeOf(() => idempotencyKeyOf(undefined))).toBe('esim_key_required')
    expect(codeOf(() => idempotencyKeyOf('short'))).toBe('esim_key_required')
  })

  it('answers every refusal in three languages', () => {
    for (const [code, { status, text }] of Object.entries(ESIM_ERRORS)) {
      expect(Object.keys(text).sort(), code).toEqual(['en', 'ru', 'uz'])
      expect(localizedEsimBody({ code }, status, 'uz')).toMatchObject({ code, message: text.uz })
    }
  })

  it('names no supplier or acquirer in a refusal', () => {
    expect(JSON.stringify(ESIM_ERRORS)).not.toMatch(/\b(uzum|payme|click|esimo)\b/i)
  })

  it('calls an eSIM overdue two minutes after the payment', () => {
    const at = new Date('2026-12-22T10:00:00Z')

    expect(issueOverdue(PurchaseStatus.Paid, at, at.getTime() + 119_000)).toBe(false)
    expect(issueOverdue(PurchaseStatus.Paid, at, at.getTime() + 120_000)).toBe(true)
    expect(issueOverdue(PurchaseStatus.Issued, at, at.getTime() + 600_000)).toBe(false)
  })

  it('keeps the receipt link hard to guess and the email private', () => {
    expect(newToken()).toMatch(/^[\w-]{24}$/)
    expect(newToken()).not.toBe(newToken())
    expect(maskEmail('aziz@example.uz')).toBe('az••@example.uz')
  })

  it('lets an unpaid purchase lapse after the payment window', () => {
    const at = new Date('2026-10-08T10:00:00Z')

    expect(expired(PurchaseStatus.AwaitingPayment, at, at.getTime() + PAYMENT_WINDOW_MS + 1)).toBe(true)
    expect(expired(PurchaseStatus.AwaitingPayment, at, at.getTime() + 1000)).toBe(false)
    expect(expired(PurchaseStatus.Issued, at, at.getTime() + PAYMENT_WINDOW_MS * 2)).toBe(false)
  })
})

describe('sandbox eSIM provider', () => {
  const provider = new SandboxEsimProvider()

  it('offers every country with its cheapest plan', async () => {
    const countries = await provider.countries()
    const turkey = countries.find(country => country.code === 'TR')

    expect(turkey).toMatchObject({ plans: 6, fromUsd: 4.5 })
  })

  it('issues an installable eSIM', async () => {
    const plan = (await provider.plan('sbx-tr-3072-15'))!
    const esim = await provider.issue(plan, 'ESIM-1001')

    expect(esim.lpa).toBe(`LPA:1$${esim.smdp}$${esim.activationCode}`)
    expect(esim.iccid).toMatch(/^8999\d{15}$/)
  })
})
