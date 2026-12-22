import { describe, expect, it } from 'vitest'
import { UserRole } from '~/modules/auth/contracts/auth'
import { ACCESS, LEAD_HOLDERS, STAFF_ROLES, accessOf, can, rolesWith } from './access.rules'
import type { Access } from './access.rules'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const holders = (access: Access) => rolesWith(access).sort()

const only = (...roles: UserRole[]) => roles.sort()

describe('the TECH-RBAC-001 matrix', () => {
  it('gives clients nothing and administrators everything', () => {
    expect(accessOf(UserRole.Client)).toEqual([])
    expect(accessOf('SOMETHING_ELSE')).toEqual([])
    expect(accessOf(null)).toEqual([])
    expect([...accessOf(UserRole.Admin)]).toEqual([...ACCESS])
  })

  it('shows net cost, margin and supplier payments to administration and finance only', () => {
    expect(holders('money')).toEqual(only(UserRole.Admin, UserRole.Finance))
  })

  it('shows turnover by operator to administration, finance and product only', () => {
    expect(holders('analytics.operators')).toEqual(only(UserRole.Admin, UserRole.Finance, UserRole.Product))
  })

  it('opens the team section to administration and finance only', () => {
    expect(holders('team')).toEqual(only(UserRole.Admin, UserRole.Finance))
  })

  it('lets only administrators and the marketing director publish', () => {
    expect(holders('site.publish')).toEqual(only(UserRole.Admin, UserRole.MarketingLead))
  })

  it('opens every passport scan to administrators and operations only', () => {
    expect(holders('passports.all')).toEqual(only(UserRole.Admin, UserRole.Operations))
    expect(holders('passports.log')).toEqual(only(UserRole.Admin))
  })

  it('lets administration, finance and operations refund an eSIM', () => {
    expect(holders('esim.refund')).toEqual(only(UserRole.Admin, UserRole.Finance, UserRole.Operations))
  })

  it('keeps a sales manager to their own leads, orders and dialogs', () => {
    for (const access of ['leads.all', 'orders.all', 'messages.all', 'analytics.all', 'leads.assign', 'site', 'operators', 'esim'] as const) {
      expect(can(UserRole.Agent, access)).toBe(false)
    }
  })

  it('keeps marketing away from leads, orders and dialogs', () => {
    for (const role of [UserRole.Marketing, UserRole.MarketingLead]) {
      for (const access of ['work', 'leads', 'orders', 'messages', 'esim', 'operators', 'team', 'money'] as const) {
        expect(can(role, access)).toBe(false)
      }
    }
  })

  it('never grants a wider permission without the section it belongs to', () => {
    for (const role of Object.values(UserRole)) {
      for (const access of accessOf(role)) {
        const section = access.split('.')[0] as Access

        if ((ACCESS as readonly string[]).includes(section)) expect([role, access, can(role, section)]).toEqual([role, access, true])
      }
    }
  })

  it('counts every role but client and freelancer as staff', () => {
    expect([...STAFF_ROLES].sort()).toEqual(Object.values(UserRole).filter(role => role !== UserRole.Client && role !== UserRole.Freelancer).sort())
    expect(LEAD_HOLDERS.sort()).toEqual(only(UserRole.Admin, UserRole.Finance, UserRole.Manager, UserRole.Agent))
  })
})
