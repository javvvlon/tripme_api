import { describe, expect, it } from 'vitest'
import { UzumReceiptType, receiptsReady, uzumConfig } from './uzum.config'
import {
  UzumPayKind, UzumPaymentState, UzumRemoteStatus,
  amountFor, callbackOf, cartOf, depositDue, fromTiyin, localeOf, offerOf, paymentNumber, planSync, toTiyin, unavailableReason,
} from './uzum.rules'
import type { IPayableOrder } from './uzum.rules'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const env = {
  UZUM_ENABLED: '1',
  UZUM_TERMINAL_ID: 'terminal',
  UZUM_API_KEY: 'key',
  UZUM_BASE_URL: 'https://checkout.example/',
}

const order: IPayableOrder = {
  orderNo: 1024,
  status: 'draft',
  legacyPaid: false,
  balanceUzs: 12_000_000,
  receivedUzs: 0,
  depositUzs: 3_600_000,
  depositMet: false,
  missingRates: 0,
}

const remote = (status: UzumRemoteStatus, completed: number, refunded = 0) => ({
  status, amount: completed, completedAmount: completed, refundedAmount: refunded, reversedAmount: 0,
})

describe('Uzum config', () => {
  it('needs the switch, the terminal, the key and the address', () => {
    expect(uzumConfig(env).enabled).toBe(true)
    expect(uzumConfig(env).baseUrl).toBe('https://checkout.example')
    expect(uzumConfig({ ...env, UZUM_ENABLED: '0' }).enabled).toBe(false)
    expect(uzumConfig({ ...env, UZUM_API_KEY: '' }).enabled).toBe(false)
  })

  it('treats receipts as ready only with a 17-digit code, a package code and a VAT rate', () => {
    expect(receiptsReady(uzumConfig(env))).toBe(true)
    expect(receiptsReady(uzumConfig({ ...env, UZUM_RECEIPTS: '1' }))).toBe(false)
    expect(receiptsReady(uzumConfig({ ...env, UZUM_RECEIPTS: '1', UZUM_VAT_PERCENT: '0' }))).toBe(true)
    expect(receiptsReady(uzumConfig({ ...env, UZUM_RECEIPTS: '1', UZUM_VAT_PERCENT: '12', UZUM_SPIC: '123' }))).toBe(false)
  })

  it('uses a sale receipt for deposits unless told otherwise', () => {
    expect(uzumConfig(env).depositReceipt).toBe(UzumReceiptType.Purchase)
    expect(uzumConfig({ ...env, UZUM_DEPOSIT_RECEIPT: 'prepaid' }).depositReceipt).toBe(UzumReceiptType.Prepaid)
  })
})

describe('Uzum amounts', () => {
  it('converts sums to tiyin and back', () => {
    expect(toTiyin(3_600_000)).toBe(360_000_000)
    expect(fromTiyin(360_000_000)).toBe(3_600_000)
  })

  it('asks for the rest of the deposit, never more than the balance', () => {
    expect(depositDue(order)).toBe(3_600_000)
    expect(depositDue({ ...order, receivedUzs: 1_000_000 })).toBe(2_600_000)
    expect(depositDue({ ...order, depositMet: true })).toBe(0)
    expect(depositDue({ ...order, balanceUzs: 2_000_000 })).toBe(2_000_000)
  })

  it('offers the deposit and the full balance', () => {
    expect(offerOf(order)).toEqual({ deposit_due_uzs: 3_600_000, balance_uzs: 12_000_000 })
    expect(amountFor(UzumPayKind.Balance, order)).toBe(12_000_000)
    expect(amountFor(UzumPayKind.Deposit, order)).toBe(3_600_000)
  })

  it('numbers payments per order within 36 characters', () => {
    expect(paymentNumber(1024, 2)).toBe('ORD-1024-2')
    expect(paymentNumber(1024, 2).length).toBeLessThanOrEqual(36)
  })

  it('maps the site locale to the payment form locale', () => {
    expect(localeOf('uz')).toBe('uz-UZ')
    expect(localeOf('xx')).toBe('ru-RU')
  })
})

