import { randomInt } from 'node:crypto'
import { UserRole } from '~/modules/auth/contracts/auth'
import { STAFF_ROLES, can } from '~/modules/auth/rules/access.rules'
import type { IPhoneMatch } from '~/modules/auth/rules/phone-login.rules'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export const TEAM_ROLES: UserRole[] = STAFF_ROLES

export const DELETED_STAFF = { firstName: 'Удалённый', lastName: 'сотрудник' }

const PASSWORD_ALPHABET = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789'

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function canManage(actor: UserRole, target: UserRole): boolean {
  return can({ role: actor }, 'team') && TEAM_ROLES.includes(target) && (target !== UserRole.Admin || actor === UserRole.Admin)
}

export function temporaryPassword(pick: (max: number) => number = randomInt): string {
  const chars = Array.from({ length: 12 }, () => PASSWORD_ALPHABET[pick(PASSWORD_ALPHABET.length)])

  return [chars.slice(0, 4), chars.slice(4, 8), chars.slice(8)].map(group => group.join('')).join('-')
}

export const isEmail = (value: string): boolean => EMAIL.test(value)

export const phoneTakenByOther = (holders: Pick<IPhoneMatch, 'id'>[], selfId: string | null): boolean =>
  holders.some(holder => holder.id !== selfId)
