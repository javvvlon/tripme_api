import { BadRequestException } from '@nestjs/common'
import { ItemKind, tripEndOf } from '../items/item-kinds'
import type { OrderEntity } from '../order.entity'
import { tashkentDay } from '../order-flow'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export enum GiftTier {
  Basic = 'basic',
  Plus = 'plus',
  Premium = 'premium',
}

export const GIFT_TIERS = Object.values(GiftTier)

export const GIFT_PLUS_FROM_UZS = 12_000_000

export const GIFT_PREMIUM_FROM_UZS = 35_000_000

const ESIM_GB: Record<GiftTier, number> = { [GiftTier.Basic]: 1, [GiftTier.Plus]: 2, [GiftTier.Premium]: 3 }

export interface IGiftLine {
  kind: ItemKind
  title: string
  serviceStart: string | null
  serviceEnd: string | null
  details: Record<string, unknown>
}

export const giftTierOf = (totalUzs: number): GiftTier =>
  totalUzs >= GIFT_PREMIUM_FROM_UZS ? GiftTier.Premium : totalUzs >= GIFT_PLUS_FROM_UZS ? GiftTier.Plus : GiftTier.Basic

export function chosenTier(input: unknown, totalUzs: number): GiftTier {
  if (input === undefined || input === null || input === '') return giftTierOf(totalUzs)
  if (!GIFT_TIERS.includes(input as GiftTier)) throw new BadRequestException('Unknown gift tier')

  return input as GiftTier
}

export function giftLines(tier: GiftTier, order: Pick<OrderEntity, 'adults' | 'children' | 'checkIn' | 'returnDate' | 'nights' | 'country'>): IGiftLine[] {
  const start = order.checkIn
  const end = tripEndOf(order)
  const gb = ESIM_GB[tier]
  const adults = Math.max(1, order.adults || 0)
  const travellers = adults + Math.max(0, order.children || 0)
  const lines: IGiftLine[] = Array.from({ length: adults }, (_, index) => ({
    kind: ItemKind.Esim,
    title: `eSIM ${gb} ГБ`,
    serviceStart: start,
    serviceEnd: end,
    details: { gift: tier, data_gb: gb, traveller: index + 1, country: order.country ?? '' },
  }))

  if (tier !== GiftTier.Basic) {
    lines.push({
      kind: ItemKind.Insurance,
      title: tier === GiftTier.Premium ? 'Расширенная страховка с защитой от невыезда' : 'Страховка с защитой от невыезда',
      serviceStart: start,
      serviceEnd: end,
      details: { gift: tier, cover: tier === GiftTier.Premium ? 'extended' : 'cancellation', travellers },
    })
  }

  if (tier === GiftTier.Premium) {
    lines.push({
      kind: ItemKind.Lounge,
      title: 'CIP-зал / Fast Track в Ташкенте',
      serviceStart: start,
      serviceEnd: start,
      details: { gift: tier, travellers },
    })
  }

  return lines
}

export const GIFT_DUE_DAYS = 2

export const giftDueDay = (now = new Date()): string =>
  new Date(Date.parse(`${tashkentDay(now)}T00:00:00Z`) + GIFT_DUE_DAYS * 86_400_000).toISOString().slice(0, 10)

export const giftEsimDueSql = (alias: string): string => `(
  ${alias}.status not in ('cancelled', 'completed')
  and ${alias}.check_in is not null and ${alias}.check_in <= :giftDay
  and exists (
    select 1 from order_items gi
    where gi.order_id = ${alias}.id and gi.kind = 'esim' and gi.details ? 'gift'
      and gi.status not in ('issued', 'cancelled', 'rejected')
  )
)`
