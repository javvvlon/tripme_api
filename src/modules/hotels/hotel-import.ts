import { hotelKey } from '~/modules/search/hotel-key'
import { COUNTRY_LABELS } from '~/modules/suppliers/dictionary/dictionary.seed'
import { ABOUT_TEXT_MAX, HOTEL_KINDS, HOTEL_LOCALES, SHORT_TEXT_MAX } from './hotel.contracts'
import type { Amenities, HotelLocale, HotelTexts } from './hotel.contracts'
import { cleanPatch, sameValue } from './hotel.rules'
import type { HotelPatch, IHotelShape } from './hotel.rules'
import { scoreMatch } from './hotel-match'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export const MAX_IMPORT_ROWS = 300

export const MAX_IMPORT_BYTES = 5 * 1024 * 1024

export const SIMILAR_SCORE = 0.7

export const IMPORT_KEYS = [
  'id', 'name', 'alt_names', 'kind', 'stars', 'country', 'resort', 'address', 'lat', 'lng', 'airport', 'airport_km',
  'transfer_min', 'check_in', 'check_out', 'opened_year', 'renovated_year', 'suits_for', 'amenities', 'top_amenities',
  'beach_line', 'beach_type', 'beach_m', 'territory_ha', 'texts',
] as const

const SILENT_KEYS = new Set(['country_label'])

const PHOTO_KEYS = new Set(['photos', 'images', 'gallery'])

const SCALARS: Array<[string, keyof HotelPatch]> = [
  ['stars', 'stars'], ['resort', 'resort'], ['address', 'address'], ['lat', 'lat'], ['lng', 'lng'], ['airport', 'airport'],
  ['airport_km', 'airportKm'], ['transfer_min', 'transferMin'], ['check_in', 'checkIn'], ['check_out', 'checkOut'],
  ['opened_year', 'openedYear'], ['renovated_year', 'renovatedYear'], ['beach_line', 'beachLine'], ['beach_type', 'beachType'],
  ['beach_m', 'beachM'], ['territory_ha', 'territoryHa'],
]

const ENTRY_ORDER: Array<keyof HotelPatch> = [
  'name', 'altNames', 'kind', 'stars', 'country', 'resort', 'address', 'lat', 'lng', 'airport', 'airportKm', 'transferMin',
  'checkIn', 'checkOut', 'openedYear', 'renovatedYear', 'suitsFor', 'beachLine', 'beachType', 'beachM', 'territoryHa',
]

const COUNTRY_ALIASES: Record<string, string> = {
  turkiye: 'turkey',
  unitedarabemirates: 'uae',
  emirates: 'uae',
  czechrepublic: 'czechia',
  kyrgyzrepublic: 'kyrgyzstan',
  republicofmaldives: 'maldives',
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const TIME = /^([01]?\d|2[0-3])[:.]([0-5]\d)$/

export interface IImportNote {
  code: string
  field?: string
  values?: string[]
  row?: number
}

export interface IImportItem {
  id: string | null
  patch: HotelPatch
  warnings: IImportNote[]
  errors: IImportNote[]
}

export interface IImportEntry {
  field: string
  from: unknown
  to: unknown
  overwrite: boolean
}

export type ImportAction = 'create' | 'update' | 'invalid'

export interface IImportCandidate extends IHotelShape {
  archivedAt: Date | null
}

export interface IImportPlan<T extends IImportCandidate = IImportCandidate> {
  index: number
  action: ImportAction
  patch: HotelPatch
  target: T | null
  similar: { hotel: T, score: number, entries: IImportEntry[] } | null
  entries: IImportEntry[]
  warnings: IImportNote[]
  errors: IImportNote[]
}

const filled = (value: unknown): boolean => {
  if (value === null || value === undefined || value === '') return false
  if (Array.isArray(value)) return value.length > 0
  if (typeof value === 'object') return Object.keys(value).length > 0

  return true
}

const squash = (value: string): string => value.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/ё/g, 'е').replace(/[^a-zа-я0-9]+/g, '')

const short = (value: unknown): string => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, 40)

const listOf = (value: unknown): string[] => {
  if (typeof value === 'string') return value.split(',').map(item => item.trim()).filter(Boolean)

  return Array.isArray(value) ? value.map(item => String(item ?? '').trim()).filter(Boolean) : []
}

export function importItemsOf(text: string): unknown[] {
  const plain = text.replace(/^﻿/, '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  const data: unknown = JSON.parse(plain)

  if (Array.isArray(data)) return data
  if (data && typeof data === 'object' && Array.isArray((data as { hotels?: unknown }).hotels)) return (data as { hotels: unknown[] }).hotels
  if (data && typeof data === 'object') return [data]

  throw new Error('not_hotels')
}

export function countryOf(value: unknown): string | null {
  const key = squash(String(value ?? ''))

  if (!key) return null

  for (const [slug, labels] of Object.entries(COUNTRY_LABELS)) {
    if (squash(slug) === key || labels.some(label => squash(label) === key)) return slug
  }

  return COUNTRY_ALIASES[key] ?? null
}

const snakeOf = (key: string): string => key.trim().replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/[\s-]+/g, '_').toLowerCase()

