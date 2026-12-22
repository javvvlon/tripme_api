import { Controller, HttpCode, Post, Query, Sse, UnauthorizedException, UseGuards } from '@nestjs/common'
import { filter, from, interval, map, merge, mergeMap, of, take, takeUntil } from 'rxjs'
import type { Observable } from 'rxjs'
import { AuthGuard } from '~/modules/auth/guards/auth.guard'
import { CurrentUser } from '~/modules/auth/decorators'
import { TokenService } from '~/modules/auth/services/token.service'
import { UserRole } from '~/modules/auth/contracts/auth'
import { UserRepository } from '~/modules/auth/repositories/user.repository'
import { AccessHub } from '~/modules/auth/services/access.hub'
import { can } from '~/modules/auth/rules/access.rules'
import { viewerOf } from '~/modules/leads/lead.access'
import { MessagesHub } from './messages.hub'
import { SupplierPrivacyService } from '~/modules/suppliers/privacy/supplier-privacy.service'
import { MessagesService } from './messages.service'
import type { HubEvent } from './messages.hub'
import type { IAccessTokenClaims } from '~/modules/auth/contracts/auth'

const HEARTBEAT_MS = 25000

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Controller('messages')
export class MessagesStreamController {
  constructor(
    private readonly tokens: TokenService,
    private readonly hub: MessagesHub,
    private readonly messages: MessagesService,
    private readonly privacy: SupplierPrivacyService,
    private readonly users: UserRepository,
    private readonly access: AccessHub,
  ) {}

  @Post('stream-ticket')
  @HttpCode(200)
  @UseGuards(AuthGuard)
  async ticket(@CurrentUser() claims: IAccessTokenClaims) {
    return { ticket: await this.tokens.issueStreamTicket(claims) }
  }

  @Sse('stream')
  async stream(@Query('ticket') ticket?: string): Promise<Observable<MessageEvent>> {
    const held = ticket ? await this.tokens.verifyStreamTicket(ticket) : null
    const standing = held ? await this.users.standing(held.sub) : null

    if (!held || !standing) throw new UnauthorizedException('The stream ticket is invalid or has expired')

    const claims: IAccessTokenClaims = { ...held, role: standing.role }

    const relevant = this.relevance(claims)

    const events = this.hub.events.pipe(
      mergeMap(event => from(relevant(event)).pipe(filter(Boolean), map(() => event))),
      map(event => ({ data: claims.role === UserRole.Client ? this.privacy.privacy().scrubField(event, 'quote') : event }) as MessageEvent),
    )

    const heartbeat = interval(HEARTBEAT_MS).pipe(map(() => ({ data: { type: 'ping' } }) as MessageEvent))

    return merge(of({ data: { type: 'ready' } } as MessageEvent), events, heartbeat).pipe(takeUntil(this.closing(claims)))
  }

  private closing(claims: IAccessTokenClaims): Observable<unknown> {
    const lapsed = interval(HEARTBEAT_MS).pipe(
      mergeMap(() => from(this.users.standing(claims.sub).then(standing => standing?.role !== claims.role, () => false))),
      filter(Boolean),
      take(1),
    )

    return merge(this.access.of(claims.sub), lapsed)
  }

  private relevance(claims: IAccessTokenClaims): (event: HubEvent) => Promise<boolean> {
    if (claims.role === UserRole.Client) {
      return async event => event.clientId === claims.sub && !(event.type === 'read' && event.side === 'staff')
    }

    if (!can(claims.role, 'messages')) return async () => false

    const viewer = viewerOf(claims)

    if (can(viewer.role, 'messages.all')) return async event => !(event.type === 'read' && event.side === 'client')

    const known = new Map<string, Promise<boolean>>()

    return async (event) => {
      if (event.type === 'read' && event.side === 'client') return false

      if (!known.has(event.clientId)) known.set(event.clientId, this.messages.canStaffSee(viewer, event.clientId))

      return known.get(event.clientId)!
    }
  }
}
