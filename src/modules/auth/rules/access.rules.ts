import { UserRole } from '~/modules/auth/contracts/auth'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export const ACCESS = [
  'work',
  'analytics', 'analytics.all', 'analytics.operators', 'analytics.sales', 'analytics.channels', 'analytics.rejections',
  'leads', 'leads.edit', 'leads.all', 'leads.assign',
  'orders', 'orders.edit', 'orders.all',
  'money',
  'passports.all', 'passports.log',
  'messages', 'messages.all',
  'esim', 'esim.issue', 'esim.refund',
  'site', 'site.publish',
  'marketing', 'marketing.edit', 'marketing.settings',
  'ai',
  'operators', 'operators.edit', 'suppliers.names',
  'team',
  'tasks', 'tasks.all',
  'notes', 'notes.manage',
] as const

export type Access = typeof ACCESS[number]

const SALES: Access[] = [
  'work',
  'analytics', 'analytics.sales', 'analytics.channels', 'analytics.rejections',
  'leads', 'leads.edit',
  'orders', 'orders.edit',
  'messages',
  'marketing',
  'ai',
  'suppliers.names',
  'tasks', 'notes',
]

const MATRIX: Record<UserRole, readonly Access[]> = {
  [UserRole.Client]: [],
  [UserRole.Freelancer]: ['analytics', 'analytics.sales', 'analytics.channels', 'analytics.rejections'],
  [UserRole.Admin]: ACCESS,
  [UserRole.Finance]: ACCESS.filter(item => !['site.publish', 'passports.all', 'passports.log', 'tasks.all'].includes(item)),
  [UserRole.Product]: [
    'work',
    'analytics', 'analytics.all', 'analytics.operators', 'analytics.rejections',
    'leads', 'leads.all',
    'esim',
    'marketing',
    'ai',
    'operators', 'operators.edit', 'suppliers.names',
    'tasks', 'notes',
  ],
  [UserRole.Manager]: [...SALES, 'analytics.all', 'leads.all', 'leads.assign', 'orders.all', 'messages.all', 'esim', 'esim.issue', 'tasks.all', 'notes.manage'],
  [UserRole.Agent]: SALES,
  [UserRole.MarketingLead]: [
    'analytics', 'analytics.all', 'analytics.channels',
    'site', 'site.publish',
    'marketing', 'marketing.edit', 'marketing.settings',
    'ai',
    'suppliers.names',
    'tasks', 'notes',
  ],
  [UserRole.Marketing]: [
    'analytics', 'analytics.all', 'analytics.channels',
    'site',
    'marketing', 'marketing.edit',
    'ai',
    'suppliers.names',
    'tasks', 'notes',
  ],
  [UserRole.Operations]: [
    'work',
    'leads', 'leads.all',
    'orders', 'orders.edit', 'orders.all',
    'passports.all',
    'messages',
    'esim', 'esim.issue', 'esim.refund',
    'suppliers.names',
    'tasks', 'notes',
  ],
}

export const accessOf = (role: UserRole | string | null | undefined): readonly Access[] => MATRIX[role as UserRole] ?? []

export const can = (role: UserRole | string | null | undefined, access: Access): boolean => accessOf(role).includes(access)

export const rolesWith = (access: Access): UserRole[] => Object.values(UserRole).filter(role => can(role, access))

export const STAFF_ROLES: UserRole[] = [
  UserRole.Admin,
  UserRole.Finance,
  UserRole.Product,
  UserRole.Manager,
  UserRole.Agent,
  UserRole.MarketingLead,
  UserRole.Marketing,
  UserRole.Operations,
]

export const LEAD_HOLDERS: UserRole[] = rolesWith('leads.edit')
