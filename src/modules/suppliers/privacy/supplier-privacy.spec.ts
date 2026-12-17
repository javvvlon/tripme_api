import { describe, expect, it } from 'vitest'
import { aliasKey, hostTerms, SupplierPrivacy } from './supplier-privacy'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const KEY = aliasKey({ SUPPLIER_ALIAS_KEY: 'spec-key' } as NodeJS.ProcessEnv)
const IDS = ['kompastour', 'easybooking', 'fstravel', 'prestige', 'crystalbay']
const TERMS = ['Kompas Tour', 'EasyBooking', 'Easy Booking', 'iTour', 'Prestige', 'Crystal Bay', '305123456', ...hostTerms(['https://online.uz.kompastour.com/search_tour', 'https://b2b.itour.travel/search_tour'])]

const privacy = new SupplierPrivacy(IDS, TERMS, KEY)

describe('supplier aliases', () => {
  it('gives every operator a stable opaque code that maps back', () => {
    const again = new SupplierPrivacy(IDS, TERMS, KEY)

    for (const id of IDS) {
      const alias = privacy.publicId(id)

      expect(alias).toMatch(/^p[a-z2-7]{7}$/)
      expect(alias).not.toContain(id.slice(0, 4))
      expect(again.publicId(id)).toBe(alias)
      expect(privacy.realId(alias)).toBe(id)
    }

    expect(new Set(IDS.map(id => privacy.publicId(id))).size).toBe(IDS.length)
  })

  it('changes every code when the key changes', () => {
    const other = new SupplierPrivacy(IDS, TERMS, aliasKey({ SUPPLIER_ALIAS_KEY: 'another' } as NodeJS.ProcessEnv))

    expect(IDS.some(id => other.publicId(id) === privacy.publicId(id))).toBe(false)
  })

  it('keeps old links with operator ids working and ignores unknown codes', () => {
    const real = 'kompastour:2093:20261224:7:4:1683:1177'
    const shown = privacy.publicOfferId(real)

    expect(shown.startsWith(privacy.publicId('kompastour') + ':')).toBe(true)
    expect(privacy.realOfferId(shown)).toBe(real)
    expect(privacy.realOfferId(real)).toBe(real)
    expect(privacy.realId('kompastour')).toBe('kompastour')
    expect(privacy.realId('pzzzzzzz')).toBeNull()
  })

  it('reads a supplier filter written in codes and drops what it does not know', () => {
    const list = `${privacy.publicId('prestige')},nobody,${privacy.publicId('fstravel')}`

    expect(privacy.realSupplierList(list)).toBe('prestige,fstravel')
    expect(privacy.realSupplierList('nobody')).toBeUndefined()
  })
})

describe('scrub', () => {
  const offer = {
    id: 'easybooking:2093:20261224:7:4:1683:1177',
    supplier: { id: 'easybooking', name: 'EasyBooking' },
    hotelName: 'Prestige Suites',
    hotel: { name: 'Crystal Bay Resort', slug: 'crystal-bay' },
    bookingUrl: 'https://tours.easybooking.uz/search_tour?HOTELS=2093',
    hotelUrl: 'https://tours.easybooking.uz/hotel/2093',
    supplierKey: { claim: '1' },
    programme: 'Отдых в ОАЭ (Kompas Tour) Promo',
    fare: 'bt_4584_dxb/1603570',
    price: { source: { amount: 1005.06, currency: 'USD' } },
  }

  it('hides operator fields, codes the ids and cleans free text', () => {
    const shown = privacy.scrub(offer)

    expect(shown).not.toHaveProperty('bookingUrl')
    expect(shown).not.toHaveProperty('hotelUrl')
    expect(shown).not.toHaveProperty('supplierKey')
    expect(shown.supplier).toEqual({ id: privacy.publicId('easybooking'), name: '' })
    expect(shown.id).toBe(privacy.publicOfferId(offer.id))
    expect(shown.programme).toBe('Отдых в ОАЭ Promo')
    expect(shown.fare).toBe(offer.fare)
    expect(shown.price).toEqual(offer.price)
    expect(privacy.leaksIn(shown)).toEqual([])
  })

  it('never touches hotel names, even when they share words with an operator', () => {
    const shown = privacy.scrub(offer)

    expect(shown.hotelName).toBe('Prestige Suites')
    expect(shown.hotel).toEqual(offer.hotel)
  })

  it('drops operator statuses reasons and the supplier facet', () => {
    const shown = privacy.scrub({
      statuses: [{ supplier: { id: 'kompastour', name: 'Kompas Tour' }, state: 'failed', reason: 'Kompas Tour timed out', offers: 0 }],
      facets: { suppliers: [{ value: 'kompastour', label: 'Kompas Tour', count: 3 }], stars: [{ value: '5', label: '★★★★★', count: 1 }] },
      criteria: { suppliers: ['kompastour'] },
    })

    expect(shown.statuses).toEqual([{ supplier: { id: privacy.publicId('kompastour'), name: '' }, state: 'failed', offers: 0 }])
    expect(shown.facets.suppliers).toEqual([])
    expect(shown.facets.stars).toHaveLength(1)
    expect(shown.criteria.suppliers).toEqual([privacy.publicId('kompastour')])
  })

  it('codes snake case trips the way leads and quotes store them', () => {
    const shown = privacy.scrub({
      supplier_id: 'kompastour',
      supplier_name: 'Kompas Tour',
      offer_id: 'kompastour:1:20261224:7:4:1:1',
      booking_url: 'https://online.uz.kompastour.com/x',
      hotel_url: 'https://online.uz.kompastour.com/h',
      hotel_name: 'Rixos Premium',
    })

    expect(shown).toEqual({
      supplier_id: privacy.publicId('kompastour'),
      offer_id: privacy.publicOfferId('kompastour:1:20261224:7:4:1:1'),
      hotel_name: 'Rixos Premium',
    })
  })

  it('cleans operator domains, TINs and spaced or joined names', () => {
    expect(privacy.text('Бронь на kompastour.com, ИНН 305123456')).not.toMatch(/kompastour|305123456/i)
    expect(privacy.text('через KompasTour и Easy-Booking')).toBe('через и')
    expect(privacy.text('Kazakhstan 1 2 3')).toBe('Kazakhstan 1 2 3')
  })

  it('codes operator ids inside free text that quotes an offer id', () => {
    const text = privacy.text('см. kompastour:2093:20261224:7:4:1683:1177')

    expect(text).toContain(privacy.publicId('kompastour') + ':2093')
    expect(privacy.leaksIn({ text })).toEqual([])
  })

  it('cleans only the named field when asked to', () => {
    const shown = privacy.scrubField({ title: 'Kompas Tour', quote: { title: 'Kompas Tour' } }, 'quote')

    expect(shown).toEqual({ title: 'Kompas Tour', quote: { title: '' } })
  })
})

describe('leaksIn', () => {
  it('finds operator fields, names and ids anywhere in a payload', () => {
    const leaks = privacy.leaksIn({
      items: [{ bookingUrl: 'https://x', programme: 'via iTour', id: 'fstravel:1:20261224:7:4:1:1' }],
      deep: { list: [{ supplier_name: 'Prestige' }] },
    })

    expect(leaks).toEqual([
      '$.items[0].bookingUrl',
      '$.items[0].programme: «iTour»',
      '$.items[0].id: «fstravel»',
      '$.deep.list[0].supplier_name',
      '$.deep.list[0].supplier_name: «Prestige»',
    ])
  })
})
