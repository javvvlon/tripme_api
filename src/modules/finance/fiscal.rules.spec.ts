import { describe, expect, it } from 'vitest'
import { FiscalKind, expectedKinds, fiscalHosts, fiscalMissing, fiscalSince, issuedAtOf, kindAllowed, parseFiscalLink } from './fiscal.rules'
import type { IFiscalPaymentRow } from './fiscal.rules'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
interface IRow extends IFiscalPaymentRow {
  amount: number
}

const row = (id: string, direction: string, paidAt: string, extra: Partial<IRow> = {}): IRow => ({
  id,
  direction,
  reversesPaymentId: null,
  paidAt,
  createdAt: new Date(`${paidAt}T10:00:00Z`),
  amount: 1000,
  ...extra,
})

const TOTAL = 3000

const net = (rows: IRow[]): number => rows.reduce((sum, item) => sum + (item.direction === 'customer_refund' ? -item.amount : item.amount), 0)

const settledAt = (prefix: IRow[]): boolean => net(prefix) >= TOTAL

const kindsOf = (rows: IRow[]): Map<string, FiscalKind> => expectedKinds(rows, settledAt, settledAt(rows.filter(item => !item.reversesPaymentId && !rows.some(other => other.reversesPaymentId === item.id))))

describe('fiscal receipt links', () => {
  it('reads the terminal, number, sign and time from a soliq QR link', () => {
    const link = parseFiscalLink('https://ofd.soliq.uz/check?t=EP000000000123&r=4521&c=20261210143205&s=318264095127')

    expect(link).toEqual({
      url: 'https://ofd.soliq.uz/check?t=EP000000000123&r=4521&c=20261210143205&s=318264095127',
      terminalId: 'EP000000000123',
      receiptNumber: '4521',
      fiscalSign: '318264095127',
      issuedAt: new Date('2026-12-10T09:32:05Z'),
    })
  })

  it('keeps a soliq link without query parts and moves http to https', () => {
    expect(parseFiscalLink('  http://ofd.soliq.uz/epi/12345  ')).toEqual({
      url: 'https://ofd.soliq.uz/epi/12345',
      terminalId: '',
      receiptNumber: '',
      fiscalSign: '',
      issuedAt: null,
    })
  })

  it('refuses links outside the tax site unless a host is added', () => {
    expect(parseFiscalLink('https://soliq.uz.example.com/check?t=1')).toBeNull()
    expect(parseFiscalLink('https://evil-soliq.uz/check')).toBeNull()
    expect(parseFiscalLink('javascript:alert(1)')).toBeNull()
    expect(parseFiscalLink('https://user:pass@ofd.soliq.uz/check')).toBeNull()
    expect(parseFiscalLink('ofd.soliq.uz/check')).toBeNull()
    expect(parseFiscalLink(42)).toBeNull()
    expect(parseFiscalLink('https://check.multikassa.uz/r/1', fiscalHosts({ FISCAL_RECEIPT_HOSTS: ' Multikassa.uz , ' }))?.url).toBe('https://check.multikassa.uz/r/1')
  })

  it('ignores an impossible receipt time', () => {
    expect(issuedAtOf('20261332250000')).toBeNull()
    expect(issuedAtOf('2026121014')).toBeNull()
    expect(issuedAtOf('20260101000000')).toEqual(new Date('2025-12-31T19:00:00Z'))
  })
})

describe('fiscal receipt kinds', () => {
  it('matches the kind to the money direction', () => {
    expect(kindAllowed('customer_in', FiscalKind.Advance)).toBe(true)
    expect(kindAllowed('customer_in', FiscalKind.Sale)).toBe(true)
    expect(kindAllowed('customer_in', FiscalKind.Refund)).toBe(false)
    expect(kindAllowed('customer_refund', FiscalKind.Refund)).toBe(true)
    expect(kindAllowed('customer_refund', FiscalKind.Sale)).toBe(false)
    expect(kindAllowed('supplier_out', FiscalKind.Advance)).toBe(false)
  })

  it('treats every instalment as an advance until one of them pays the order in full', () => {
    const open = [
      row('second', 'customer_in', '2026-12-05'),
      row('first', 'customer_in', '2026-12-01'),
      row('supplier', 'supplier_out', '2026-12-06'),
    ]
    const paid = [...open, row('third', 'customer_in', '2026-12-07')]

    expect(kindsOf(open)).toEqual(new Map([['first', FiscalKind.Advance], ['second', FiscalKind.Advance]]))
    expect(kindsOf(paid)).toEqual(new Map([['first', FiscalKind.Advance], ['second', FiscalKind.Advance], ['third', FiscalKind.Sale]]))
  })

  it('keeps the closing receipt on the payment that reached 100% when more money comes later', () => {
    const rows = [
      row('deposit', 'customer_in', '2026-12-01'),
      row('rest', 'customer_in', '2026-12-03', { amount: 2000 }),
      row('extra', 'customer_in', '2026-12-09', { amount: 500 }),
    ]

    expect(kindsOf(rows)).toEqual(new Map([['deposit', FiscalKind.Advance], ['rest', FiscalKind.Sale], ['extra', FiscalKind.Advance]]))
  })

  it('moves the closing receipt to the payment that settles the order again after a refund', () => {
    const rows = [
      row('full', 'customer_in', '2026-12-01', { amount: 3000 }),
      row('back', 'customer_refund', '2026-12-02'),
      row('again', 'customer_in', '2026-12-04'),
    ]

    expect(kindsOf(rows)).toEqual(new Map([['full', FiscalKind.Advance], ['back', FiscalKind.Refund], ['again', FiscalKind.Sale]]))
    expect(kindsOf(rows.slice(0, 2))).toEqual(new Map([['full', FiscalKind.Advance], ['back', FiscalKind.Refund]]))
  })

  it('skips reversed entries and their reversals, and asks a refund receipt for a refund', () => {
    const rows = [
      row('first', 'customer_in', '2026-12-01', { amount: 4000 }),
      row('typo', 'customer_in', '2026-12-02'),
      row('undo', 'customer_in', '2026-12-02', { reversesPaymentId: 'typo', amount: -1000 }),
      row('back', 'customer_refund', '2026-12-03'),
    ]

    expect(kindsOf(rows)).toEqual(new Map([['first', FiscalKind.Sale], ['back', FiscalKind.Refund]]))
  })

  it('counts a missing receipt only for new payments on orders that are not legacy-paid', () => {
    const fresh = row('a', 'customer_in', '2026-12-11')
    const old = row('b', 'customer_in', '2026-11-20')

    expect(fiscalMissing(fresh, false, false, '2026-12-10')).toBe(true)
    expect(fiscalMissing(fresh, true, false, '2026-12-10')).toBe(false)
    expect(fiscalMissing(fresh, false, true, '2026-12-10')).toBe(false)
    expect(fiscalMissing(old, false, false, '2026-12-10')).toBe(false)
  })

  it('reads the start date from the environment', () => {
    expect(fiscalSince({ FISCAL_RECEIPTS_SINCE: '2027-01-01' })).toBe('2027-01-01')
    expect(fiscalSince({ FISCAL_RECEIPTS_SINCE: 'soon' })).toBe('2026-12-10')
    expect(fiscalSince({})).toBe('2026-12-10')
  })
})
