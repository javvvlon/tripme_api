import { ConflictException } from '@nestjs/common'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export const NOT_ARCHIVED = 'not_archived'

export const HAS_PAYMENTS = 'has_payments'

export function assertArchived(archivedAt: Date | null | undefined): void {
  if (!archivedAt) throw new ConflictException({ statusCode: 409, code: NOT_ARCHIVED, message: 'Only archived records can be deleted' })
}

export const paymentsBlock = (): ConflictException =>
  new ConflictException({ statusCode: 409, code: HAS_PAYMENTS, message: 'Records with payments cannot be deleted' })
