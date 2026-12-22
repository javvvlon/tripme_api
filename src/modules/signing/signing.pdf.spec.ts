import { describe, expect, it } from 'vitest'
import { acceptanceSheetFacts, acceptanceText, buildAcceptanceSheet } from './signing.pdf'
import type { IAcceptanceSheet } from './signing.pdf'

/**
 * @author Javlon Khalimjonov
 */
const sheet: IAcceptanceSheet = {
  snapshot: {
    v: 1,
    order: { id: 'o-1', ref: 'ORD-2026-0341' },
    client: { name: 'Timur Rakhimov' },
    trip: { country: 'Турция', hotel: 'Constantinopolis Hotel 3*', check_in: '2026-12-13', return_date: '2026-12-19', nights: 6, adults: 2, children: 0 },
    services: [
      { kind: 'Турпакет', title: 'Стамбул, перелёт и отель', start: '2026-12-13', end: '2026-12-19', amount: 980, currency: 'USD' },
      { kind: 'Страховка', title: 'Медицинская страховка', start: '2026-12-13', end: '2026-12-13', amount: 0, currency: 'UZS' },
    ],
    travellers: [{ first_name: 'TIMUR', last_name: 'RAKHIMOV', birth_date: '1988-03-12', citizenship: 'UZ', passport_number: 'AD4817265', passport_expires_at: '2031-05-14' }],
    deposit_percent: 30,
    balance_due: '2026-12-06',
    cancellation_terms: 'Если вы отмените тур, удержим только фактические расходы по брони.',
  },
  version: 2,
  totalUzs: 11978000,
  depositUzs: 3594000,
  signedAt: new Date('2026-12-03T09:22:07Z'),
  phone: '+998901234547',
  email: '',
  channel: 'sms',
  otpSessionId: '7c1d2f60-3b8a-4f0e-9c55-2a1e7d9b4f10',
  eventId: '0b6a8e12-5d4c-4a3f-8e21-9f7c6b5a4d30',
  snapshotHash: 'a'.repeat(64),
  offer: { version: 3, sha256: 'b'.repeat(64) },
  privacy: { version: 1, sha256: 'c'.repeat(64) },
}

describe('acceptance sheet', () => {
  it('lays out the order, the money and the signature stamp', () => {
    const rows = acceptanceSheetFacts(sheet)

    expect(rows.trip.map(row => row.value)).toEqual(['Турция', 'Constantinopolis Hotel 3*', '13.12.2026 — 19.12.2026', 'взрослых: 2'])
    expect(rows.services[1]).toEqual({ label: 'Страховка', value: 'Медицинская страховка', detail: '13.12.2026' })
    expect(rows.travellers[0]).toEqual({ label: 'RAKHIMOV TIMUR', value: 'Паспорт AD4817265, действует до 14.05.2031', detail: 'Дата рождения 12.03.1988' })
    expect(rows.money).toEqual([
      { label: 'Итого', value: '11 978 000 сум' },
      { label: 'Аванс 30%', value: '3 594 000 сум' },
      { label: 'Остаток оплатить до', value: '06.12.2026' },
    ])
    expect(rows.stamp.find(row => row.label === 'Дата и время')!.value).toBe('03.12.2026 14:22:07 (Ташкент, UTC+5)')
    expect(rows.stamp.find(row => row.label === 'Код получен')!.value).toBe('SMS')
  })

  it('names the address when the code came by email', () => {
    const stamp = acceptanceSheetFacts({ ...sheet, phone: '+77011234567', email: 'timur@example.com', channel: 'email' }).stamp

    expect(stamp.slice(0, 2)).toEqual([
      { label: 'Телефон подписанта', value: '+77011234567' },
      { label: 'Email подписанта', value: 'timur@example.com' },
    ])
    expect(stamp.find(row => row.label === 'Код получен')!.value).toBe('Email')
    expect(acceptanceSheetFacts(sheet).stamp.some(row => row.label === 'Email подписанта')).toBe(false)
  })

  it('states what was accepted with the offer version', () => {
    expect(acceptanceText(sheet)).toContain('редакция 3')
    expect(acceptanceText(sheet)).toContain('18 лет')
  })

  it('renders a PDF', async () => {
    const pdf = await buildAcceptanceSheet(sheet)

    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-')
    expect(pdf.length).toBeGreaterThan(5000)
  })
})
