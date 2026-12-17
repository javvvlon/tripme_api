import { describe, expect, it } from 'vitest'
import { UzumPayKind, UzumPaymentState, nextSequence, operationId, refundOperation, registerOperation, reusablePayment } from './uzum.rules'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const NOW = new Date('2026-12-17T10:00:00Z')
const SESSION = 1200

const row = (over: Partial<{ kind: string, amountUzs: string, state: string, redirectUrl: string, uzumOrderId: string | null, createdAt: Date, number: string }> = {}) => ({
  number: 'ORD-1024-1',
  kind: UzumPayKind.Deposit,
  amountUzs: '3697200',
  state: UzumPaymentState.Registered,
  redirectUrl: 'https://checkout.example.test/pay/1',
  uzumOrderId: 'uz-1',
  createdAt: new Date(NOW.getTime() - 60_000),
  ...over,
})

describe('reusing an open Uzum payment page', () => {
  it('returns the open page for the same order, choice and amount', () => {
    const open = row()

    expect(reusablePayment([open], UzumPayKind.Deposit, 3697200, NOW, SESSION)).toBe(open)
  })

  it('opens a new page when the choice or the amount changed', () => {
    expect(reusablePayment([row()], UzumPayKind.Balance, 3697200, NOW, SESSION)).toBeNull()
    expect(reusablePayment([row()], UzumPayKind.Deposit, 3697300, NOW, SESSION)).toBeNull()
  })

  it('does not reuse a page that is about to expire, failed or was never registered', () => {
    const old = row({ createdAt: new Date(NOW.getTime() - (SESSION - 30) * 1000) })

    expect(reusablePayment([old], UzumPayKind.Deposit, 3697200, NOW, SESSION)).toBeNull()
    expect(reusablePayment([row({ state: UzumPaymentState.Failed })], UzumPayKind.Deposit, 3697200, NOW, SESSION)).toBeNull()
    expect(reusablePayment([row({ state: UzumPaymentState.New, redirectUrl: '', uzumOrderId: null })], UzumPayKind.Deposit, 3697200, NOW, SESSION)).toBeNull()
    expect(reusablePayment([row({ state: UzumPaymentState.Paid })], UzumPayKind.Deposit, 3697200, NOW, SESSION)).toBeNull()
  })

  it('picks the newest open page', () => {
    const older = row({ number: 'ORD-1024-1', createdAt: new Date(NOW.getTime() - 120_000) })
    const newer = row({ number: 'ORD-1024-2', createdAt: new Date(NOW.getTime() - 10_000) })

    expect(reusablePayment([older, newer], UzumPayKind.Deposit, 3697200, NOW, SESSION)).toBe(newer)
  })
})

describe('payment numbers', () => {
  it('continue after the highest number, even when rows were removed', () => {
    expect(nextSequence([], 1024)).toBe(1)
    expect(nextSequence(['ORD-1024-1', 'ORD-1024-3'], 1024)).toBe(4)
    expect(nextSequence(['ORD-10240-7', 'ORD-1024-2'], 1024)).toBe(3)
  })
})

describe('Uzum operation ids', () => {
  it('are valid UUIDs that repeat for the same request', () => {
    const id = registerOperation('ORD-1024-1')

    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(registerOperation('ORD-1024-1')).toBe(id)
    expect(registerOperation('ORD-1024-2')).not.toBe(id)
  })

  it('tell a repeated refund click from the next refund', () => {
    const first = refundOperation('ORD-1024-1', 0, 500000)

    expect(refundOperation('ORD-1024-1', 0, 500000)).toBe(first)
    expect(refundOperation('ORD-1024-1', 500000, 500000)).not.toBe(first)
    expect(operationId('x')).not.toBe(operationId('y'))
  })
})
