import { describe, expect, it } from 'vitest'
import { UserRole } from '~/modules/auth/contracts/auth'
import { buildAnalytics } from './analytics.compute'
import { reportFor } from './analytics.scope'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const at = (iso: string) => new Date(iso)

const report = buildAnalytics({
  from: '2026-10-01', to: '2026-10-07', now: at('2026-10-07T12:00:00Z'),
  leads: [{ id: 'a', number: 1, createdAt: at('2026-10-02T06:00:00Z'), status: 'won', channel: 'site', firstResponseAt: at('2026-10-02T06:05:00Z'), managerId: 'm1', rejectReason: '', name: 'Азиз' }],
  orders: [{
    id: 'o', number: 1, leadId: 'a', status: 'paid', createdAt: at('2026-10-02T07:00:00Z'), updatedAt: at('2026-10-02T07:00:00Z'),
    country: 'egypt', supplierName: 'FUN&SUN Asia', hotelName: 'Rixos', hotelStars: 5, travellerName: 'AZIZ', priceAmount: 1000, priceCurrency: 'USD',
    checkIn: '2026-11-10', returnDate: null, nights: 7, passportExpiresAt: null, managerId: 'm1', cancelReason: '',
  }],
  events: [{ orderId: 'o', toStatus: 'paid', createdAt: at('2026-10-03T06:00:00Z') }],
  rates: { USD: 12000 }, managers: new Map([['m1', 'Dilshod K']]),
})

const textFor = (role: UserRole) => JSON.stringify(reportFor(report, { role }))

describe('analytics by role', () => {
  it('has something to hide', () => {
    expect(JSON.stringify(report)).toContain('FUN&SUN')
    expect(JSON.stringify(report)).toContain('Dilshod')
    expect(report.kpis.current.revenueUsd).toBe(1000)
  })

  it('gives administration and finance the whole report', () => {
    expect(reportFor(report, { role: UserRole.Admin })).toEqual(report)
    expect(reportFor(report, { role: UserRole.Finance })).toEqual(report)
  })

  it('leaves operators out for sales', () => {
    for (const role of [UserRole.Agent, UserRole.Manager]) {
      expect(textFor(role)).not.toContain('FUN&SUN')
      expect(reportFor(report, { role }).mix).not.toHaveProperty('operators')
      expect(reportFor(report, { role }).kpis?.current.revenueUsd).toBe(1000)
    }
  })

  it('leaves money, names and operators out for marketing', () => {
    for (const role of [UserRole.Marketing, UserRole.MarketingLead]) {
      const text = textFor(role)

      expect(text).not.toMatch(/FUN&SUN|Dilshod|AZIZ|Азиз/)
      expect(text).not.toMatch(/"(revenueUsd|averageOrderUsd|usdRate)"/)
      expect(reportFor(report, { role }).kpis?.current).toEqual({ leads: 1, paidOrders: 1, conversion: 1 })
    }
  })

  it('gives product operators and rejections, and nothing else', () => {
    const scoped = reportFor(report, { role: UserRole.Product })

    expect(Object.keys(scoped).sort()).toEqual(['mix', 'period', 'rejections'])
    expect(Object.keys(scoped.mix)).toEqual(['operators'])
  })
})
