import { describe, expect, it } from 'vitest'
import { SamoSupplier } from './samo.supplier'
import { Offer } from '~/modules/search/models/Offer'
import { Availability } from '~/modules/search/contracts/search'
import type { ISupplierTransport, SupplierAccess } from '~/modules/suppliers/base/contracts'
import type { RoutesService } from '~/modules/suppliers/dictionary/routes.service'
import type { SupplierDictionary } from '~/modules/suppliers/dictionary/supplier-dictionary'
import type { SearchCriteria, SupplierRef } from '~/modules/search/contracts/search'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
class TestSupplier extends SamoSupplier {
  readonly ref: SupplierRef = { id: 'test', name: 'Test' }
  readonly access: SupplierAccess = 'undocumented'
  protected readonly baseUrl = 'https://op.test/search_tour'
  protected readonly constants: Record<string, string> = { STATEFROM: '14', CURRENCY: '2' }

  protected override get dictionary(): SupplierDictionary {
    return { rate: () => 1.08 } as unknown as SupplierDictionary
  }

  convert(offer: Offer, criteria: SearchCriteria): Offer {
    return (this as unknown as { withConvertedPrice: (o: Offer, c: SearchCriteria) => Offer }).withConvertedPrice(offer, criteria)
  }
}

const supplier = new TestSupplier({ fetch: async () => '' } as ISupplierTransport, {} as RoutesService)

const offer = new Offer({
  id: 'test:2093:20261224:7:4:1683:1177',
  supplier: { id: 'test', name: 'Test' },
  hotelName: 'Citymax Sharjah 3*',
  hotelStars: 3,
  hotelSupplierCode: '2093',
  hotelSlug: null,
  hotelUrl: null,
  bookingUrl: null,
  district: null,
  checkIn: '2026-12-24',
  nights: 7,
  mealCode: '4',
  mealName: 'BB',
  roomName: 'Standard',
  adults: 2,
  children: 0,
  price: { source: { amount: 930, currency: 'EUR' } },
  availability: Availability.OnRequest,
  availabilityNote: null,
  flightNote: null,
  refundable: true,
  programme: null,
  fare: null,
  supplierKey: { claim: '42' } as never,
})

describe('an offer rebuilt from what the API showed', () => {
  it('can be shown again, as cached pages from older code do', () => {
    const again = new Offer(offer.toObject() as never)

    expect(() => again.toObject()).not.toThrow()
    expect(again.payload()).not.toHaveProperty('hotel')
    expect(again.toObject().hotelKey).toBe(offer.toObject().hotelKey)
  })
})

describe('an offer priced in another currency', () => {
  const converted = supplier.convert(offer, { currency: 'USD' } as SearchCriteria)

  it('can still be shown after the price is converted', () => {
    expect(converted.get('price').converted).toEqual({ amount: 1004.4, currency: 'USD' })
    expect(() => converted.toObject()).not.toThrow()
    expect(converted.toObject().hotelKey).toBe(offer.toObject().hotelKey)
  })

  it('keeps the operator booking key for the offer details', () => {
    expect(converted.get('supplierKey')).toEqual({ claim: '42' })
  })
})
