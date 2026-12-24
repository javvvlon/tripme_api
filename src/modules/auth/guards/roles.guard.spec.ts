import { ForbiddenException } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { describe, expect, it } from 'vitest'
import { Can, Roles } from '~/modules/auth/decorators'
import { UserRole } from '~/modules/auth/contracts/auth'
import type { ExtraAccess } from '~/modules/auth/rules/access.rules'
import { RolesGuard } from './roles.guard'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Can('orders')
class Orders {
  read() {}

  @Can('money')
  reverse() {}
}

@Roles(UserRole.Client)
class Account {
  read() {}
}

@Can('marketing')
class Adverts {
  read() {}

  @Can('marketing.edit')
  create() {}
}

class Open {
  read() {}
}

const guard = new RolesGuard(new Reflector())

const pass = (target: new () => object, method: string, role?: UserRole, extraAccess?: ExtraAccess[]) => guard.canActivate({
  getHandler: () => (target.prototype as Record<string, unknown>)[method],
  getClass: () => target,
  switchToHttp: () => ({ getRequest: () => ({ user: role ? { sub: 'u', role, extraAccess } : undefined }) }),
} as never)

describe('RolesGuard', () => {
  it('checks the permission of the section', () => {
    expect(pass(Orders, 'read', UserRole.Agent)).toBe(true)
    expect(() => pass(Orders, 'read', UserRole.Marketing)).toThrow(ForbiddenException)
    expect(() => pass(Orders, 'read', UserRole.Client)).toThrow(ForbiddenException)
    expect(() => pass(Orders, 'read')).toThrow(ForbiddenException)
  })

  it('lets a route ask for more than its section', () => {
    expect(pass(Orders, 'reverse', UserRole.Finance)).toBe(true)
    expect(() => pass(Orders, 'reverse', UserRole.Agent)).toThrow(ForbiddenException)
    expect(() => pass(Orders, 'reverse', UserRole.Manager)).toThrow(ForbiddenException)
  })

  it('lets a person in with an extra right their role does not have', () => {
    expect(() => pass(Adverts, 'create', UserRole.Manager)).toThrow(ForbiddenException)
    expect(pass(Adverts, 'create', UserRole.Manager, ['marketing.edit'])).toBe(true)
    expect(pass(Adverts, 'read', UserRole.Operations, ['marketing.edit'])).toBe(true)
    expect(() => pass(Adverts, 'read', UserRole.Client, ['marketing.edit'])).toThrow(ForbiddenException)
  })

  it('keeps client routes for clients and open routes open', () => {
    expect(pass(Account, 'read', UserRole.Client)).toBe(true)
    expect(() => pass(Account, 'read', UserRole.Admin)).toThrow(ForbiddenException)
    expect(pass(Open, 'read')).toBe(true)
  })
})
