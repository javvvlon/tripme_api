/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export const LEAD_HOURS = 18

export const tashkentToday = (now = new Date()): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)

export const daysUntil = (day: string, today: string): number =>
  Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000)

const PROMO_MARK = /(^|[^a-z])(spo|promo)([^a-z]|$)|(^|[^а-яё])спо([^а-яё]|$)|акци|спецпредлож/i

export interface IPromoSignals {
  programme?: string | null
  fare?: string | null
  oldPrice?: number | null
  price: number
}

/** «Горящий» comes only from the operator's own data (STD-PLT-005 §4.3): an SPO or promo programme or fare, or a struck-through old price. Never from the days left to departure. */
export function isSupplierPromo({ programme, fare, oldPrice, price }: IPromoSignals): boolean {
  if (oldPrice && price > 0 && oldPrice > price) return true

  return PROMO_MARK.test(programme ?? '') || PROMO_MARK.test(fare ?? '')
}

export function earliestDeparture(now = new Date()): string {
  const tomorrow = tashkentToday(new Date(now.getTime() + 24 * 60 * 60 * 1000))
  const lead = tashkentToday(new Date(now.getTime() + LEAD_HOURS * 60 * 60 * 1000))

  return lead > tomorrow ? lead : tomorrow
}
