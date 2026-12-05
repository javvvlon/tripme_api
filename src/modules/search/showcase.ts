import { Availability } from './contracts/search'
import { hotelKey } from './hotel-key'
import { briefFor } from '~/modules/hotels/hotel-directory'
import type { IOffer } from './models/Offer'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export const SHOWCASE_THEMES = ['all', 'beach', 'history', 'kids', 'discount'] as const

export type ShowcaseTheme = typeof SHOWCASE_THEMES[number]

export const THEME_COUNTRIES: Partial<Record<ShowcaseTheme, string[]>> = {
  beach: ['maldives', 'thailand', 'vietnam', 'egypt', 'uae', 'turkey', 'srilanka'],
  history: ['turkey', 'georgia', 'azerbaijan', 'italy', 'egypt'],
}

export const KIDS_PARTY = { adults: 2, childrenAges: [6], meals: ['AI', 'UAI', 'FB'] }

export const SHOWCASE_LEAD_DAYS = 7

export const SHOWCASE_SPAN_DAYS = 5

export const ROUTE_HOTELS = 8


const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

export const themeOf = (value: unknown): ShowcaseTheme =>
  SHOWCASE_THEMES.includes(value as ShowcaseTheme) ? value as ShowcaseTheme : 'all'

export const addDays = (day: string, count: number): string => {
  const date = new Date(`${day}T00:00:00Z`)

  date.setUTCDate(date.getUTCDate() + count)

  return date.toISOString().slice(0, 10)
}

export function showcaseWindow(today: string, date?: string, dateTo?: string): { dateFrom: string, dateTo: string } {
  const earliest = addDays(today, 1)
  const start = date && ISO_DATE.test(date) && date >= earliest ? date : addDays(today, SHOWCASE_LEAD_DAYS)
  const end = dateTo && ISO_DATE.test(dateTo) && dateTo >= start ? dateTo : addDays(start, SHOWCASE_SPAN_DAYS)
  const latest = addDays(start, 7)

  return { dateFrom: start, dateTo: end > latest ? latest : end }
}

export function countriesOf<T extends { slug: string }>(available: T[], theme: ShowcaseTheme): T[] {
  const wanted = THEME_COUNTRIES[theme]

  return wanted ? available.filter(country => wanted.includes(country.slug)) : available
}

type Priced = Pick<IOffer, 'price' | 'oldPrice'>

export function discountOf(offer: Priced): number {
  const old = offer.oldPrice ?? 0
  const now = offer.price.source.amount

  return old > now && now > 0 ? Math.round((1 - now / old) * 100) : 0
}

export const priceOf = (offer: Pick<IOffer, 'price'>): number =>
  offer.price.uzs?.amount ?? offer.price.converted?.amount ?? offer.price.source.amount

export type SavingKind = 'old_price'

export interface IShowcaseEntry {
  cheapest: IOffer | null
  deal: IOffer | null
  saving: number
  savingKind: SavingKind | null
  offers: number
  hotels: IOffer[]
}

export function hotelsOf(offers: IOffer[], limit = ROUTE_HOTELS): IOffer[] {
  const seen = new Set<string>()

  return [...offers].sort((a, b) => priceOf(a) - priceOf(b)).filter((offer) => {
    const key = briefFor(offer.supplier?.id, offer.hotelSupplierCode)?.id ?? (hotelKey(offer.hotelName) || offer.hotelName)

    if (seen.has(key)) return false

    seen.add(key)

    return true
  }).slice(0, limit)
}

export function entryOf(offers: IOffer[]): IShowcaseEntry {
  const sale = offers.filter(offer => offer.availability !== Availability.Stopped)
  const byPrice = [...sale].sort((a, b) => priceOf(a) - priceOf(b))
  const deals = sale
    .map(offer => ({ offer, saving: discountOf(offer), kind: 'old_price' as SavingKind }))
    .filter(item => item.saving > 0)
    .sort((a, b) => b.saving - a.saving || priceOf(a.offer) - priceOf(b.offer))
  const best = deals[0]

  return {
    cheapest: byPrice[0] ?? null,
    deal: best?.offer ?? null,
    saving: best?.saving ?? 0,
    savingKind: best?.kind ?? null,
    offers: sale.length,
    hotels: hotelsOf(byPrice),
  }
}

export const offerFor = (entry: IShowcaseEntry, theme: ShowcaseTheme): IOffer | null =>
  theme === 'discount' ? entry.deal : entry.cheapest

export function byTheme<T extends { offer: Priced | null, discount: number }>(cards: T[], theme: ShowcaseTheme): T[] {
  const rank = theme === 'discount'
    ? (a: T, b: T) => b.discount - a.discount || priceOf(a.offer!) - priceOf(b.offer!)
    : (a: T, b: T) => priceOf(a.offer!) - priceOf(b.offer!)

  return cards.filter(card => card.offer).sort(rank)
}
