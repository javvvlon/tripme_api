import { describe, expect, it } from 'vitest'
import { withoutCost } from './order-items.service'
import type { IOrderItemPayload } from './order-items.service'
import { withoutMargin } from '~/modules/esim/esim.service'
import type { IEsimPurchaseRow } from '~/modules/esim/esim.service'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
describe('what sales receive', () => {
  it('has no net cost on an order line', () => {
    const line = withoutCost({ uuid: 'i1', title: 'Rixos', price_amount: 1000, price_currency: 'USD', cost_amount: 870, cost_currency: 'USD' } as IOrderItemPayload)

    expect(line).toEqual({ uuid: 'i1', title: 'Rixos', price_amount: 1000, price_currency: 'USD' })
  })

  it('has no margin on an eSIM purchase', () => {
    expect(withoutMargin({ id: 'p1', price_uzs: 90_000, margin_uzs: 20_000 } as IEsimPurchaseRow)).toEqual({ id: 'p1', price_uzs: 90_000 })
  })
})
