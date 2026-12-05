import {
  ABOUT_TEXT_MAX, AMENITIES, AMENITY_KEYS, BEACH_LINES, BEACH_TYPES, HOTEL_KINDS, HOTEL_LOCALES, MAX_PHOTOS, MAX_TOP_AMENITIES,
  MIN_PHOTOS_TO_PUBLISH, PHOTO_CATEGORIES, SHORT_TEXT_MAX, SUITS_FOR,
} from './hotel.contracts'
import type { Amenities, HotelChanges, HotelKind, HotelTexts, IHotelBrief, IHotelPhoto, PhotoCategory } from './hotel.contracts'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export interface IHotelShape {
  id: string
  name: string
  altNames: string[]
  kind: HotelKind
  stars: number | null
  country: string
  countryLabel: string
  resort: string
  address: string
  lat: number | null
  lng: number | null
  airport: string
  airportKm: number | null
  transferMin: number | null
  checkIn: string
  checkOut: string
  openedYear: number | null
  renovatedYear: number | null
  suitsFor: string[]
  amenities: Amenities
  topAmenities: string[]
  beachLine: string
  beachType: string
  beachM: number | null
  territoryHa: number | null
  photos: IHotelPhoto[]
  texts: HotelTexts
}

export type HotelPatch = Partial<Omit<IHotelShape, 'id'>>

export const COMPLETENESS_CHECKS = [
  'basics', 'place', 'pin', 'photo', 'photos', 'short', 'about', 'amenities', 'beach', 'translations',
] as const

export type CompletenessCheck = typeof COMPLETENESS_CHECKS[number]

export const PUBLISH_CHECKS: CompletenessCheck[] = ['basics', 'place', 'pin', 'photos', 'short']

const text = (value: unknown, max = 200): string => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)

const longText = (value: unknown, max: number): string => String(value ?? '').replace(/\r\n/g, '\n').trim().slice(0, max)

const intOrNull = (value: unknown, min: number, max: number): number | null => {
  if (value === null || value === undefined || value === '') return null

  const number = Math.round(Number(value))

  return Number.isFinite(number) && number >= min && number <= max ? number : null
}

const floatOrNull = (value: unknown, min: number, max: number): number | null => {
  if (value === null || value === undefined || value === '') return null

  const number = Number(value)

  return Number.isFinite(number) && number >= min && number <= max ? number : null
}

const oneOf = <T extends string>(value: unknown, allowed: readonly T[], fallback: T | ''): T | '' =>
  allowed.includes(value as T) ? value as T : fallback

const unique = (values: string[]): string[] => [...new Set(values)]

export function cleanAmenities(value: unknown): Amenities {
  if (!value || typeof value !== 'object') return {}

  const clean: Amenities = {}

  for (const def of AMENITIES) {
    const raw = (value as Record<string, unknown>)[def.key]

    if (raw === undefined || raw === null || raw === false || raw === '') continue

    if (def.value === 'count') {
      const count = intOrNull(raw, 1, 999)
      clean[def.key] = count ?? true
    }
    else if (def.value === 'text') {
      clean[def.key] = typeof raw === 'string' ? text(raw, 40) || true : true
    }
    else {
      clean[def.key] = true
    }
  }

  return clean
}

