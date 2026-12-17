import { beforeAll, describe, expect, it } from 'vitest'
import { SupplierPrivacyService } from '~/modules/suppliers/privacy/supplier-privacy.service'
import { registeredSuppliers } from '~/modules/suppliers/privacy/registry.fixture'
import { LeadsService } from './leads.service'
import type { ILeadTripInput } from './leads.service'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
process.env.SUPPLIER_ALIAS_KEY = 'lead-trip-spec'

let privacy: SupplierPrivacyService
let restore: (trip: ILeadTripInput) => ILeadTripInput

beforeAll(async () => {
  privacy = new SupplierPrivacyService(registeredSuppliers(), { find: async () => [] } as never)
  await privacy.onModuleInit()

  const service = new LeadsService({} as never, {} as never, {} as never, privacy)

  restore = trip => (service as unknown as { restoreTrip: (input: ILeadTripInput) => ILeadTripInput }).restoreTrip(trip)
})

describe('a lead sent from a cleaned tour page', () => {
  it('gets the operator back from the coded offer id', () => {
    const real = 'kompastour:2093:20261224:7:4:1683:1177'
    const coded = privacy.privacy().publicOfferId(real)
    const trip = restore({ offer_id: coded, supplier_id: privacy.privacy().publicId('kompastour'), supplier_name: '', hotel_name: 'Citymax Sharjah' } as ILeadTripInput)

    expect(trip).toMatchObject({ offer_id: real, supplier_id: 'kompastour', supplier_name: 'Kompas Tour', hotel_name: 'Citymax Sharjah' })
  })

  it('reads the operator from the offer id when the trip has no supplier', () => {
    const coded = privacy.privacy().publicOfferId('prestige:1:20261224:7:4:1:1')

    expect(restore({ offer_id: coded } as ILeadTripInput)).toMatchObject({ supplier_id: 'prestige', supplier_name: 'Prestige' })
  })

  it('leaves staff trips with real ids and names as they are', () => {
    const trip = { offer_id: 'malva:1:20261224:7:4:1:1', supplier_id: 'malva', supplier_name: 'Malva Tour', booking_url: 'https://x' } as ILeadTripInput

    expect(restore(trip)).toMatchObject(trip)
  })

  it('ignores unknown codes and trips without a tour', () => {
    expect(restore({ hotel_name: 'Rixos' } as ILeadTripInput)).toEqual({ hotel_name: 'Rixos' })
    expect(restore({ supplier_id: 'pzzzzzzz' } as ILeadTripInput)).toEqual({ supplier_id: 'pzzzzzzz' })
  })
})
