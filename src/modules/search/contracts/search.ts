import type { CurrencyCode, Money } from '~/shared/contracts/data'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export type SearchMode = 'tours' | 'hotels' | 'excursions'

export type ProductMode = Exclude<SearchMode, 'tours'>

export const PRODUCT_MODES: ProductMode[] = ['hotels', 'excursions']

export const isProductMode = (value: unknown): value is ProductMode =>
  PRODUCT_MODES.includes(value as ProductMode)

export interface SearchCriteria {
  mode?: SearchMode
  from: string
  to: string
  dateFrom: string
  dateTo: string
  nightsFrom: number
  nightsTo: number
  adults: number
  childrenAges: number[]
  currency: CurrencyCode
  filters: SearchFilters
}

export interface SearchFilters {
  stars: number[]
  meals: string[]
  resorts: string[]
  hotels: string[]
  /** The operator's own hotel codes. Set by the offer re-check, which already knows the code; the operator then skips the lookup by hotel name. */
  hotelCodes?: string[]
  /** The operator's own room and meal codes: the offer re-check's second look for one exact room. */
  roomCodes?: string[]
  mealCodes?: string[]
  areas?: string[]
  priceMin?: number
  priceMax?: number
  suppliers: string[]
}

export enum Availability {
  Available = 'available',
  OnRequest = 'on_request',
  Stopped = 'stopped',
  Unknown = 'unknown',
}

export interface SupplierRef {
  id: string
  name: string
}

export enum SupplierState {
  Pending = 'pending',
  Searching = 'searching',
  Done = 'done',
  Failed = 'failed',
  Unsupported = 'unsupported',
}

export interface SupplierStatus {
  supplier: SupplierRef
  state: SupplierState
  offers: number
  reason?: string
  tookMs?: number
  cached?: boolean
  checkedAt?: string
}

export interface SearchEvent {
  searchId: string
  type: 'status' | 'offers' | 'done'
  statuses: SupplierStatus[]
  offers?: unknown[]
}

export type UzsBasis = 'operator' | 'cbu' | 'market'

export interface UzsPrice {
  amount: number
  currency: 'UZS'
  basis: UzsBasis
  rate: number
}

export interface PriceBreakdown {
  source: Money
  converted?: Money
  uzs?: UzsPrice
}

export type { Money, CurrencyCode }