function prepare(raw: Record<string, unknown>, warnings: IImportNote[]): Record<string, unknown> {
  const body: Record<string, unknown> = {}
  const unknown: string[] = []

  for (const [key, value] of Object.entries(raw)) {
    const snake = snakeOf(key)

    if (PHOTO_KEYS.has(snake)) {
      if (filled(value)) warnings.push({ code: 'photos_ignored' })
      continue
    }

    if (SILENT_KEYS.has(snake)) continue

    if (!(IMPORT_KEYS as readonly string[]).includes(snake)) {
      unknown.push(key)
      continue
    }

    body[snake] = value
  }

  if (unknown.length) warnings.push({ code: 'unknown_fields', values: unknown })

  if (typeof body.stars === 'string') body.stars = body.stars.match(/[1-5]/)?.[0] ?? body.stars
  if (typeof body.beach_line === 'number') body.beach_line = String(body.beach_line)
  if (typeof body.beach_line === 'string' && /^\d/.test(body.beach_line)) body.beach_line = body.beach_line.slice(0, 1)

  for (const key of ['alt_names', 'suits_for', 'top_amenities']) {
    if (key in body) body[key] = listOf(body[key])
  }

  if (Array.isArray(body.amenities)) body.amenities = Object.fromEntries(listOf(body.amenities).map(item => [item, true]))

  if (body.texts && typeof body.texts === 'object' && !Array.isArray(body.texts)) {
    body.texts = Object.fromEntries(Object.entries(body.texts as Record<string, unknown>)
      .map(([locale, value]) => [locale.trim().toLowerCase(), typeof value === 'string' ? { about: value } : value]))
  }

  for (const key of ['check_in', 'check_out']) {
    if (!filled(body[key])) continue

    const time = String(body[key]).trim().match(TIME)

    if (time) body[key] = `${time[1]!.padStart(2, '0')}:${time[2]}`
    else {
      warnings.push({ code: 'invalid', field: key === 'check_in' ? 'checkIn' : 'checkOut', values: [short(body[key])] })
      delete body[key]
    }
  }

  return body
}

function noteLosses(body: Record<string, unknown>, patch: HotelPatch, warnings: IImportNote[]): void {
  for (const [snake, field] of SCALARS) {
    if (filled(body[snake]) && !filled(patch[field])) warnings.push({ code: 'invalid', field, values: [short(body[snake])] })
  }

  const lists: Array<[string, keyof HotelPatch]> = [['alt_names', 'altNames'], ['suits_for', 'suitsFor'], ['top_amenities', 'topAmenities']]

  for (const [snake, field] of lists) {
    if (!(snake in body)) continue

    const kept = new Set((patch[field] as string[] | undefined) ?? [])
    const dropped = [...new Set(listOf(body[snake]))].filter(item => !kept.has(item) && !kept.has(item.slice(0, 160)))

    if (dropped.length) warnings.push({ code: 'dropped', field, values: dropped })
  }

  if (body.amenities && typeof body.amenities === 'object') {
    const kept = patch.amenities ?? {}
    const dropped = Object.entries(body.amenities as Record<string, unknown>)
      .filter(([key, value]) => filled(value) && value !== false && !(key in kept))
      .map(([key]) => key)

    if (dropped.length) warnings.push({ code: 'dropped', field: 'amenities', values: dropped })
  }

  if (body.texts && typeof body.texts === 'object') {
    const raw = body.texts as Record<string, { short?: unknown, about?: unknown } | undefined>
    const strange = Object.keys(raw).filter(locale => !(HOTEL_LOCALES as readonly string[]).includes(locale))

    if (strange.length) warnings.push({ code: 'dropped', field: 'texts', values: strange })

    for (const locale of HOTEL_LOCALES) {
      const shortText = String(raw[locale]?.short ?? '').replace(/\s+/g, ' ').trim()
      const about = String(raw[locale]?.about ?? '').replace(/\r\n/g, '\n').trim()

      if (shortText.length > SHORT_TEXT_MAX) warnings.push({ code: 'clipped', field: `texts.${locale}.short` })
      if (about.length > ABOUT_TEXT_MAX) warnings.push({ code: 'clipped', field: `texts.${locale}.about` })
    }
  }
}