describe('Uzum availability', () => {
  const config = uzumConfig(env)
  const strict = uzumConfig({ ...env, UZUM_RECEIPTS: '1', UZUM_VAT_PERCENT: '0' })

  it('is available for an open order with a balance', () => {
    expect(unavailableReason(order, config, '', true)).toBeNull()
  })

  it('explains why it is not', () => {
    expect(unavailableReason(order, uzumConfig({}), '', true)).toBe('off')
    expect(unavailableReason({ ...order, status: 'cancelled' }, config, '', true)).toBe('closed')
    expect(unavailableReason({ ...order, balanceUzs: 0 }, config, '', true)).toBe('settled')
    expect(unavailableReason({ ...order, legacyPaid: true }, config, '', true)).toBe('settled')
    expect(unavailableReason({ ...order, missingRates: 1 }, config, '', true)).toBe('rates')
    expect(unavailableReason(order, strict, '', false)).toBe('receipts')
    expect(unavailableReason(order, strict, '', true)).toBe('tin')
    expect(unavailableReason(order, strict, '202591454', true)).toBeNull()
  })
})

describe('Uzum receipts', () => {
  const config = uzumConfig({ ...env, UZUM_RECEIPTS: '1', UZUM_VAT_PERCENT: '0' })

  it('puts the operator as the committent on the line', () => {
    const cart = cartOf(config, '202591454', 1024, 'ORD-1024-1', UzumPayKind.Balance, 100_000)

    expect(cart.total).toBe(100_000)
    expect(cart.receiptType).toBe(UzumReceiptType.Purchase)
    expect(cart.items[0].receiptParams).toEqual({ spic: '10703999001000000', packageCode: '1495086', vatPercent: 0, TIN: '202591454' })
  })

  it('uses PINFL for a 14-digit number and the deposit receipt type for deposits', () => {
    const prepaid = uzumConfig({ ...env, UZUM_RECEIPTS: '1', UZUM_VAT_PERCENT: '0', UZUM_DEPOSIT_RECEIPT: 'PREPAID' })
    const cart = cartOf(prepaid, '12345678901234', 1024, 'ORD-1024-1', UzumPayKind.Deposit, 100_000)

    expect(cart.items[0].receiptParams.PINFL).toBe('12345678901234')
    expect(cart.items[0].receiptParams.TIN).toBeUndefined()
    expect(cart.receiptType).toBe(UzumReceiptType.Prepaid)
  })
})

describe('Uzum callbacks and sync', () => {
  const fresh = { amountUzs: 3_600_000, paymentId: null, refundedUzs: 0, reversalId: null }

  it('reads a callback and ignores junk', () => {
    expect(callbackOf({ orderId: 'abc', orderNumber: 'ORD-1024-1', operationType: 'COMPLETE', operationState: 'SUCCESS' }))
      .toEqual({ orderId: 'abc', orderNumber: 'ORD-1024-1', operationType: 'COMPLETE', operationState: 'SUCCESS' })
    expect(callbackOf(null)).toBeNull()
    expect(callbackOf({ foo: 1 })).toBeNull()
  })

  it('records a completed payment once', () => {
    expect(planSync(fresh, remote(UzumRemoteStatus.Completed, 360_000_000))).toEqual({ state: UzumPaymentState.Paid, recordUzs: 3_600_000, refundUzs: 0, reverse: false })
    expect(planSync({ ...fresh, paymentId: 'p1' }, remote(UzumRemoteStatus.Completed, 360_000_000)).recordUzs).toBe(0)
  })

  it('records nothing for a registered or declined payment', () => {
    expect(planSync(fresh, remote(UzumRemoteStatus.Registered, 0))).toEqual({ state: UzumPaymentState.Registered, recordUzs: 0, refundUzs: 0, reverse: false })
    expect(planSync(fresh, remote(UzumRemoteStatus.Declined, 0)).state).toBe(UzumPaymentState.Declined)
  })

  it('records only the new part of a refund', () => {
    const paid = { ...fresh, paymentId: 'p1' }

    expect(planSync(paid, remote(UzumRemoteStatus.Refunded, 360_000_000, 100_000_000)).refundUzs).toBe(1_000_000)
    expect(planSync({ ...paid, refundedUzs: 1_000_000 }, remote(UzumRemoteStatus.Refunded, 360_000_000, 100_000_000)).refundUzs).toBe(0)
  })

  it('reverses a recorded payment that Uzum cancelled', () => {
    expect(planSync({ ...fresh, paymentId: 'p1' }, remote(UzumRemoteStatus.Reversed, 0)).reverse).toBe(true)
    expect(planSync({ ...fresh, paymentId: 'p1', reversalId: 'r1' }, remote(UzumRemoteStatus.Reversed, 0)).reverse).toBe(false)
    expect(planSync(fresh, remote(UzumRemoteStatus.Reversed, 0)).reverse).toBe(false)
  })
})