export function cleanPhotos(value: unknown): IHotelPhoto[] {
  if (!Array.isArray(value)) return []

  const seen = new Set<string>()
  const photos: IHotelPhoto[] = []

  for (const item of value) {
    const url = text((item as IHotelPhoto | null)?.url, 600)

    if (!/^https?:\/\//.test(url) || seen.has(url)) continue

    seen.add(url)

    const caption: IHotelPhoto['caption'] = {}
    const rawCaption = (item as IHotelPhoto).caption ?? {}

    for (const locale of HOTEL_LOCALES) {
      const line = text(rawCaption[locale], 140)
      if (line) caption[locale] = line
    }

    photos.push({
      url,
      category: (oneOf((item as IHotelPhoto).category, PHOTO_CATEGORIES, 'other') || 'other') as PhotoCategory,
      caption,
    })
  }

  return photos.slice(0, MAX_PHOTOS)
}

export function cleanTexts(value: unknown): HotelTexts {
  if (!value || typeof value !== 'object') return {}

  const texts: HotelTexts = {}

  for (const locale of HOTEL_LOCALES) {
    const raw = (value as Record<string, { short?: unknown, about?: unknown } | undefined>)[locale]

    if (!raw) continue

    const short = text(raw.short, SHORT_TEXT_MAX)
    const about = longText(raw.about, ABOUT_TEXT_MAX)

    if (short || about) texts[locale] = { short, about }
  }

  return texts
}

export function cleanPatch(body: Record<string, unknown>): HotelPatch {
  const patch: HotelPatch = {}
  const has = (key: string) => Object.prototype.hasOwnProperty.call(body, key)

  if (has('name')) patch.name = text(body.name, 160)
  if (has('alt_names')) patch.altNames = unique((Array.isArray(body.alt_names) ? body.alt_names : []).map(item => text(item, 160)).filter(Boolean)).slice(0, 12)
  if (has('kind')) patch.kind = (oneOf(body.kind, HOTEL_KINDS, 'hotel') || 'hotel') as HotelKind
  if (has('stars')) patch.stars = intOrNull(body.stars, 1, 5)
  if (has('country')) patch.country = text(body.country, 60).toLowerCase()
  if (has('country_label')) patch.countryLabel = text(body.country_label, 80)
  if (has('resort')) patch.resort = text(body.resort, 120)
  if (has('address')) patch.address = text(body.address, 300)
  if (has('lat')) patch.lat = floatOrNull(body.lat, -90, 90)
  if (has('lng')) patch.lng = floatOrNull(body.lng, -180, 180)
  if (has('airport')) patch.airport = text(body.airport, 80)
  if (has('airport_km')) patch.airportKm = intOrNull(body.airport_km, 0, 999)
  if (has('transfer_min')) patch.transferMin = intOrNull(body.transfer_min, 0, 1440)
  if (has('check_in')) patch.checkIn = text(body.check_in, 5)
  if (has('check_out')) patch.checkOut = text(body.check_out, 5)
  if (has('opened_year')) patch.openedYear = intOrNull(body.opened_year, 1800, 2100)
  if (has('renovated_year')) patch.renovatedYear = intOrNull(body.renovated_year, 1800, 2100)
  if (has('suits_for')) patch.suitsFor = unique((Array.isArray(body.suits_for) ? body.suits_for : []).filter(item => (SUITS_FOR as readonly unknown[]).includes(item)) as string[])
  if (has('amenities')) patch.amenities = cleanAmenities(body.amenities)
  if (has('top_amenities')) patch.topAmenities = unique((Array.isArray(body.top_amenities) ? body.top_amenities : []).filter(item => AMENITY_KEYS.has(String(item))).map(String)).slice(0, MAX_TOP_AMENITIES)
  if (has('beach_line')) patch.beachLine = oneOf(body.beach_line, BEACH_LINES, '')
  if (has('beach_type')) patch.beachType = oneOf(body.beach_type, BEACH_TYPES, '')
  if (has('beach_m')) patch.beachM = intOrNull(body.beach_m, 0, 99_999)
  if (has('territory_ha')) patch.territoryHa = floatOrNull(body.territory_ha, 0, 9_999)
  if (has('photos')) patch.photos = cleanPhotos(body.photos)
  if (has('texts')) patch.texts = cleanTexts(body.texts)

  return patch
}

export function checksOf(hotel: IHotelShape): Record<CompletenessCheck, boolean> {
  const ru = hotel.texts.ru

  return {
    basics: Boolean(hotel.name && (hotel.stars !== null || hotel.kind !== 'hotel')),
    place: Boolean(hotel.country && hotel.resort),
    pin: hotel.lat !== null && hotel.lng !== null,
    photo: hotel.photos.length > 0,
    photos: hotel.photos.length >= MIN_PHOTOS_TO_PUBLISH,
    short: Boolean(ru?.short),
    about: Boolean(ru?.about),
    amenities: Object.keys(hotel.amenities).length >= 5,
    beach: Boolean(hotel.beachLine),
    translations: Boolean(hotel.texts.uz?.short && hotel.texts.en?.short),
  }
}

export function completenessOf(hotel: IHotelShape): { score: number, missing: CompletenessCheck[] } {
  const checks = checksOf(hotel)
  const missing = COMPLETENESS_CHECKS.filter(key => !checks[key])

  return { score: COMPLETENESS_CHECKS.length - missing.length, missing }
}

export function publishProblems(hotel: IHotelShape): CompletenessCheck[] {
  const checks = checksOf(hotel)

  return PUBLISH_CHECKS.filter(key => !checks[key])
}

export function briefOf(hotel: Pick<IHotelShape, 'id' | 'name' | 'stars' | 'kind' | 'resort' | 'photos'>): IHotelBrief {
  return {
    id: hotel.id,
    name: hotel.name,
    stars: hotel.stars,
    kind: hotel.kind,
    resort: hotel.resort,
    cover: hotel.photos[0]?.url ?? null,
    photos: hotel.photos.length,
  }
}

const HIDDEN_FROM_HISTORY = new Set<string>(['countryLabel'])

const sorted = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(sorted)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, sorted((value as Record<string, unknown>)[key])]))
  }

  return value ?? null
}

export const sameValue = (a: unknown, b: unknown): boolean => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b))

export function diffOf(before: Partial<IHotelShape>, patch: HotelPatch): HotelChanges {
  const changes: HotelChanges = {}

  for (const [key, to] of Object.entries(patch)) {
    if (HIDDEN_FROM_HISTORY.has(key)) continue

    const from = before[key as keyof IHotelShape]

    if (!sameValue(from, to)) changes[key] = { from: from ?? null, to: to ?? null }
  }

  return changes
}

export function conflictsOf(current: Partial<IHotelShape>, base: HotelPatch, patch: HotelPatch): string[] {
  return Object.keys(patch).filter((key) => {
    if (HIDDEN_FROM_HISTORY.has(key) || !(key in base)) return false

    return !sameValue(base[key as keyof HotelPatch], current[key as keyof IHotelShape])
  })
}
