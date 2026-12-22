import type { HttpException } from '@nestjs/common'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { purchaseRow, purchaseStore } from './esim.fake'
import { ISSUE_LIMIT_MS, IssueProblem, PurchaseStatus } from './esim.rules'
import { EsimService } from './esim.service'
import { EsimPaymentState } from './payments/gateway'
import { EsimGatewayHub } from './payments/gateway.hub'
import { SandboxEsimProvider } from './provider/sandbox.provider'
import type { EsimProviderAdapter, IIssuedEsim } from './provider/esim-provider'
import type { EsimPurchaseEntity } from './purchase.entity'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const KEY = '2f1c9a52-7d3e-4b7e-9c55-0f0f8f1f2a3b'

const order = { plan_id: 'sbx-tr-3072-15', email: 'aziz@example.uz', phone: '+998935551122', locale: 'ru', accept_offer: true, accept_final: true }

const profile: IIssuedEsim = { providerRef: 'r-1', iccid: '8999', smdp: 'smdp.example', activationCode: 'A', lpa: 'LPA:1$smdp.example$A', apn: null, qrUrl: null }

const adapter = (issue: EsimProviderAdapter['issue']): EsimProviderAdapter => Object.assign(new SandboxEsimProvider(), { issue })

function setup(issue: EsimProviderAdapter['issue'] = async () => profile, rows: EsimPurchaseEntity[] = []) {
  const store = purchaseStore(rows)
  const payment = { id: 'pay-1', purchaseId: 'p-1', state: EsimPaymentState.Paid as string, refundedUzs: '0' }
  const payments = {
    registeredOf: async () => [] as unknown[],
    receiptsOf: async () => new Map(),
    find: async (externalId: string) => (externalId === 'x-1' ? payment : null),
    sync: async () => payment,
    refundAll: vi.fn(async () => 108_000),
    dueForSync: async () => [],
    unclaimedPaid: async () => [] as string[],
  }
  const announced = vi.fn(async () => true)
  const dataSource = { query: async () => [], transaction: async (run: (manager: unknown) => Promise<unknown>) => run({ getRepository: () => store }) }
  const service = new EsimService(store as never, [adapter(issue)], payments as never, new EsimGatewayHub(), {} as never, { display: async () => ({ rates: { USD: 12_000 } }) } as never, dataSource as never)

  service.onIssued(announced)

  return { service, rows, payments, payment, announced }
}

const flush = () => vi.advanceTimersByTimeAsync(0)

const kinds = (row: EsimPurchaseEntity) => row.events.map(event => event.kind)

const codeOf = async (promise: Promise<unknown>): Promise<string> => promise.then(() => '', (error: HttpException) => (error.getResponse() as { code: string }).code)

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubEnv('ESIM_SANDBOX', '1')
  vi.stubEnv('ESIM_MODE', '')
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

describe('buying an eSIM', () => {
  it('returns the same purchase for a repeated key, and refuses it for another order', async () => {
    const { service, rows } = setup()
    const first = await service.checkout(order, KEY)
    const again = await service.checkout(order, KEY)

    expect(again.token).toBe(first.token)
    expect(rows).toHaveLength(1)
    expect(rows[0]!.offerAcceptedAt).toBeInstanceOf(Date)
    expect(rows[0]!.finalAcceptedAt).toBeInstanceOf(Date)
    expect(await codeOf(service.checkout({ ...order, email: 'other@example.uz' }, KEY))).toBe('esim_key_reused')
  })

  it('creates nothing without the key or a consent', async () => {
    const { service, rows } = setup()

    expect(await codeOf(service.checkout(order, undefined))).toBe('esim_key_required')
    expect(await codeOf(service.checkout({ ...order, accept_final: false }, KEY))).toBe('esim_consent_final')
    expect(rows).toHaveLength(0)
  })

  it('stays closed without a payment gateway', async () => {
    vi.stubEnv('ESIM_SANDBOX', '')

    const { service, rows } = setup()

    expect((await service.mode()).mode).toBe('catalog')
    expect(await codeOf(service.checkout(order, KEY))).toBe('esim_checkout_closed')
    expect(rows).toHaveLength(0)
  })
})

