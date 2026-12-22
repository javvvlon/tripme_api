import { afterEach, describe, expect, it, vi } from 'vitest'
import { EsimPaymentState } from '~/modules/esim/payments/gateway'
import { uzumConfig } from './uzum.config'
import { UzumEsimGateway, esimCart, esimStanding } from './uzum-esim.gateway'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const env = { UZUM_ENABLED: '1', UZUM_TERMINAL_ID: 'terminal', UZUM_API_KEY: 'key', UZUM_BASE_URL: 'https://checkout.example', UZUM_RECEIPTS: '1' }

const fiscal = { title: 'eSIM Турция, 3 ГБ, дней: 30', productId: 'ESIM-1001', principalTin: '123456789', productCode: '10703999001000000', packageCode: '1495086', vatPercent: 0 }

const remote = (status: string, completedAmount = 0, refundedAmount = 0) => ({ status, amount: 1_955_000, completedAmount, refundedAmount, reversedAmount: 0 })

const gateway = (patch: Record<string, string> = {}) => new UzumEsimGateway(() => uzumConfig({ ...env, ...patch }))

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('eSIM payments through the acquirer', () => {
  it('opens only with automatic receipts on', () => {
    expect(gateway().ready()).toBe(true)
    expect(gateway({ UZUM_RECEIPTS: '0' }).ready()).toBe(false)
    expect(gateway({ UZUM_ENABLED: '0' }).ready()).toBe(false)
  })

  it('puts the principal in the receipt', () => {
    const cart = esimCart('ESIM-1001-1', fiscal, 19_550)

    expect(cart).toMatchObject({ cartId: 'ESIM-1001-1', receiptType: 'PURCHASE', total: 1_955_000 })
    expect(cart.items[0]).toMatchObject({ quantity: 1, unitPrice: 1_955_000, total: 1_955_000, receiptParams: { TIN: '123456789', spic: '10703999001000000', packageCode: '1495086', vatPercent: 0 } })
    expect(esimCart('n', { ...fiscal, principalTin: '12345678901234' }, 1).items[0]!.receiptParams).toMatchObject({ PINFL: '12345678901234' })
  })

  it('reads the standing of a payment', () => {
    expect(esimStanding(remote('REGISTERED')).state).toBe(EsimPaymentState.Registered)
    expect(esimStanding(remote('COMPLETED', 1_955_000))).toEqual({ state: EsimPaymentState.Paid, paidUzs: 19_550, refundedUzs: 0 })
    expect(esimStanding(remote('DECLINED')).state).toBe(EsimPaymentState.Closed)
    expect(esimStanding(remote('REFUNDED', 1_955_000, 1_955_000))).toEqual({ state: EsimPaymentState.Refunded, paidUzs: 19_550, refundedUzs: 19_550 })
    expect(esimStanding(remote('REFUNDED', 1_955_000, 100_000)).state).toBe(EsimPaymentState.Paid)
    expect(esimStanding(remote('REVERSED', 1_955_000))).toEqual({ state: EsimPaymentState.Refunded, paidUzs: 19_550, refundedUzs: 19_550 })
  })

  it('sends the same operation key when a refund is repeated, with the item in the cart', async () => {
    const calls: Array<{ url: string, operation: string, body: { amount: number, cart: { items: unknown[] } } }> = []

    vi.stubGlobal('fetch', async (url: string, init: { headers: Record<string, string>, body: string }) => {
      calls.push({ url, operation: init.headers['X-Operation-Id']!, body: JSON.parse(init.body) })

      return new Response(JSON.stringify({ errorCode: 0, result: { operationId: 'o-1' } }))
    })

    const refund = { externalId: 'x-1', number: 'ESIM-1001-1', amountUzs: 19_550, refundedUzs: 0, fiscal }

    await gateway().refund(refund)
    await gateway().refund(refund)

    expect(calls[0]!.url).toBe('https://checkout.example/api/v1/acquiring/refund')
    expect(calls[0]!.operation).toBe(calls[1]!.operation)
    expect(calls[0]!.body.cart.items).toEqual([{ productId: 'ESIM-1001', quantity: 1, receiptParams: { TIN: '123456789', spic: '10703999001000000', packageCode: '1495086', vatPercent: 0 } }])
  })

  it('finds the sale receipt link', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ errorCode: 0, result: { receipts: [{ receiptType: 'REFUND', receiptUrl: 'https://ofd.example/r' }, { receiptType: 'PURCHASE', receiptUrl: 'https://ofd.example/s' }] } })))

    expect(await gateway().receiptUrl('x-1')).toBe('https://ofd.example/s')
  })
})
