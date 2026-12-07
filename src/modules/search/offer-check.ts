import { Availability, SupplierState } from './contracts/search'
import type { SearchCriteria, SupplierStatus } from './contracts/search'
import type { IOffer } from './models/Offer'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export const PRICE_TOLERANCE_UZS = 1000

export interface IOfferRef {
  id: string
  supplier: string
  hotel: string
  checkIn: string
  nights: number
  meal: string
  room: string
  tour: string
}

export type OfferState = 'same' | 'changed' | 'gone' | 'unknown'

export interface IOfferCheck {
  offer: IOffer | null
  variants: IOffer[]
  state: OfferState
  previous: number | null
  checkedAt: string | null
}

const SUPPLIER = /^[a-z0-9_-]{2,40}$/
const PART = /^[\w.-]{0,40}$/

export function parseOfferId(value: unknown): IOfferRef | null {
  if (typeof value !== 'string' || value.length > 200) return null

  const parts = value.split(':')

  if (parts.length !== 7) return null

  const [supplier, hotel, day, nights, meal, room, tour] = parts as [string, string, string, string, string, string, string]

  if (!SUPPLIER.test(supplier) || !/^\d{8}$/.test(day) || !/^\d{1,2}$/.test(nights)) return null
  if (![hotel, meal, room, tour].every(part => PART.test(part)) || !hotel) return null

  const checkIn = `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}`

  if (Number.isNaN(Date.parse(`${checkIn}T00:00:00Z`)) || Number(nights) < 1) return null

  return { id: value, supplier, hotel, checkIn, nights: Number(nights), meal, room, tour }
}

/**
 * Pins a re-check to the offer's hotel by the operator's own code from the
 * offer id. The hotel name in a search row can differ from the operator's
 * catalog name, and a name filter then makes the operator look as if it does
 * not sell the hotel, so the check could never answer.
 */
export function pinOfferHotel(criteria: SearchCriteria, ref: IOfferRef): SearchCriteria {
  return { ...criteria, filters: { ...criteria.filters, hotels: [], hotelCodes: [ref.hotel] } }
}

/**
 * The second look for one exact room. SAMO searches return the cheapest room
 * per hotel and meal, so when two rooms cost the same the hotel-wide answer
 * can carry the other one; asking for the offer's own room and meal settles
 * whether it is still on sale. Null when the id names neither.
 */
export function pinOfferRoom(criteria: SearchCriteria, ref: IOfferRef): SearchCriteria | null {
  if (!ref.room && !ref.meal) return null

  return {
    ...criteria,
    filters: {
      ...criteria.filters,
      ...(ref.room ? { roomCodes: [ref.room] } : {}),
      ...(ref.meal ? { mealCodes: [ref.meal] } : {}),
    },
  }
}

/** Offers of both looks, each id once, the hotel-wide ones first. */
export function mergeOffers<T extends { id: string }>(first: T[], second: T[]): T[] {
  const ids = new Set(first.map(offer => offer.id))

  return [...first, ...second.filter(offer => !ids.has(offer.id))]
}

const sums = (offer: IOffer): number | null => offer.price.uzs?.amount ?? null

export function variantsOf(ref: IOfferRef, offers: IOffer[]): IOffer[] {
  return offers
    .filter(offer =>
      offer.supplier.id === ref.supplier
      && offer.hotelSupplierCode === ref.hotel
      && offer.checkIn === ref.checkIn
      && offer.nights === ref.nights
      && offer.availability !== Availability.Stopped)
    .sort((a, b) => (sums(a) ?? a.price.source.amount) - (sums(b) ?? b.price.source.amount))
}

export function judgeOffer(
  ref: IOfferRef,
  offers: IOffer[],
  status: SupplierStatus | undefined,
  seen: number | null,
  checkedAt: string | null,
): IOfferCheck {
  const variants = variantsOf(ref, offers)
  const offer = variants.find(item => item.id === ref.id) ?? null

  if (!offer) {
    const unsure = !status || status.state !== SupplierState.Done

    return { offer: null, variants, state: unsure ? 'unknown' : 'gone', previous: seen, checkedAt }
  }

  const fresh = sums(offer)
  const changed = seen !== null && fresh !== null && Math.abs(fresh - seen) >= PRICE_TOLERANCE_UZS

  return { offer, variants, state: changed ? 'changed' : 'same', previous: changed ? seen : null, checkedAt }
}
