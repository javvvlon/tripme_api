import { CUSTOMER_DIRECTIONS, PaymentDirection, SYSTEM_METHODS } from '~/modules/finance/finance.rules'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export type CustomerOperationKind = 'payment' | 'refund' | 'reversal'

export interface ICustomerReceipt {
  kind: string
  url: string
}

export interface ICustomerPaymentRow {
  id: string
  direction: string
  amountUzs: string
  method: string
  note: string
  paidAt: string
  createdAt: Date
  reversesPaymentId: string | null
}

export interface ICustomerOperation {
  uuid: string
  kind: CustomerOperationKind
  method: string
  amount_uzs: number
  signed_uzs: number
  paid_at: string
  at: string
  reference: string | null
  cancelled: boolean
  receipt: ICustomerReceipt | null
}

const REFERENCE = /ORD-\d+(?:-\d+)?/

const kindOf = (row: ICustomerPaymentRow): CustomerOperationKind => {
  if (row.reversesPaymentId) return 'reversal'

  return row.direction === PaymentDirection.CustomerRefund ? 'refund' : 'payment'
}

export function customerOperations(rows: ICustomerPaymentRow[], receipts: Map<string, ICustomerReceipt> = new Map()): ICustomerOperation[] {
  const cancelled = new Set(rows.map(row => row.reversesPaymentId).filter(Boolean))

  return rows
    .filter(row => CUSTOMER_DIRECTIONS.includes(row.direction as PaymentDirection))
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .map((row) => {
      const amount = Number(row.amountUzs)
      const signed = row.direction === PaymentDirection.CustomerIn ? amount : -amount

      return {
        uuid: row.id,
        kind: kindOf(row),
        method: row.method,
        amount_uzs: Math.abs(amount),
        signed_uzs: signed,
        paid_at: row.paidAt,
        at: row.createdAt.toISOString(),
        reference: SYSTEM_METHODS.includes(row.method) ? row.note.match(REFERENCE)?.[0] ?? null : null,
        cancelled: cancelled.has(row.id),
        receipt: receipts.get(row.id) ?? null,
      }
    })
}
