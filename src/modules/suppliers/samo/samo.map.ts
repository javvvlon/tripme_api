import { Offer } from '~/modules/search/models/Offer'
import { Availability, isProductMode } from '~/modules/search/contracts/search'
import { CURRENCY_BY_CODE } from '~/modules/suppliers/dictionary/dictionary.seed'
import type { IOffer, OfferProduct } from '~/modules/search/models/Offer'
import type { SearchCriteria, SupplierRef } from '~/modules/search/contracts/search'
import type { SamoRow } from './samo.contracts'
import { childAges } from './samo.intention'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export function toAvailability(row: SamoRow): Availability {
  if (row.saleState === 'stop') return Availability.Stopped
  if (row.availabilityCode.includes('N')) return Availability.Stopped
  if (row.flightCode.includes('N')) return Availability.Stopped
  if (row.availabilityCode.includes('R')) return Availability.OnRequest
  if (row.saleState === 'bron') return Availability.Available

  return Availability.Unknown
}

export function fromSamoDate(value: string): string {
  return /^\d{8}$/.test(value)
    ? `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`
    : value
}

export function buildBookingUrl(
  row: SamoRow,
  baseUrl: string,
  adults: number,
  childrenAges: number[],
): string {
  const params = new URLSearchParams({
    TOWNFROMINC: row.townfrom,
    STATEINC: row.state,
    STATEFROM: row.statefrom,
    CHECKIN_BEG: toFormDate(row.checkin),
    CHECKIN_END: toFormDate(row.checkin),
    NIGHTS_FROM: row.nights,
    NIGHTS_TILL: row.nights,
    CURRENCY: row.currencySource,
    ADULT: String(adults),
    CHILD: String(childrenAges.length),
    ...childAges(childrenAges),
  })

  if (row.townKey) params.set('TOWNS', row.townKey)
  if (row.starKey) params.set('STARS', row.starKey)

  params.set('HOTELS', row.hotel)

  return `${baseUrl}?${params.toString()}`
}

export function toFormDate(value: string): string {
  return /^\d{8}$/.test(value)
    ? `${value.slice(6, 8)}.${value.slice(4, 6)}.${value.slice(0, 4)}`
    : value
}

export function geoOf(lat: string | undefined, lng: string | undefined): { lat: number, lng: number } | null {
  const y = Number(lat)
  const x = Number(lng)

  if (!lat || !lng || !Number.isFinite(y) || !Number.isFinite(x)) return null
  if (y === 0 && x === 0) return null
  if (Math.abs(y) > 90 || Math.abs(x) > 180) return null

  return { lat: y, lng: x }
}

function productOf(row: SamoRow, criteria: SearchCriteria): Pick<IOffer, 'product' | 'flightIncluded'> {
  if (!isProductMode(criteria.mode)) return {}

  const product: OfferProduct = criteria.mode === 'hotels' ? 'hotel' : 'excursion'

  return { product, flightIncluded: product === 'excursion' && !row.landOnly }
}

export function mapSamoRow(
  row: SamoRow,
  criteria: SearchCriteria,
  supplier: SupplierRef,
  baseUrl: string,
): Offer | null {
  const amount = Number(row.priceSource)
  if (!Number.isFinite(amount) || amount <= 0) return null

  const currency = CURRENCY_BY_CODE[row.currencySource]
  if (!currency) return null

  const checkIn = fromSamoDate(row.checkin)
  const nights = Number(row.nights) || criteria.nightsFrom

  const properties: IOffer = {
    id: [supplier.id, row.hotel, row.checkin, row.nights, row.meal, row.room, row.tour].join(':'),
    supplier,

    hotelName: row.hotelName,
    hotelStars: row.stars ? Number(row.stars) : row.catalogStars ?? null,
    hotelKind: row.hotelKind ?? null,
    hotelSupplierCode: row.hotel,
    hotelSlug: row.hotelSlug || null,
    hotelUrl: row.hotelUrl || null,
    hotelGeo: geoOf(row.hotelLat, row.hotelLng),
    bookingUrl: buildBookingUrl(row, baseUrl, criteria.adults, criteria.childrenAges),
    district: row.district || null,

    checkIn,
    nights,
    mealCode: row.meal || null,
    mealName: row.mealText || null,
    roomName: row.roomText || null,

    adults: criteria.adults,
    children: criteria.childrenAges.length,

    price: {
      source: { amount, currency },
    },

    availability: toAvailability(row),
    availabilityNote: row.stopReason || row.availabilityText || null,
    flightNote: row.flightText || null,
    refundable: row.roomText ? !/NON\s*REF/i.test(row.roomText) : null,

    programme: row.tourName || null,
    fare: row.fare || null,

    oldPrice: Number(row.priceOld) > amount ? Number(row.priceOld) : null,
    departureTime: row.departureTime || null,
    supplierKey: row.claim
      ? { townFrom: row.townfrom, state: row.state, stateFrom: row.statefrom, claim: row.claim, currency: row.currencySource }
      : null,
    instantConfirm: row.instantConfirm,
    bestPrice: row.bestPrice,

    ...productOf(row, criteria),
  }

  return new Offer(properties)
}