describe('issuing a paid eSIM', () => {
  it('issues once however many times the bank reports the payment', async () => {
    const issue = vi.fn(async () => profile)
    const { service, rows, announced } = setup(issue, [purchaseRow()])

    await service.paymentChanged('x-1', '')
    await service.paymentChanged('x-1', '')
    await flush()

    expect(issue).toHaveBeenCalledTimes(1)
    expect(announced).toHaveBeenCalledTimes(1)
    expect(rows[0]!.status).toBe(PurchaseStatus.Issued)
    expect(kinds(rows[0]!)).toEqual(['paid', 'issued'])
  })

  it('raises «not issued» at two minutes and still takes a late profile', async () => {
    let answer: (esim: IIssuedEsim) => void = () => undefined
    const { service, rows, announced } = setup(() => new Promise((resolve) => { answer = resolve }), [purchaseRow()])

    await service.paymentChanged('x-1', '')
    await vi.advanceTimersByTimeAsync(ISSUE_LIMIT_MS - 1000)
    expect(rows[0]!.status).toBe(PurchaseStatus.Paid)

    await vi.advanceTimersByTimeAsync(1000)
    expect(rows[0]).toMatchObject({ status: PurchaseStatus.IssueFailed, issueError: IssueProblem.Timeout })

    answer(profile)
    await flush()
    expect(rows[0]!.status).toBe(PurchaseStatus.Issued)
    expect(announced).toHaveBeenCalledTimes(1)
  })

  it('does not revive a refunded purchase when the profile comes late', async () => {
    let answer: (esim: IIssuedEsim) => void = () => undefined
    const { service, rows, announced } = setup(() => new Promise((resolve) => { answer = resolve }), [purchaseRow()])

    await service.paymentChanged('x-1', '')
    await vi.advanceTimersByTimeAsync(ISSUE_LIMIT_MS)
    await service.refund('p-1', 'u-9')
    answer(profile)
    await flush()

    expect(rows[0]!.status).toBe(PurchaseStatus.Cancelled)
    expect(rows[0]!.refundedAt).toBeInstanceOf(Date)
    expect(announced).not.toHaveBeenCalled()
  })

  it('issues again on staff request and keeps the trail', async () => {
    let ok = false
    const { service, rows } = setup(async () => { if (!ok) throw new Error('no stock'); return profile }, [purchaseRow()])

    await service.paymentChanged('x-1', '')
    await flush()
    expect(rows[0]).toMatchObject({ status: PurchaseStatus.IssueFailed, issueError: 'no stock' })

    ok = true

    expect((await service.retry('p-1', 'u-9')).status).toBe(PurchaseStatus.Issued)
    expect(kinds(rows[0]!)).toEqual(['paid', 'issue_failed', 'retried', 'issued'])
    expect(await codeOf(service.retry('p-1', 'u-9'))).toBe('esim_retry_state')
  })
})

describe('refunds and cancellations', () => {
  it('refunds only an eSIM that was not issued', async () => {
    const issued = setup(undefined, [purchaseRow({ status: PurchaseStatus.Issued, esim: { ...profile } })])

    expect(await codeOf(issued.service.refund('p-1', 'u-9'))).toBe('esim_refund_state')
    expect(issued.payments.refundAll).not.toHaveBeenCalled()

    const failed = setup(undefined, [purchaseRow({ status: PurchaseStatus.IssueFailed, paidAt: new Date() })])

    expect(await failed.service.refund('p-1', 'u-9')).toMatchObject({ status: PurchaseStatus.Cancelled })
    expect(failed.payments.refundAll).toHaveBeenCalledTimes(1)
    expect(await codeOf(failed.service.refund('p-1', 'u-9'))).toBe('esim_refund_state')
  })

  it('cancels only an unpaid purchase', async () => {
    const { service, rows } = setup(undefined, [purchaseRow(), purchaseRow({ id: 'p-2', status: PurchaseStatus.Paid })])

    expect((await service.cancel('p-1', 'u-9')).status).toBe(PurchaseStatus.Cancelled)
    expect(await codeOf(service.cancel('p-2', 'u-9'))).toBe('esim_cancel_state')
    expect(await codeOf(service.cancel('p-3', 'u-9'))).toBe('esim_not_found')
    expect(rows[0]!.events[0]).toMatchObject({ kind: 'cancelled', by: 'u-9' })
  })

  it('raises an alarm when a cancelled purchase is paid after all', async () => {
    const { service, rows } = setup(undefined, [purchaseRow({ status: PurchaseStatus.Cancelled })])

    await service.paymentChanged('x-1', '')

    expect(rows[0]).toMatchObject({ status: PurchaseStatus.IssueFailed, issueError: IssueProblem.PaidAfterCancel })
  })

  it('closes a purchase the bank refunded on its own', async () => {
    const { service, rows, payment } = setup(undefined, [purchaseRow({ status: PurchaseStatus.IssueFailed, paidAt: new Date() })])

    payment.state = EsimPaymentState.Refunded
    await service.paymentChanged('x-1', '')

    expect(rows[0]!.status).toBe(PurchaseStatus.Cancelled)
    expect(rows[0]!.refundedAt).toBeInstanceOf(Date)
  })

  it('leaves payments of other modules alone', async () => {
    expect(await setup().service.paymentChanged('unknown', '')).toBe(false)
  })
})
