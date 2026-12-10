import { describe, expect, it } from 'vitest'
import { customerOperations } from './payment-history'
import type { ICustomerPaymentRow } from './payment-history'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const row = (patch: Partial<ICustomerPaymentRow>): ICustomerPaymentRow => ({
  id: 'p1',
  direction: 'customer_in',
  amountUzs: '5472000',
  method: 'uzum',
  note: 'Uzum ORD-1019-1',
  paidAt: '2026-11-27',
  createdAt: new Date('2026-11-27T06:41:00Z'),
  reversesPaymentId: null,
  ...patch,
})

describe('client payment history', () => {
  it('lists payments and refunds newest first with signed amounts', () => {
    const list = customerOperations([
      row({}),
      row({ id: 'p2', direction: 'customer_refund', amountUzs: '1000000', note: 'Uzum ORD-1019-1: возврат', createdAt: new Date('2026-11-27T07:00:00Z') }),
    ])

    expect(list.map(item => [item.uuid, item.kind, item.signed_uzs, item.reference])).toEqual([
      ['p2', 'refund', -1000000, 'ORD-1019-1'],
      ['p1', 'payment', 5472000, 'ORD-1019-1'],
    ])
  })

  it('hides supplier money and staff notes on manual payments', () => {
    const list = customerOperations([
      row({ id: 's1', direction: 'supplier_out', method: 'transfer' }),
      row({ id: 'c1', method: 'cash', note: 'принял Алишер, сдача 2000' }),
    ])

    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ uuid: 'c1', kind: 'payment', reference: null })
  })

  it('marks a cancelled payment and shows the cancellation as a minus', () => {
    const list = customerOperations([
      row({ id: 'c1', method: 'cash', note: '' }),
      row({ id: 'r1', method: 'cash', amountUzs: '-5472000', note: '', reversesPaymentId: 'c1', createdAt: new Date('2026-11-27T08:00:00Z') }),
    ])

    expect(list[0]).toMatchObject({ uuid: 'r1', kind: 'reversal', signed_uzs: -5472000, amount_uzs: 5472000 })
    expect(list[1]).toMatchObject({ uuid: 'c1', cancelled: true })
  })

  it('gives the client the fiscal receipt link of each payment that has one', () => {
    const url = 'https://ofd.soliq.uz/check?t=EP000000000123&r=4521&c=20261210143205&s=318264095127'
    const list = customerOperations([
      row({ id: 'c1', method: 'cash', note: '' }),
      row({ id: 'c2', method: 'cash', note: '', createdAt: new Date('2026-11-28T08:00:00Z') }),
    ], new Map([['c1', { kind: 'advance', url }]]))

    expect(list.map(item => [item.uuid, item.receipt])).toEqual([
      ['c2', null],
      ['c1', { kind: 'advance', url }],
    ])
  })
})
