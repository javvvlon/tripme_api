import { ConflictException } from '@nestjs/common'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export const NOT_ARCHIVED = 'not_archived'

export const HAS_PAYMENTS = 'has_payments'

export function assertArchived(archivedAt: Date | null | undefined): void {
  if (!archivedAt) throw new ConflictException({ statusCode: 409, code: NOT_ARCHIVED, message: 'Only archived records can be deleted' })
}

/** SQL condition: money was recorded on the order whose id is `orderId` (a column or a parameter). */
export const orderHasMoney = (orderId: string): string => `(
  exists (select 1 from order_payments op where op.order_id = ${orderId})
  or exists (
    select 1 from uzum_payments up
    where up.order_id = ${orderId} and (up.payment_id is not null or up.state not in ('new', 'registered', 'declined', 'failed'))
  )
)`

export const paymentsBlock = (): ConflictException =>
  new ConflictException({ statusCode: 409, code: HAS_PAYMENTS, message: 'Records with payments cannot be deleted' })
