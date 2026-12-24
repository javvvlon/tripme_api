import { describe, expect, it } from 'vitest'
import { UserRole } from '~/modules/auth/contracts/auth'
import { ACCESS, LEAD_HOLDERS, STAFF_ROLES, accessOf, can, extrasFor, extrasOf, rolesWith } from './access.rules'
import type { Access, ExtraAccess } from './access.rules'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const holders = (access: Access) => rolesWith(access).sort()

const only = (...roles: UserRole[]) => roles.sort()

describe('the TECH-RBAC-001 matrix', () => {
  it('gives clients nothing and administrators everything', () => {
    expect(accessOf({ role: UserRole.Client })).toEqual([])
    expect(accessOf({ role: 'SOMETHING_ELSE' as UserRole })).toEqual([])
    expect(can(null, 'work')).toBe(false)
    expect(accessOf({ role: UserRole.Admin })).toEqual([...ACCESS])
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
      expect(can({ role: UserRole.Agent }, access)).toBe(false)
    }
  })

  it('keeps marketing away from leads, orders and dialogs', () => {
    for (const role of [UserRole.Marketing, UserRole.MarketingLead]) {
      for (const access of ['work', 'leads', 'orders', 'messages', 'esim', 'operators', 'team', 'money'] as const) {
        expect(can({ role }, access)).toBe(false)
      }
    }
  })

  it('never grants a wider permission without the section it belongs to', () => {
    for (const role of Object.values(UserRole)) {
      for (const access of accessOf({ role })) {
        const section = access.split('.')[0] as Access

        if ((ACCESS as readonly string[]).includes(section)) expect([role, access, can({ role }, section)]).toEqual([role, access, true])
      }
    }
  })

  it('counts every role but client and freelancer as staff', () => {
    expect([...STAFF_ROLES].sort()).toEqual(Object.values(UserRole).filter(role => role !== UserRole.Client && role !== UserRole.Freelancer).sort())
    expect(LEAD_HOLDERS.sort()).toEqual(only(UserRole.Admin, UserRole.Finance, UserRole.Manager, UserRole.Agent))
  })
})

describe('extra rights', () => {
  const everyExtra = [...new Set(STAFF_ROLES.flatMap(extrasFor))]

  it('lets the head of sales create advertising without any other marketing right', () => {
    const plain = { role: UserRole.Manager }
    const advertiser = { ...plain, extraAccess: ['marketing.edit'] as ExtraAccess[] }

    expect(can(plain, 'marketing.edit')).toBe(false)
    expect(can(advertiser, 'marketing.edit')).toBe(true)
    expect(can(advertiser, 'marketing.settings')).toBe(false)
    expect(can(advertiser, 'site')).toBe(false)
  })

  it('opens the section together with the right', () => {
    const operations = { role: UserRole.Operations, extraAccess: ['marketing.edit', 'site.publish'] as ExtraAccess[] }

    expect(accessOf(operations)).toEqual(expect.arrayContaining(['marketing', 'marketing.edit', 'site', 'site.publish']))
  })

  it.each(STAFF_ROLES)('never touches leads, orders, dialogs, money or the team: %s', (role) => {
    const before = accessOf({ role })
    const added = accessOf({ role, extraAccess: everyExtra }).filter(access => !before.includes(access))

    expect(added.filter(access => /^(work|leads|orders|messages|money|team|analytics|operators|suppliers|passports\.log)/.test(access))).toEqual([])
  })

  it('offers only what the role does not have yet, and passport scans only to those who see every order', () => {
    expect(extrasFor(UserRole.Admin)).toEqual([])
    expect(extrasFor(UserRole.Manager)).toEqual(['marketing.edit', 'marketing.settings', 'site', 'site.publish', 'esim.refund', 'passports.all'])
    expect(extrasFor(UserRole.Agent)).not.toContain('passports.all')
    expect(extrasFor(UserRole.Marketing)).toEqual(['marketing.settings', 'site.publish', 'esim.issue', 'esim.refund', 'tasks.all', 'notes.manage'])
  })

  it('gives nothing to clients and freelancers, even when something is stored', () => {
    for (const role of [UserRole.Client, UserRole.Freelancer]) {
      expect(extrasFor(role)).toEqual([])
      expect(can({ role, extraAccess: everyExtra }, 'site.publish')).toBe(false)
    }
  })

  it('ignores a stored value it does not know or the role cannot use', () => {
    const stored = ['money', 'leads.edit', 'passports.all', 'nonsense'] as unknown as ExtraAccess[]

    expect(extrasOf({ role: UserRole.Agent, extraAccess: stored })).toEqual([])
    expect(accessOf({ role: UserRole.Agent, extraAccess: stored })).toEqual(accessOf({ role: UserRole.Agent }))
  })
})
