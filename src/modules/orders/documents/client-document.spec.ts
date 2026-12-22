import PDFDocument from 'pdfkit'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DocumentsService } from './documents.service'
import { documentMoneyOf } from './document-lines'
import { operatorTermsOf } from '~/shared/helpers/brand'
import { aliasKey, hostTerms, SupplierPrivacy } from '~/modules/suppliers/privacy/supplier-privacy'
import { registeredSuppliers } from '~/modules/suppliers/privacy/registry.fixture'
import type { IOrderItemPayload } from '../items/order-items.service'
import type { DocumentFlavour } from './pdf.builder'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const TIN = '305123456'

const operators = registeredSuppliers().map(supplier => ({
  slug: supplier.ref.id,
  name: supplier.ref.name,
  host: new URL((supplier as unknown as { baseUrl: string }).baseUrl).hostname,
}))

const privacy = new SupplierPrivacy(
  operators.map(operator => operator.slug),
  [...operatorTermsOf(operators), TIN, ...hostTerms(operators.map(operator => `https://${operator.host}/search_tour`))],
  aliasKey({ SUPPLIER_ALIAS_KEY: 'spec-key' } as NodeJS.ProcessEnv),
)

const line = (title: string): IOrderItemPayload => ({
  uuid: 'i', position: 0, kind: 'package', status: 'requested', title, supplier_name: '', supplier_ref: '', offer_id: '',
  service_start: '2026-12-24', service_end: '2026-12-31', price_amount: 2400, price_currency: 'USD', price_uzs: 28342056,
  cost_amount: null, cost_currency: '', fx_rate: 11809.19, fx_date: '2026-12-17', agreed_rate: 11809.19,
  required_for_confirmation: true, details: {},
})

let printed: string[] = []

beforeEach(() => {
  printed = []

  const draw = PDFDocument.prototype.text

  vi.spyOn(PDFDocument.prototype, 'text').mockImplementation(function (this: PDFKit.PDFDocument, ...args: unknown[]) {
    printed.push(String(args[0]))

    return (draw as (...input: unknown[]) => PDFKit.PDFDocument).apply(this, args)
  } as never)
})

afterEach(() => {
  vi.restoreAllMocks()
})

async function print(flavour: DocumentFlavour, order: Record<string, unknown>, title: string): Promise<{ text: string, name: string }> {
  const row = {
    id: 'order', orderNo: 1024, leadId: 'lead', country: 'ОАЭ', checkIn: '2026-12-24', returnDate: '2026-12-31', nights: 7,
    adults: 2, children: 0, priceAmount: '2400', priceCurrency: 'USD', travellerName: 'Азиз Рахимов', note: '', supplierOrderId: '',
    trip: {}, ...order,
  }

  const service = new DocumentsService(
    { uploadPrivate: async () => ({ path: 'documents/x.pdf' }) } as never,
    { create: (input: unknown) => input, save: async (input: object) => ({ id: 'doc', createdAt: new Date(), ...input }) } as never,
    { findOne: async () => row } as never,
    { findOne: async () => null } as never,
    { privacy: () => privacy } as never,
  )

  const money = documentMoneyOf([line(title)], {
    receivedUzs: 1000, balanceUzs: 28341056, totalUzs: 28342056, ratesDate: '2026-12-17', settled: false,
    ratesBasis: 'operator', rates: { USD: 11809.19 }, currency: 'USD',
  })
  const saved = await service.generate('order', flavour, null, money)

  return { text: printed.join('\n'), name: saved.name }
}

describe('what a client reads in КП.pdf and Счёт.pdf', () => {
  it('covers every connected operator', () => {
    expect(operators.length).toBeGreaterThanOrEqual(11)
  })

  for (const operator of operators) {
    for (const flavour of ['offer', 'invoice'] as const) {
      it(`${flavour}: no name, TIN or site of ${operator.slug}`, async () => {
        const { text, name } = await print(flavour, {
          supplierName: operator.name,
          hotelName: `Citymax Sharjah 3* (${operator.name})`,
          supplierOrderId: `${operator.name} 778812`,
          note: `Бронь у ${operator.name}, ИНН ${TIN}\nhttps://${operator.host}/cl_refer`,
          trip: { room_name: `Standard / ${operator.name}`, meal_name: 'BB' },
        }, `Citymax Sharjah 3* — ${operator.name}`)

        const lower = text.toLowerCase()

        expect(privacy.leaksIn(text)).toEqual([])
        expect(lower).not.toContain(operator.name.toLowerCase())
        expect(lower).not.toContain(operator.host.toLowerCase())
        expect(text).not.toContain(TIN)
        expect(lower).not.toContain('туроператор')
        expect(text).toContain('Citymax Sharjah 3*')
        expect(text).toContain('778812')
        expect(name).toBe(flavour === 'offer' ? 'КП-1024.pdf' : 'Счёт-1024.pdf')
      })
    }
  }

  it('keeps a hotel whose name looks like the operator', async () => {
    const { text } = await print('offer', { supplierName: 'Prestige', hotelName: 'Prestige Suites 4*' }, 'Prestige Suites 4*')

    expect(text.match(/Prestige Suites 4\*/g)).toHaveLength(2)
  })

  it('strips an operator typed by hand that is not in the list', async () => {
    const { text } = await print('invoice', { supplierName: 'Orient Voyage', hotelName: 'Rixos', note: 'Orient Voyage подтвердил' }, 'Rixos, Orient Voyage')

    expect(text).not.toContain('Orient Voyage')
    expect(text).toContain('подтвердил')
  })

  it('leaves the note and its lines alone when there is nothing to hide', async () => {
    const { text } = await print('offer', { supplierName: 'Prestige', hotelName: 'Rixos', note: 'Трансфер включён\nВылет ночью' }, 'Rixos')

    expect(text).toContain('Трансфер включён\nВылет ночью')
  })
})
