import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { FstravelSupplier } from './fstravel.supplier'
import type { ISupplierTransport } from '~/modules/suppliers/base/contracts'
import type { RoutesService } from '~/modules/suppliers/dictionary/routes.service'
import type { SearchCriteria } from '~/modules/search/contracts/search'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const RESULTS = readFileSync(join(__dirname, '../fixtures/kompastour-tashkent-turkey-p1.txt'), 'utf8')

const HOTEL_FORM = '<script>samo.ROOT_URL = "\\/search_hotel?";</script><select name="STATEINC"><option value="17">Турция</option></select>'

const criteria: SearchCriteria = {
  mode: 'hotels',
  from: '',
  to: 'turkey',
  dateFrom: '2026-12-15',
  dateTo: '2026-12-17',
  nightsFrom: 7,
  nightsTo: 7,
  adults: 2,
  childrenAges: [],
  currency: 'USD',
  filters: { stars: [], meals: [], resorts: [], hotels: [], suppliers: [] },
}

describe('iTour (formerly FUN&SUN Asia)', () => {
  it('reads prices from the old domain and links staff to the new one', async () => {
    const asked: string[] = []
    const transport: ISupplierTransport = {
      fetch: async (url) => {
        asked.push(url)

        if (url.includes('samo_action=PRICESGROUP')) return RESULTS

        return url === 'https://b2b.fstravel.asia/search_hotel' ? HOTEL_FORM : ''
      },
    }

    const supplier = new FstravelSupplier(transport, {} as RoutesService)
    const page = await supplier.fetchPage(criteria, 1)

    expect(supplier.ref).toEqual({ id: 'fstravel', name: 'iTour' })
    expect(asked.length).toBeGreaterThan(0)
    expect(asked.every(url => url.startsWith('https://b2b.fstravel.asia/'))).toBe(true)
    expect(page.offers.length).toBeGreaterThan(0)
    expect(page.offers.every(offer => offer.get('bookingUrl')?.startsWith('https://b2b.itour.travel/search_hotel?'))).toBe(true)
  })
})
