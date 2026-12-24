import { Model } from '~/shared/helpers/model'
import { AGENT_ROLES, UserRole } from '~/modules/auth/contracts/auth'
import { accessOf, can } from '~/modules/auth/rules/access.rules'
import type { ExtraAccess } from '~/modules/auth/rules/access.rules'
import type { IUserRaw } from '~/modules/auth/contracts/auth'
import type { UserEntity } from '~/modules/auth/entities'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export interface IUser {
  id: string
  email: string
  passwordHash?: string
  firstName: string
  lastName: string
  phoneNumber: string
  role: UserRole
  extraAccess: ExtraAccess[]
  isVerified: boolean
  phoneVerified: boolean
  deleted: boolean
  archived: boolean
}

export class User extends Model<IUser> {
  protected static override mapRaw(raw: UserEntity): IUser {
    return {
      id: raw.id,
      email: raw.email ?? '',
      passwordHash: raw.passwordHash ?? undefined,
      firstName: raw.firstName,
      lastName: raw.lastName,
      phoneNumber: raw.phoneNumber,
      role: raw.role,
      extraAccess: raw.extraAccess ?? [],
      isVerified: raw.isVerified,
      phoneVerified: Boolean(raw.phoneVerifiedAt),
      deleted: Boolean(raw.deletedAt),
      archived: Boolean(raw.archivedAt),
    }
  }

  public isAgent(): boolean {
    return AGENT_ROLES.includes(this.get('role'))
  }

  public canSeeAllClients(): boolean {
    return can({ role: this.get('role') }, 'leads.all')
  }

  public toPublic(): IUserRaw {
    return {
      id: this.get('id'),
      email: this.get('email'),
      first_name: this.get('firstName'),
      last_name: this.get('lastName'),
      phone_number: this.get('phoneNumber'),
      role: this.get('role'),
      is_verified: this.get('isVerified'),
      phone_verified: this.get('phoneVerified'),
      has_password: Boolean(this.get('passwordHash')),
      ...(this.get('role') === UserRole.Client ? {} : { access: accessOf({ role: this.get('role'), extraAccess: this.get('extraAccess') }) }),
    }
  }
}
