import { ForbiddenException, Injectable } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import type { CanActivate, ExecutionContext } from '@nestjs/common'
import { ACCESS_KEY, ROLES_KEY } from '~/modules/auth/decorators'
import { can } from '~/modules/auth/rules/access.rules'
import type { Access } from '~/modules/auth/rules/access.rules'
import type { IAccessTokenClaims, UserRole } from '~/modules/auth/contracts/auth'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const targets = [context.getHandler(), context.getClass()]
    const required = this.reflector.getAllAndOverride<UserRole[] | undefined>(ROLES_KEY, targets)
    const access = this.reflector.getAllAndOverride<Access | undefined>(ACCESS_KEY, targets)

    if (!required?.length && !access) return true

    const { user } = context.switchToHttp().getRequest<{ user?: IAccessTokenClaims }>()

    if (!user || (required?.length && !required.includes(user.role)) || (access && !can(user.role, access))) {
      throw new ForbiddenException('Your account does not have access to this')
    }

    return true
  }
}
