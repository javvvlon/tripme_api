import { withoutSupplier } from '~/shared/helpers/brand'
import type { IOffer } from './models/Offer'
import type { IClientExtra, IClientIncluded, IClientOfferDetails, IFlightSegment, ISupplierOfferDetails, TransferKind } from './contracts/details'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export const EMPTY_DETAILS: ISupplierOfferDetails = { included: [], extras: [], flights: [] }

const NOISE = /\bGDS\b|\(\s*(?:grp|ind)\s*\)|special\s+price\.?|\([^()]*(?:->|—>|→)[^()]*\)/gi
const PROMO_SERVICE = /voucher|ваучер|скидк|discount|promo|акци/i
const OWN_PRODUCT = /airalo|\be-?sim\b/i
const SUMS = /^(UZS|СУМ|SUM|SO'M|СЎМ)$/i

const tidy = (value: string, names: string[]): string =>
  withoutSupplier(value.replace(NOISE, ' '), names)
    .replace(/\s*(?:->|—>)\s*/g, ' → ')
    .replace(/\s{2,}/g, ' ')
    .replace(/[\s,.;:]+$/, '')
    .trim()

export function transferKind(value: string): TransferKind {
  if (/\(\s*ind\s*\)|indiv|индивид|private|приват|vip/i.test(value)) return 'individual'
  if (/grp|group|групп/i.test(value)) return 'group'

  return 'other'
}

function includedOf(raw: ISupplierOfferDetails, names: string[]): IClientIncluded[] {
  const lines: IClientIncluded[] = []
  const seen = new Set<string>()
  const add = (line: IClientIncluded) => {
    const key = `${line.kind}|${line.transfer ?? ''}|${line.text}`

    if (seen.has(key)) return

    seen.add(key)
    lines.push(line)
  }

  for (const line of raw.included) {
    if (line.kind === 'hotel') continue
    if (line.kind === 'insurance') add({ kind: 'insurance', text: '' })
    else if (line.kind === 'transfer') add({ kind: 'transfer', text: '', transfer: transferKind(line.text) })
    else if (line.kind === 'flight') {
      const route = tidy(line.text.split(',')[0] ?? '', names)

      if (route) add({ kind: 'flight', text: route })
    }
    else if (!PROMO_SERVICE.test(line.text)) {
      const service = tidy(line.text, names)

      if (service) add({ kind: 'service', text: service })
    }
  }

  return lines
}

function extrasOf(raw: ISupplierOfferDetails, offer: IOffer, names: string[]): IClientExtra[] {
  const source = offer.price.source.currency
  const rate = offer.price.uzs?.rate ?? null

  return raw.extras.flatMap((extra, index) => {
    if (OWN_PRODUCT.test(extra.title)) return []

    const sums = SUMS.test(extra.currency)
      ? extra.amount
      : extra.currency === source && rate ? extra.amount * rate : null

    if (!sums) return []

    const title = tidy(extra.title, names)

    if (!title) return []

    return [{ id: `x${index}`, group: tidy(extra.group, names), title, date: extra.date, uzs: Math.round(sums / 1000) * 1000 }]
  })
}

function flightsOf(raw: ISupplierOfferDetails, offer: IOffer): IFlightSegment[] {
  const outbound = raw.flights.filter(flight => flight.date === offer.checkIn)
  const matching = offer.departureTime ? outbound.filter(flight => flight.departTime === offer.departureTime) : []
  const keep = new Set(matching.length ? matching : outbound)

  return raw.flights.filter(flight => flight.date !== offer.checkIn || keep.has(flight))
}

export function presentDetails(raw: ISupplierOfferDetails, offer: IOffer, names: string[]): IClientOfferDetails {
  return {
    included: includedOf(raw, names),
    extras: extrasOf(raw, offer, names),
    flights: flightsOf(raw, offer),
    departureTime: offer.departureTime ?? null,
  }
}
