import { ConflictException } from '@nestjs/common'
import { describe, expect, it } from 'vitest'
import { HAS_PAYMENTS, NOT_ARCHIVED, assertArchived, orderHasMoney, paymentsBlock } from './archive'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
describe('assertArchived', () => {
  it('lets archived records through', () => {
    expect(() => assertArchived(new Date())).not.toThrow()
  })

  it('refuses records that are not archived with a 409 the site can read', () => {
    for (const value of [null, undefined]) {
      try {
        assertArchived(value)
        expect.unreachable()
      }
      catch (error) {
        expect(error).toBeInstanceOf(ConflictException)
        expect((error as ConflictException).getResponse()).toMatchObject({ statusCode: 409, code: NOT_ARCHIVED, message: 'Only archived records can be deleted' })
      }
    }
  })
})

describe('paymentsBlock', () => {
  it('is a 409 with the has_payments code', () => {
    expect(paymentsBlock().getResponse()).toMatchObject({ statusCode: 409, code: HAS_PAYMENTS, message: 'Records with payments cannot be deleted' })
  })
})

describe('orderHasMoney', () => {
  it('checks both payment tables against the given order column', () => {
    const sql = orderHasMoney('o.id')

    expect(sql).toContain('from order_payments op where op.order_id = o.id')
    expect(sql).toContain('up.order_id = o.id')
    expect(sql).toContain(`up.state not in ('new', 'registered', 'declined', 'failed')`)
  })
})
