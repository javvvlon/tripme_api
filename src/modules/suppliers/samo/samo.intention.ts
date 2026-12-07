import { Intention } from '~/shared/helpers/intention'
import { Unsupported } from '~/modules/suppliers/base/contracts'
import { CURRENCY_CODES } from '~/modules/suppliers/dictionary/dictionary.seed'
import type { SearchCriteria } from '~/modules/search/contracts/search'
import { nativePriceBounds } from '~/modules/search/uzs'

export interface ResolvedRoute {
  townFrom: string
  state: string
}

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export class SamoSearchIntention extends Intention<SearchCriteria, Record<string, string> | Unsupported> {
  constructor(
    private readonly route: ResolvedRoute,
    private readonly page: number,
    private readonly constants: Record<string, string> = {},
    private readonly uzsRate: number | null = null,
  ) {
    super()
  }

  toRequest(criteria: SearchCriteria): Record<string, string> | Unsupported {
    const { townFrom, state } = this.route

    const currency = CURRENCY_CODES[criteria.currency]
    if (!currency) return new Unsupported(`currency ${criteria.currency} not offered`)

    const { filters } = criteria
    const price = nativePriceBounds(filters.priceMin, filters.priceMax, this.uzsRate)
    const list = (values: Array<string | number>) => values.join(',')

    const anyFlag = (values: unknown[]) => (values.length ? '0' : '1')

    return {
      samo_action: 'PRICESGROUP',
      TOWNFROMINC: townFrom,
      STATEINC: state,
      STATEFROM: this.constants.STATEFROM ?? '',
      CHECKIN_BEG: toSamoDate(criteria.dateFrom),
      CHECKIN_END: toSamoDate(criteria.dateTo),
      NIGHTS_FROM: String(criteria.nightsFrom),
      NIGHTS_TILL: String(criteria.nightsTo),
      ADULT: String(criteria.adults),
      CHILD: String(criteria.childrenAges.length),
      ...childAges(criteria.childrenAges),
      CURRENCY: currency,

      TOWNS_ANY: anyFlag(filters.areas ?? []),
      TOWNS: list(filters.areas ?? []),
      townssearch: '0',
      STARS_ANY: '1',
      STARS: '',
      HOTELS_ANY: anyFlag(filters.hotels),
      hotelsearch: '0',
      HOTELS: list(filters.hotels),
      MEALS_ANY: anyFlag(filters.mealCodes ?? []),
      MEALS: list(filters.mealCodes ?? []),
      ROOMS_ANY: anyFlag(filters.roomCodes ?? []),
      ROOMS: list(filters.roomCodes ?? []),

      ...(price.min !== undefined ? { COSTMIN: String(price.min) } : {}),
      ...(price.max !== undefined ? { COSTMAX: String(price.max) } : {}),

      PRICEPAGE: String(this.page),
      ...this.constants,
    }
  }
}

export function childAges(ages: number[]): Record<string, string> {
  return ages.length ? { AGES: [...ages].sort((a, b) => a - b).join(',') } : {}
}

export function toSamoDate(iso: string): string {
  return iso.replaceAll('-', '')
}
