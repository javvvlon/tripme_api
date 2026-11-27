import { describe, expect, it } from 'vitest'
import { balanceDueOf } from './finance.rules'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
describe('balance due date', () => {
  it('uses the date the manager set', () => {
    expect(balanceDueOf('2026-12-01', '2026-12-09', '2026-11-27')).toEqual({ date: '2026-12-01', source: 'manager', overdue: false })
  })

  it('marks a past manager date as overdue', () => {
    expect(balanceDueOf('2026-11-20', '2026-12-09', '2026-11-27')).toEqual({ date: '2026-11-20', source: 'manager', overdue: true })
  })

  it('falls back to 14 days before departure', () => {
    expect(balanceDueOf(null, '2026-12-25', '2026-11-27')).toEqual({ date: '2026-12-11', source: 'default', overdue: false })
  })

  it('leaves late bookings to the manager and needs a departure date', () => {
    expect(balanceDueOf(null, '2026-12-09', '2026-11-27')).toBeNull()
    expect(balanceDueOf(null, null, '2026-11-27')).toBeNull()
  })
})
