import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AccountService } from '~/modules/account/account.service'
import { EsimService } from './esim.service'
import { clientEsim, clientPlan } from './esim.client'
import { EsimPaymentMethod, PurchaseStatus } from './esim.rules'
import { EsimoProvider } from './provider/esimo.provider'
import { SandboxEsimProvider } from './provider/sandbox.provider'
import type { IEsimProvider } from './provider/esim-provider'
import type { IPaymentGateway } from './payments/gateway'
import type { EsimPurchaseEntity } from './purchase.entity'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const COST_KEY = /wholesale|fx_?rate|margin|cost|retail|provider/i

const LEAKS = ['7.37', '12345', '131000', 'IOKA-ORDER-991']

const keysOf = (value: unknown): string[] => {
  if (Array.isArray(value)) return value.flatMap(keysOf)
  if (value && typeof value === 'object') return Object.entries(value).flatMap(([key, inner]) => [key, ...keysOf(inner)])

  return []
}

const expectClean = (payload: unknown) => {
  const json = JSON.stringify(payload)

  expect(keysOf(payload).filter(key => COST_KEY.test(key))).toEqual([])
  for (const leak of LEAKS) expect(json).not.toContain(leak)
}

const storedPlan = {
  id: 'pkg-tr-3gb',
  country: 'TR',
  title: 'Turkey 3 GB · 15 days',
  dataMb: 3072,
  days: 15,
  wholesaleUsd: 7.37,
  retailUzs: 131000,
  networks: ['Turkcell'],
}

const issued = {
  providerRef: 'IOKA-ORDER-991',
  iccid: '8999000000000000001',
  smdp: 'smdp.example.net',
  activationCode: 'ABC123',
  lpa: 'LPA:1$smdp.example.net$ABC123',
  apn: 'internet',
  qrUrl: null,
}

const purchase = (patch: Partial<EsimPurchaseEntity> = {}): EsimPurchaseEntity => ({
  id: 'p-1',
  number: '42',
  token: 'tok_abcdefghijklmnopqrstu',
  status: PurchaseStatus.Issued,
  country: 'TR',
  planId: storedPlan.id,
  plan: { ...storedPlan },
  provider: 'ioka',
  wholesaleUsd: '7.37',
  fxRate: '12345.67',
  marginPercent: '35',
  priceUzs: '129000',
  email: 'aziz@example.uz',
  userId: 'u-1',
  phone: '+998935551122',
  locale: 'ru',
  paymentMethod: EsimPaymentMethod.Card,
  paymentTxn: null,
  paymentState: null,
  paymentCreatedMs: null,
  paymentPerformedMs: null,
  paymentCancelledMs: null,
  paymentCancelReason: null,
  paidAt: new Date(),
  esim: { ...issued },
  issueError: '',
  issueAttempts: 1,
  createdAt: new Date(),
  updatedAt: new Date(),
  ...patch,
})

const matches = (row: EsimPurchaseEntity, where: Partial<EsimPurchaseEntity>) =>
  Object.entries(where).every(([key, value]) => row[key as keyof EsimPurchaseEntity] === value)

const repositoryOf = (rows: EsimPurchaseEntity[]) => ({
  find: async () => rows,
  findOne: async ({ where }: { where: Partial<EsimPurchaseEntity> }) => rows.find(row => matches(row, where)) ?? null,
  findOneOrFail: async ({ where }: { where: Partial<EsimPurchaseEntity> }) => rows.find(row => matches(row, where))!,
  create: (input: Partial<EsimPurchaseEntity>) => input,
  save: async (input: Partial<EsimPurchaseEntity>) => {
    const row = purchase({ id: `p-${rows.length + 1}`, number: String(100 + rows.length), esim: null, paidAt: null, issueAttempts: 0, ...input })

    rows.push(row)

    return row
  },
})

const gateway: IPaymentGateway = {
  method: EsimPaymentMethod.Card,
  sandbox: true,
  startUrl: input => `https://pay.example/${input.token}`,
}

const rates = { display: async () => ({ rates: { USD: 12345.67 } }) }

const esimService = (rows: EsimPurchaseEntity[], provider: IEsimProvider = new SandboxEsimProvider()) =>
  new EsimService(repositoryOf(rows) as never, provider, [gateway], rates as never)

const none = {} as never

beforeEach(() => {
  vi.stubEnv('ESIM_MODE', '')
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('client eSIM payloads', () => {
  it('lists account eSIMs with the plan a traveller sees, never our purchase price', async () => {
    const account = new AccountService(none, none, none, none, none, repositoryOf([purchase()]) as never, none, none, none, none, none)
    const [row] = await account.esimPurchases('u-1')

    expectClean(row)
    expect(row!.plan).toEqual({
      id: 'pkg-tr-3gb',
      country: 'TR',
      title: 'Turkey 3 GB · 15 days',
      data_gb: 3,
      dataMb: 3072,
      days: 15,
      networks: ['Turkcell'],
    })
    expect(row!.price_uzs).toBe(129000)
  })

  it('shows a purchase with its install codes but without provider internals', async () => {
    const payload = await esimService([purchase()]).byToken('tok_abcdefghijklmnopqrstu')

    expectClean(payload)
    expect(payload.plan.price_usd).toBe(0)
    expect(payload.esim).toEqual({
      iccid: '8999000000000000001',
      smdp: 'smdp.example.net',
      activationCode: 'ABC123',
      lpa: 'LPA:1$smdp.example.net$ABC123',
      apn: 'internet',
      qrUrl: null,
    })
  })

  it('keeps a stored purchase clean after the catalog moves to the affiliate partner', async () => {
    const payload = await esimService([purchase()], new EsimoProvider(async () => [])).byToken('tok_abcdefghijklmnopqrstu')

    expectClean(payload)
    expect(payload.plan.price_usd).toBe(0)
  })

  it('answers a checkout with the retail price only and keeps the cost for staff', async () => {
    const rows: EsimPurchaseEntity[] = []
    const service = esimService(rows)
    const payload = await service.checkout({ plan_id: 'sbx-tr-3072-15', email: 'aziz@example.uz', phone: '+998935551122', method: 'card', locale: 'ru' })
    const plan = await new SandboxEsimProvider().plan('sbx-tr-3072-15')

    expectClean(payload)
    expect(keysOf(payload.plan).sort()).toEqual(['country', 'data_gb', 'days', 'id', 'networks', 'price_usd', 'price_uzs'])
    expect(payload.plan.price_usd).toBe(0)
    expect(payload.esim).toBeNull()
    expect(rows[0]!.wholesaleUsd).toBe(String(plan!.wholesaleUsd))
    expect(rows[0]!.fxRate).toBe('12345.67')
    expect(rows[0]!.plan.wholesaleUsd).toBe(plan!.wholesaleUsd)
  })

  it('prices the public catalog in sum only', async () => {
    const service = esimService([])
    const countries = await service.countries()
    const plans = await service.plans('tr')

    expectClean(countries)
    expectClean(plans)
    expect(countries.every(country => country.from_usd === 0)).toBe(true)
    expect(plans.every(plan => plan.price_usd === 0)).toBe(true)
  })

  it('reads old or partial stored rows without failing', () => {
    expect(clientEsim(null)).toBeNull()
    expect(clientPlan(null)).toEqual({ id: '', country: '', title: '', data_gb: null, dataMb: null, days: 0, networks: [] })
    expect(clientEsim({ iccid: '1', apn: '' })).toEqual({ iccid: '1', smdp: '', activationCode: '', lpa: '', apn: null, qrUrl: null })
  })
})
