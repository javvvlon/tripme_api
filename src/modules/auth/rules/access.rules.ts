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

/**
 * Rights an administrator may add to one person on top of their role. Only self-contained sections are
 * here: leads, orders, dialogs, money and the team belong to roles alone, so an extra right can never
 * turn «read only» into «edit everything».
 */
const EXTRAS = {
  'marketing.edit': { adds: ['marketing', 'marketing.edit'] },
  'marketing.settings': { adds: ['marketing', 'marketing.settings'] },
  'site': { adds: ['site'] },
  'site.publish': { adds: ['site', 'site.publish'] },
  'esim.issue': { adds: ['esim', 'esim.issue'] },
  'esim.refund': { adds: ['esim', 'esim.refund'] },
  'passports.all': { adds: ['passports.all'], needs: 'orders.all' },
  'tasks.all': { adds: ['tasks.all'] },
  'notes.manage': { adds: ['notes.manage'] },
} as const satisfies Partial<Record<Access, { adds: readonly Access[], needs?: Access }>>

export type ExtraAccess = keyof typeof EXTRAS

export interface IRights {
  role: UserRole
  extraAccess?: readonly ExtraAccess[] | null
}

const roleHas = (role: UserRole, access: Access): boolean => MATRIX[role]?.includes(access) ?? false

export const extrasFor = (role: UserRole): ExtraAccess[] => !STAFF_ROLES.includes(role)
  ? []
  : (Object.keys(EXTRAS) as ExtraAccess[]).filter((extra) => {
      const { needs } = EXTRAS[extra] as { needs?: Access }

      return !roleHas(role, extra) && (!needs || roleHas(role, needs))
    })

export const extrasOf = (who: IRights): ExtraAccess[] => extrasFor(who.role).filter(extra => who.extraAccess?.includes(extra))

export const can = (who: IRights | null | undefined, access: Access): boolean => Boolean(who)
  && (roleHas(who!.role, access) || extrasOf(who!).some(extra => (EXTRAS[extra].adds as readonly Access[]).includes(access)))

export const accessOf = (who: IRights): Access[] => ACCESS.filter(access => can(who, access))

export const rolesWith = (access: Access): UserRole[] => Object.values(UserRole).filter(role => roleHas(role, access))

export const LEAD_HOLDERS: UserRole[] = rolesWith('leads.edit')
