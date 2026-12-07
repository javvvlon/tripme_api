import { hotelKey, matchesHotel } from '~/modules/search/hotel-key'
import { resortLabel } from '~/modules/search/resorts'
import type { ISupplierHotel } from '~/modules/suppliers/base/contracts'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export const LOOKUP_MIN_CHARS = 3

export const LOOKUP_MAX_ROWS = 300

export interface IDirectoryHit {
  operator: string
  code: string
  name: string
  stars: number | null
  kind: string | null
  country: string
  resort: string
  rawResort: string
}

export interface IHotelLookup {
  operators: number
  answered: number
  found: number
  added: number
}

export const canLookUp = (country: string | null | undefined, query: string | null | undefined): boolean =>
  Boolean(country) && hotelKey(query ?? '').length >= LOOKUP_MIN_CHARS

export function directoryHits(operator: string, country: string, hotels: ISupplierHotel[], query: string): IDirectoryHit[] {
  return hotels
    .filter(hotel => String(hotel.code ?? '').trim() && hotelKey(hotel.name) && matchesHotel(hotel.name, query))
    .map((hotel) => {
      const rawResort = (hotel.town ?? '').trim()

      return {
        operator,
        code: String(hotel.code).trim(),
        name: hotel.name.trim(),
        stars: hotel.stars ?? null,
        kind: hotel.kind ?? null,
        country,
        resort: rawResort ? resortLabel(rawResort) : '',
        rawResort,
      }
    })
}
