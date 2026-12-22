import { FindOperator } from 'typeorm'
import { PurchaseStatus } from './esim.rules'
import type { EsimPurchaseEntity } from './purchase.entity'

type Row = EsimPurchaseEntity

type Where = Partial<Record<keyof Row, unknown>>

const matches = (row: Row, where: Where): boolean => Object.entries(where).every(([key, wanted]) => {
  const value = row[key as keyof Row]

  return wanted instanceof FindOperator ? (wanted.value as unknown as unknown[]).includes(value) : value === wanted
})

export const purchaseRow = (patch: Partial<Row> = {}): Row => ({
  id: 'p-1',
  number: '42',
  token: 'tok_abcdefghijklmnopqrstu',
  status: PurchaseStatus.AwaitingPayment,
  country: 'TR',
  planId: 'sbx-tr-3072-15',
  plan: { id: 'sbx-tr-3072-15', country: 'TR', title: '3 GB · 15 days', dataMb: 3072, days: 15, wholesaleUsd: 9, networks: ['Turkcell'] },
  provider: 'sandbox',
  wholesaleUsd: '9',
  fxRate: '12000',
  marginPercent: '0',
  commissionPercent: '0',
  priceUzs: '108000',
  email: 'aziz@example.uz',
  userId: null,
  phone: '+998935551122',
  locale: 'ru',
  paymentMethod: 'card',
  idempotencyKey: null,
  requestHash: '',
  offerAcceptedAt: null,
  finalAcceptedAt: null,
  paidAt: null,
  esim: null,
  issueError: '',
  issueAttempts: 0,
  issueStartedAt: null,
  refundedAt: null,
  events: [],
  createdAt: new Date(),
  updatedAt: new Date(),
  ...patch,
})

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export function purchaseStore(rows: Row[]) {
  const update = () => {
    let patch: Record<string, unknown> = {}
    let filter: Where = {}
    let event: unknown[] = []

    const chain = {
      set: (value: Record<string, unknown>) => { patch = value; return chain },
      where: (value: Where) => { filter = value; return chain },
      setParameter: (_: string, value: string) => { event = JSON.parse(value) as unknown[]; return chain },
      execute: async () => {
        const hit = rows.filter(row => matches(row, filter))

        for (const row of hit) Object.assign(row, patch, { events: [...row.events, ...event] })

        return { affected: hit.length }
      },
    }

    return chain
  }

  return {
    find: async () => rows,
    findOne: async ({ where }: { where: Where }) => rows.find(row => matches(row, where)) ?? null,
    findOneOrFail: async ({ where }: { where: Where }) => {
      const row = rows.find(entry => matches(entry, where))

      if (!row) throw new Error('row not found')

      return { ...row }
    },
    existsBy: async (where: Where) => rows.some(row => matches(row, where)),
    increment: async (where: Where, key: 'issueAttempts', by: number) => { for (const row of rows.filter(entry => matches(entry, where))) row[key] += by },
    update: async (where: Where, patch: Partial<Row>) => { for (const row of rows.filter(entry => matches(entry, where))) Object.assign(row, patch) },
    create: (input: Partial<Row>) => input,
    save: async (input: Partial<Row>) => {
      if (input.idempotencyKey && rows.some(row => row.idempotencyKey === input.idempotencyKey)) throw Object.assign(new Error('duplicate key'), { code: '23505' })

      const row = purchaseRow({ id: `p-${rows.length + 1}`, number: String(100 + rows.length), ...input })

      rows.push(row)

      return row
    },
    createQueryBuilder: () => ({ update }),
  }
}