export function readImportItem(raw: unknown): IImportItem {
  const warnings: IImportNote[] = []

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { id: null, patch: {}, warnings, errors: [{ code: 'not_object' }] }

  const errors: IImportNote[] = []
  const body = prepare(raw as Record<string, unknown>, warnings)

  let id: string | null = null

  if (filled(body.id)) {
    const value = String(body.id).trim()

    if (UUID.test(value)) id = value.toLowerCase()
    else errors.push({ code: 'bad_id', values: [short(value)] })
  }

  delete body.id

  if (filled(body.country)) {
    const slug = countryOf(body.country)

    if (slug) body.country = slug
    else {
      errors.push({ code: 'bad_country', values: [short(body.country)] })
      delete body.country
    }
  }

  const patch = cleanPatch(body)

  if (filled(body.kind) && !(HOTEL_KINDS as readonly unknown[]).includes(body.kind)) {
    warnings.push({ code: 'invalid', field: 'kind', values: [short(body.kind)] })
    delete patch.kind
  }

  noteLosses(body, patch, warnings)

  for (const key of Object.keys(patch) as Array<keyof HotelPatch>) {
    if (!filled(patch[key])) delete patch[key]
  }

  return { id, patch, warnings, errors }
}

const valueAt = (hotel: IHotelShape, field: string): unknown => {
  if (field.startsWith('amenities.')) return hotel.amenities[field.slice('amenities.'.length)] ?? null

  if (field.startsWith('texts.')) {
    const [, locale, part] = field.split('.') as [string, HotelLocale, 'short' | 'about']

    return hotel.texts[locale]?.[part] || null
  }

  const value = hotel[field as keyof IHotelShape]

  return filled(value) ? value : null
}

const textEntries = (texts: HotelTexts | undefined, current: IHotelShape | null): IImportEntry[] => {
  const entries: IImportEntry[] = []

  for (const locale of HOTEL_LOCALES) {
    for (const part of ['short', 'about'] as const) {
      const to = texts?.[locale]?.[part]

      if (!to) continue

      const from = current?.texts[locale]?.[part] || null

      if (from !== to) entries.push({ field: `texts.${locale}.${part}`, from, to, overwrite: Boolean(from) })
    }
  }

  return entries
}

const amenityEntries = (amenities: Amenities | undefined, current: IHotelShape | null): IImportEntry[] =>
  Object.entries(amenities ?? {}).flatMap(([key, to]) => {
    const from = current?.amenities[key] ?? null

    return sameValue(from, to) ? [] : [{ field: `amenities.${key}`, from, to, overwrite: from !== null }]
  })

const unionOf = (current: string[], extra: string[], skip: string[] = []): string[] => {
  const keys = new Set([...current, ...skip].map(item => hotelKey(item) || item))
  const result = [...current]

  for (const item of extra) {
    const key = hotelKey(item) || item

    if (keys.has(key)) continue

    keys.add(key)
    result.push(item)
  }

  return result
}

export function entriesFor(patch: HotelPatch, current: IHotelShape | null): IImportEntry[] {
  if (!current) {
    const entries: IImportEntry[] = ENTRY_ORDER
      .filter(field => filled(patch[field]))
      .map(field => ({ field, from: null, to: patch[field], overwrite: false }))

    return [...entries, ...amenityEntries(patch.amenities, null), ...(filled(patch.topAmenities) ? [{ field: 'topAmenities', from: null, to: patch.topAmenities, overwrite: false }] : []), ...textEntries(patch.texts, null)]
  }

  const entries: IImportEntry[] = []

  for (const field of ENTRY_ORDER) {
    const to = patch[field]

    if (!filled(to) || field === 'name' || field === 'country') continue

    if (field === 'altNames' || field === 'suitsFor') continue

    const from = valueAt(current, field)

    if (field === 'kind') {
      if (to !== current.kind) entries.push({ field, from: current.kind, to, overwrite: current.kind !== 'hotel' })
      continue
    }

    if (!sameValue(from, to)) entries.push({ field, from, to, overwrite: from !== null })
  }

  const extraNames = [...(patch.altNames ?? []), ...(patch.name && hotelKey(patch.name) !== hotelKey(current.name) ? [patch.name] : [])]
  const names = unionOf(current.altNames, extraNames, [current.name]).slice(0, 12)

  if (names.length > current.altNames.length) entries.splice(0, 0, { field: 'altNames', from: current.altNames, to: names, overwrite: false })

  const suits = unionOf(current.suitsFor, patch.suitsFor ?? [])

  if (suits.length > current.suitsFor.length) {
    const at = entries.findIndex(entry => ENTRY_ORDER.indexOf(entry.field as keyof HotelPatch) > ENTRY_ORDER.indexOf('suitsFor'))

    entries.splice(at === -1 ? entries.length : at, 0, { field: 'suitsFor', from: current.suitsFor, to: suits, overwrite: false })
  }

  entries.push(...amenityEntries(patch.amenities, current))

  if (filled(patch.topAmenities) && !sameValue(current.topAmenities, patch.topAmenities)) {
    entries.push({ field: 'topAmenities', from: filled(current.topAmenities) ? current.topAmenities : null, to: patch.topAmenities, overwrite: filled(current.topAmenities) })
  }

  entries.push(...textEntries(patch.texts, current))

  return entries
}

