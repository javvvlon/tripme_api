import { Injectable, UnauthorizedException } from '@nestjs/common'
import type { CanActivate, ExecutionContext } from '@nestjs/common'
import { TokenService } from '~/modules/auth/services/token.service'
import { UserRepository } from '~/modules/auth/repositories/user.repository'
import type { IAccessTokenClaims } from '~/modules/auth/contracts/auth'
import type { IRequestContext } from '~/modules/auth/services/auth.service'
import type { Request } from 'express'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export function clientIp(request: Request): string {
  const forwarded = request.headers['x-forwarded-for']
  const chain = (Array.isArray(forwarded) ? forwarded.join(',') : forwarded ?? '').split(',').map(part => part.trim()).filter(Boolean)

  return chain.at(-1) || request.ip || 'unknown'
}

export function requestContext(request: Request): IRequestContext {
  return {
    userAgent: request.headers['user-agent']?.slice(0, 300),
    ip: request.ip,
  }
}

export function bearerToken(request: Request): string | null {
  const header = request.headers.authorization

  if (!header?.startsWith('Bearer ')) return null

  return header.slice('Bearer '.length).trim() || null
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly tokens: TokenService,
    private readonly users: UserRepository,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request & { user?: IAccessTokenClaims }>()
    const token = bearerToken(request)

    if (!token) throw new UnauthorizedException('Authentication required')

    const claims = await this.tokens.verifyAccess(token)

    if (!claims) throw new UnauthorizedException('Session expired')

    const standing = await this.users.standing(claims.sub)

    if (!standing) throw new UnauthorizedException('Session expired')

    request.user = { ...claims, role: standing.role }

    return true
  }
}
