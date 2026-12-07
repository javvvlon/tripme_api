import type { IOffer, Offer } from '~/modules/search/models/Offer'
import type { ISupplierOfferDetails } from '~/modules/search/contracts/details'
import type { RouteFacts } from '~/modules/suppliers/dictionary/routes.service'
import type { ProductMode, SearchCriteria, SupplierRef } from '~/modules/search/contracts/search'
import type { ReferenceItem } from '~/modules/suppliers/dictionary/dictionary.contracts'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */

export type SupplierAccess = 'aggregator' | 'agreed' | 'undocumented'

export interface SupplierCapabilities {
  nativeFilters: Array<keyof import('~/modules/search/contracts/search').SearchFilters>
  pageSize: number
  maxPages: number
  priceCursor: boolean
  maxAdults: number
  maxChildren: number
  currencies: string[]
}

export interface RouteConstraints {
  validCheckIn: { from: string, to: string, blockedWeekdays: number[] } | null
  nights: number[]
  maxAdults: number
  maxChildren: number
}

export class Unsupported {
  constructor(public readonly reason: string) {}
}

export const isUnsupported = (value: unknown): value is Unsupported =>
  value instanceof Unsupported

export interface SupplierPage {
  supplier: SupplierRef
  page: number
  offers: Offer[]
  hasMore: boolean
}

export interface ISupplier {
  readonly ref: SupplierRef
  readonly access: SupplierAccess
  readonly capabilities: SupplierCapabilities

  fetchPage: (criteria: SearchCriteria, page: number, signal?: AbortSignal) => Promise<SupplierPage>

  departures: () => Promise<Array<{ slug: string, label: string, code: string }>>

  destinationsFrom: (departureSlug: string) => Promise<Array<{ slug: string, label: string, code: string }>>

  routeFacts: (departureSlug: string, countrySlug: string) => Promise<RouteFacts | null>

  hotels?: (departureSlug: string, countrySlug: string) => Promise<ISupplierHotel[]>

  towns?: (departureSlug: string, countrySlug: string) => Promise<ISupplierTown[]>

  uzsRates?: () => Promise<Record<string, number>>

  productCountries?: (mode: ProductMode) => Promise<ReferenceItem[]>

  offerDetails?: (offer: IOffer) => Promise<ISupplierOfferDetails | null>
}

export interface ISupplierTown {
  name: string
  region: string
}

export interface ISupplierHotel {
  code: string
  name: string
  stars: number | null
  kind?: string | null
  town?: string
}

export interface ISupplierTransport {
  fetch: (url: string, init?: { signal?: AbortSignal, headers?: Record<string, string> }) => Promise<string>
}
