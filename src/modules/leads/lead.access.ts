import { UserRole } from '~/modules/auth/contracts/auth'
import type { IAccessTokenClaims } from '~/modules/auth/contracts/auth'
import { can } from '~/modules/auth/rules/access.rules'
import type { IRights } from '~/modules/auth/rules/access.rules'
import { LeadStatus } from './lead.entity'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export interface IViewer extends IRights {
  id: string
}

export const QUEUE_STATUSES: string[] = [LeadStatus.New, LeadStatus.InProgress, LeadStatus.QuoteSent]

export const viewerOf = (claims: IAccessTokenClaims): IViewer => ({ id: claims.sub, role: claims.role, extraAccess: claims.extraAccess })

export const seesAllLeads = (viewer: IViewer): boolean => can(viewer, 'leads.all')

export const seesAllOrders = (viewer: IViewer): boolean => can(viewer, 'orders.all')

export const seesMoney = (viewer: IViewer): boolean => can(viewer, 'money')

export const canSeeLead = (viewer: IViewer, lead: { managerId: string | null, status: string }): boolean =>
  seesAllLeads(viewer)
  || lead.managerId === viewer.id
  || (lead.managerId === null && QUEUE_STATUSES.includes(lead.status))

export const canSeeOrder = (
  viewer: IViewer,
  order: { managerId: string | null },
  lead: { managerId: string | null } | null,
): boolean =>
  seesAllOrders(viewer)
  || order.managerId === viewer.id
  || (order.managerId === null && lead?.managerId === viewer.id)

export const customerIdOf = (claims?: { sub: string, role: string } | null): string | null =>
  claims?.role === UserRole.Client ? claims.sub : null
