/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export const HOTEL_KINDS = ['hotel', 'boutique', 'apart', 'villa'] as const
export type HotelKind = typeof HOTEL_KINDS[number]

export const HOTEL_STATUSES = ['draft', 'published'] as const
export type HotelStatus = typeof HOTEL_STATUSES[number]

export const PHOTO_CATEGORIES = ['territory', 'rooms', 'beach', 'pools', 'food', 'kids', 'spa', 'other'] as const
export type PhotoCategory = typeof PHOTO_CATEGORIES[number]

export const SUITS_FOR = ['families', 'couples', 'adults_only', 'youth', 'quiet', 'business'] as const
export type SuitsFor = typeof SUITS_FOR[number]

export const BEACH_LINES = ['1', '2', '3', 'none'] as const
export type BeachLine = typeof BEACH_LINES[number]

export const BEACH_TYPES = ['sand', 'pebble', 'sand_pebble', 'platform', 'pontoon'] as const
export type BeachType = typeof BEACH_TYPES[number]

export const HOTEL_LOCALES = ['ru', 'uz', 'en'] as const
export type HotelLocale = typeof HOTEL_LOCALES[number]

export type AmenityValue = 'flag' | 'count' | 'text'

export interface IAmenityDef {
  key: string
  group: 'water' | 'kids' | 'wellness' | 'service'
  value: AmenityValue
}

export const AMENITIES: IAmenityDef[] = [
  { key: 'outdoor_pool', group: 'water', value: 'count' },
  { key: 'heated_pool', group: 'water', value: 'flag' },
  { key: 'indoor_pool', group: 'water', value: 'flag' },
  { key: 'aquapark', group: 'water', value: 'count' },
  { key: 'private_beach', group: 'water', value: 'flag' },
  { key: 'pier', group: 'water', value: 'flag' },
  { key: 'beach_sunbeds', group: 'water', value: 'flag' },
  { key: 'kids_club', group: 'kids', value: 'text' },
  { key: 'kids_pool', group: 'kids', value: 'flag' },
  { key: 'mini_disco', group: 'kids', value: 'flag' },
  { key: 'kids_menu', group: 'kids', value: 'flag' },
  { key: 'babysitting', group: 'kids', value: 'flag' },
  { key: 'cribs', group: 'kids', value: 'flag' },
  { key: 'spa', group: 'wellness', value: 'flag' },
  { key: 'hammam', group: 'wellness', value: 'flag' },
  { key: 'sauna', group: 'wellness', value: 'flag' },
  { key: 'gym', group: 'wellness', value: 'flag' },
  { key: 'tennis', group: 'wellness', value: 'flag' },
  { key: 'golf_nearby', group: 'wellness', value: 'flag' },
  { key: 'free_wifi', group: 'service', value: 'flag' },
  { key: 'animation', group: 'service', value: 'flag' },
  { key: 'a_la_carte', group: 'service', value: 'count' },
  { key: 'parking', group: 'service', value: 'flag' },
  { key: 'accessible_rooms', group: 'service', value: 'flag' },
  { key: 'pets_allowed', group: 'service', value: 'flag' },
]

export const AMENITY_KEYS = new Set(AMENITIES.map(item => item.key))

export const MAX_TOP_AMENITIES = 6

export const MIN_PHOTOS_TO_PUBLISH = 5

export const MAX_PHOTOS = 60

export const SHORT_TEXT_MAX = 160

export const ABOUT_TEXT_MAX = 3000

export type Amenities = Record<string, true | number | string>

export interface IHotelPhoto {
  url: string
  category: PhotoCategory
  caption: Partial<Record<HotelLocale, string>>
}

export interface IHotelText {
  short: string
  about: string
}

export type HotelTexts = Partial<Record<HotelLocale, IHotelText>>

export const MATCH_STATES = ['pending', 'auto', 'confirmed', 'not_hotel'] as const
export type MatchState = typeof MATCH_STATES[number]

export interface IHotelBrief {
  id: string
  name: string
  stars: number | null
  kind: HotelKind
  resort: string
  cover: string | null
  photos: number
}

export interface IMatchReason {
  kind: 'name' | 'resort' | 'stars' | 'distance'
  ok: boolean
  meters?: number
}

export const HOTEL_EVENT_KINDS = ['created', 'updated', 'published', 'unpublished', 'archived', 'restored', 'linked', 'confirmed', 'unlinked'] as const
export type HotelEventKind = typeof HOTEL_EVENT_KINDS[number]

export type HotelChanges = Record<string, { from: unknown, to: unknown }>

export interface IHotelEventSupplier {
  id: string
  operator: string
  code: string
  name: string
}
