/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export type IncludedKind = 'flight' | 'hotel' | 'insurance' | 'transfer' | 'service'

export interface IIncludedLine {
  kind: IncludedKind
  text: string
  from: string | null
  to: string | null
}

export interface IExtraService {
  group: string
  title: string
  date: string | null
  amount: number
  currency: string
}

export type SeatState = 'yes' | 'few' | 'no' | 'request'

export interface IFlightSegment {
  date: string | null
  route: string
  airline: string
  number: string
  aircraft: string | null
  departTime: string | null
  departAirport: string | null
  arriveTime: string | null
  arriveAirport: string | null
  nextDay: boolean
  seats: SeatState | null
  cabin: string | null
  baggageKg: number | null
  handLuggageKg: number | null
}

export interface ISupplierOfferDetails {
  included: IIncludedLine[]
  extras: IExtraService[]
  flights: IFlightSegment[]
}

export interface ISupplierKey {
  townFrom: string
  state: string
  stateFrom: string
  claim: string
  currency: string
}

export type TransferKind = 'group' | 'individual' | 'other'

export interface IClientIncluded {
  kind: IncludedKind
  text: string
  transfer?: TransferKind
}

export interface IClientExtra {
  id: string
  group: string
  title: string
  date: string | null
  uzs: number
}

export interface IClientOfferDetails {
  included: IClientIncluded[]
  extras: IClientExtra[]
  flights: IFlightSegment[]
  departureTime: string | null
}
