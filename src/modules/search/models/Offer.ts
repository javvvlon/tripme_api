import { Model } from '~/shared/helpers/model'
import { Availability } from '~/modules/search/contracts/search'
import type { Money, PriceBreakdown, SupplierRef } from '~/modules/search/contracts/search'
import { mealPlanOf } from '../meal-plans'
import type { MealPlan } from '../meal-plans'
import { hotelKey } from '../hotel-key'
import { isSupplierPromo } from '../hot'
import { resortLabel } from '../resorts'
import type { ISupplierKey } from '../contracts/details'
import type { IHotelBrief } from '~/modules/hotels/hotel.contracts'
import { briefFor } from '~/modules/hotels/hotel-directory'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export interface IOffer {
  id: string
  supplier: SupplierRef

  hotelName: string
  hotelStars: number | null
  hotelKind?: 'boutique' | 'apart' | null
  hotelSupplierCode: string
  hotelSlug: string | null
  hotelUrl: string | null
  hotelGeo?: { lat: number, lng: number } | null

  bookingUrl: string | null
  district: string | null

  checkIn: string
  nights: number
  mealCode: string | null
  mealName: string | null
  roomName: string | null

  adults: number
  children: number

  price: PriceBreakdown
  availability: Availability
  availabilityNote: string | null
  flightNote: string | null
  refundable: boolean | null

  programme: string | null
  fare: string | null

  oldPrice?: number | null
  instantConfirm?: boolean
  bestPrice?: boolean

  product?: OfferProduct
  flightIncluded?: boolean

  departureTime?: string | null
  supplierKey?: ISupplierKey | null
}

export type OfferProduct = 'hotel' | 'excursion'

const PRESENTED_ONLY = ['mealPlan', 'hotelKey', 'hot', 'hotel'] as const

const rawOffer = (payload: IOffer): IOffer => {
  if (!PRESENTED_ONLY.some(key => key in payload)) return payload

  const raw = { ...payload } as Record<string, unknown>

  for (const key of PRESENTED_ONLY) delete raw[key]

  return raw as unknown as IOffer
}

export class Offer extends Model<IOffer> {
  public constructor(payload: IOffer) {
    super(rawOffer(payload))
  }

  public isBookable(): boolean {
    return this.get('availability') === Availability.Available
  }

  public isStopped(): boolean {
    return this.get('availability') === Availability.Stopped
  }

  public sortPrice(): number {
    const price = this.get('price')

    return price.converted?.amount ?? price.source.amount
  }

  public comparePrice(): number {
    return this.get('price').uzs?.amount ?? this.sortPrice()
  }

  public resolveMealPlan(): MealPlan | null {
    return mealPlanOf(this.get('mealCode'), this.get('mealName'))
  }

  public payload(): IOffer {
    return super.toObject()
  }

  public isHot(): boolean {
    if (this.isStopped()) return false

    return isSupplierPromo({ programme: this.get('programme'), fare: this.get('fare'), oldPrice: this.get('oldPrice'), price: this.get('price')?.source?.amount ?? 0 })
  }

  public hotel(): IHotelBrief | null {
    return briefFor(this.get('supplier')?.id, this.get('hotelSupplierCode'))
  }

  public override toObject(): IOffer & { mealPlan: MealPlan | null, hotelKey: string, hot: boolean, hotel: IHotelBrief | null } {
    const district = this.get('district')
    const { supplierKey: _key, hotelGeo: _geo, ...visible } = super.toObject()

    return { ...visible, district: district ? resortLabel(district) : district, mealPlan: this.resolveMealPlan(), hotelKey: hotelKey(this.get('hotelName')), hot: this.isHot(), hotel: this.hotel() }
  }

  public dedupeKey(): string {
    return [
      this.get('supplier').id,
      this.get('hotelSupplierCode'),
      this.get('checkIn'),
      this.get('nights'),
      this.get('mealCode'),
      this.get('roomName'),
      this.get('programme'),
    ].join('|')
  }
}

export type { Money }
