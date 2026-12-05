import { hotelKey, hotelLabel } from '~/modules/search/hotel-key'
import { resortLabel } from '~/modules/search/resorts'
import type { SearchCriteria } from '~/modules/search/contracts/search'
import type { Offer } from '~/modules/search/models/Offer'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export const SEEN_DAYS_KEPT = 14

export const DEMAND_DAYS = 7

export interface ISupplierHit {
  operator: string
  code: string
  name: string
  stars: number | null
  kind: string | null
  country: string
  resort: string
  rawResort: string
  lat: number | null
  lng: number | null
  rooms: Set<string>
  meals: Set<string>
  price: number | null
  hits: number
}

export const dayKey = (date: Date): string => date.toISOString().slice(0, 10)

export function daysAgo(count: number, now = new Date()): string {
  const date = new Date(now)

  date.setUTCDate(date.getUTCDate() - count)

  return dayKey(date)
}

export function demandOf(seenDays: Record<string, number> | null | undefined, since: string): number {
  if (!seenDays) return 0

  return Object.entries(seenDays).reduce((sum, [day, count]) => (day >= since ? sum + (Number(count) || 0) : sum), 0)
}

export function hotelDemand(rows: Array<Record<string, number> | null | undefined>, since: string): number {
  const busiest = new Map<string, number>()

  for (const seenDays of rows) {
    for (const [day, count] of Object.entries(seenDays ?? {})) {
      if (day >= since) busiest.set(day, Math.max(busiest.get(day) ?? 0, Number(count) || 0))
    }
  }

  return [...busiest.values()].reduce((sum, count) => sum + count, 0)
}

const MAX_SAMPLES = 6

export function collectHits(
  buffer: Map<string, ISupplierHit>,
  criteria: Pick<SearchCriteria, 'mode' | 'to'>,
  offers: Offer[],
  countImpressions: boolean,
): void {
  if (criteria.mode === 'excursions') return

  const counted = new Set<string>()

  for (const offer of offers) {
    const data = offer.payload()

    if (data.product === 'excursion') continue

    const operator = data.supplier?.id
    const code = String(data.hotelSupplierCode ?? '').trim()

    if (!operator || !code || !hotelKey(data.hotelName ?? '')) continue

    const key = `${operator}:${code}`
    const hit = buffer.get(key) ?? {
      operator,
      code,
      name: '',
      stars: null,
      kind: null,
      country: '',
      resort: '',
      rawResort: '',
      lat: null,
      lng: null,
      rooms: new Set<string>(),
      meals: new Set<string>(),
      price: null,
      hits: 0,
    }

    hit.name = String(data.hotelName).trim()
    hit.stars = data.hotelStars ?? hit.stars
    hit.kind = data.hotelKind ?? hit.kind
    hit.country = criteria.to || hit.country
    hit.rawResort = data.district?.trim() || hit.rawResort
    hit.resort = hit.rawResort ? resortLabel(hit.rawResort) : hit.resort
    hit.lat = data.hotelGeo?.lat ?? hit.lat
    hit.lng = data.hotelGeo?.lng ?? hit.lng

    if (data.roomName && hit.rooms.size < MAX_SAMPLES) hit.rooms.add(data.roomName)
    if (data.mealName && hit.meals.size < MAX_SAMPLES) hit.meals.add(data.mealName)

    const uzs = data.price?.uzs?.amount

    if (uzs && (hit.price === null || uzs < hit.price)) hit.price = uzs

    if (countImpressions && !counted.has(key)) {
      counted.add(key)
      hit.hits += 1
    }

    buffer.set(key, hit)
  }
}

const CATEGORY_TAIL = /\s+(?:APARTMENTS?|APART|APT|VILLAS?|BOUTIQUE|HV-?[12]|HOSTEL)\s*$/

const EDGE_PUNCTUATION = /^[\s.,;:*\-–—]+|[\s.,;:*\-–—]+$/g

export function suggestedName(raw: string): string {
  let name = String(raw ?? '')
  let previous = ''

  while (previous !== name) {
    previous = name
    name = name.replace(/\([^()]*\)|\[[^[\]]*\]/g, ' ')
  }

  name = name
    .replace(/[()[\]]/g, ' ')
    .replace(/\d\s*\*+(\s*sup\b)?/gi, ' ')
    .replace(/\*+|★+/g, ' ')
    .replace(/\b\d\s*(stars?|звезд\S*)/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  const tail = CATEGORY_TAIL.exec(name)

  if (tail && /\p{Ll}/u.test(name.slice(0, tail.index))) name = name.slice(0, tail.index)

  return hotelLabel(name.replace(EDGE_PUNCTUATION, ''))
}