export function patchOf(current: IHotelShape | null, entries: IImportEntry[]): HotelPatch {
  const patch: HotelPatch = {}

  for (const entry of entries) {
    if (entry.field.startsWith('amenities.')) {
      patch.amenities = { ...(patch.amenities ?? current?.amenities ?? {}), [entry.field.slice('amenities.'.length)]: entry.to as true | number | string }
      continue
    }

    if (entry.field.startsWith('texts.')) {
      const [, locale, part] = entry.field.split('.') as [string, HotelLocale, 'short' | 'about']
      const texts: HotelTexts = patch.texts ?? JSON.parse(JSON.stringify(current?.texts ?? {})) as HotelTexts

      texts[locale] = { short: texts[locale]?.short ?? '', about: texts[locale]?.about ?? '', [part]: String(entry.to) }
      patch.texts = texts
      continue
    }

    (patch as Record<string, unknown>)[entry.field] = entry.to
  }

  return patch
}

export function entryConflicts(current: IHotelShape, entries: IImportEntry[]): string[] {
  return entries
    .filter(entry => !sameValue(valueAt(current, entry.field), filled(entry.from) ? entry.from : null))
    .map(entry => entry.field)
}

export function applicable(entries: IImportEntry[], overwrite: boolean): IImportEntry[] {
  return overwrite ? entries : entries.filter(entry => !entry.overwrite)
}

export function bestMatch<T extends IImportCandidate>(patch: HotelPatch, candidates: T[]): { exact: T | null, similar: { hotel: T, score: number } | null } {
  if (!patch.name) return { exact: null, similar: null }

  const source = { name: patch.name, altNames: patch.altNames ?? [], stars: patch.stars ?? null, resort: patch.resort ?? '', lat: patch.lat ?? null, lng: patch.lng ?? null }
  const scored = candidates
    .map(hotel => ({ hotel, result: scoreMatch(source, hotel) }))
    .sort((a, b) => Number(Boolean(a.hotel.archivedAt)) - Number(Boolean(b.hotel.archivedAt))
      || Number(b.result.strong) - Number(a.result.strong)
      || b.result.score - a.result.score)

  const exact = scored.find(item => item.result.exact)

  if (exact) return { exact: exact.hotel, similar: null }

  const close = scored.find(item => item.result.score >= SIMILAR_SCORE)

  return { exact: null, similar: close ? { hotel: close.hotel, score: close.result.score } : null }
}

export function planImport<T extends IImportCandidate>(items: unknown[], hotels: T[]): Array<IImportPlan<T>> {
  const byCountry = new Map<string, T[]>()

  for (const hotel of hotels) byCountry.set(hotel.country, [...(byCountry.get(hotel.country) ?? []), hotel])

  const seen = new Map<string, number>()

  return items.map((raw, index) => {
    const item = readImportItem(raw)
    const errors = [...item.errors]
    const warnings = [...item.warnings]

    let target: T | null = null
    let similar: IImportPlan<T>['similar'] = null

    if (!errors.length) {
      if (item.id) {
        target = hotels.find(hotel => hotel.id === item.id) ?? null

        if (!target) errors.push({ code: 'bad_id', values: [item.id] })
      }
      else {
        if (!item.patch.name) errors.push({ code: 'no_name' })
        if (!item.patch.country) errors.push({ code: 'no_country' })

        if (!errors.length) {
          const found = bestMatch(item.patch, byCountry.get(item.patch.country!) ?? [])

          target = found.exact

          if (found.similar) similar = { ...found.similar, entries: entriesFor(item.patch, found.similar.hotel) }
        }
      }
    }

    if (!errors.length) {
      const key = target ? `id:${target.id}` : `new:${item.patch.country}:${hotelKey(item.patch.name)}`
      const first = seen.get(key)

      if (first !== undefined) errors.push({ code: 'duplicate', row: first + 1 })
      else seen.set(key, index)
    }

    if (target?.archivedAt) warnings.push({ code: 'archived' })

    const action: ImportAction = errors.length ? 'invalid' : target ? 'update' : 'create'

    return {
      index,
      action,
      patch: item.patch,
      target: action === 'invalid' ? null : target,
      similar: action === 'create' ? similar : null,
      entries: action === 'invalid' ? [] : entriesFor(item.patch, target),
      warnings,
      errors,
    }
  })
}
