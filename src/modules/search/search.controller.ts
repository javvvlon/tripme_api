import { Controller, Get, Param, Query, Req, Sse, UseGuards } from '@nestjs/common'
import { map } from 'rxjs'
import type { MessageEvent } from '@nestjs/common'
import type { Observable } from 'rxjs'
import type { Request } from 'express'
import { OptionalAuthGuard } from '~/modules/auth/guards/optional-auth.guard'
import { TokenService } from '~/modules/auth/services/token.service'
import { UserRepository } from '~/modules/auth/repositories/user.repository'
import type { IAccessTokenClaims } from '~/modules/auth/contracts/auth'
import { isStaffRole, SupplierPrivacyService } from '~/modules/suppliers/privacy/supplier-privacy.service'
import { SearchService } from './search.service'
import { SoonestCache } from './soonest.cache'
import { ShowcaseService } from './showcase.service'
import type { IShowcaseQuery } from './showcase.service'
import { toCriteria, toSoonestCriteria } from './search.query'
import { buildFacets } from './facets'
import { earliestDeparture } from './hot'
import type { SearchQueryDto } from './search.query'

type ViewerRequest = Request & { user?: IAccessTokenClaims }

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Controller('search')
export class SearchController {
  constructor(
    private readonly search: SearchService,
    private readonly soonestCache: SoonestCache,
    private readonly showcase: ShowcaseService,
    private readonly privacy: SupplierPrivacyService,
    private readonly tokens: TokenService,
    private readonly users: UserRepository,
  ) {}

  @Get('soonest')
  @UseGuards(OptionalAuthGuard)
  async soonest(@Query() query: SearchQueryDto, @Req() request: ViewerRequest): Promise<unknown> {
    const staff = isStaffRole(request.user?.role)
    const criteria = toSoonestCriteria(this.inbound(query, staff), earliestDeparture())

    return this.privacy.forViewer(await this.soonestCache.through(criteria, () => this.search.soonest(criteria)), staff)
  }

  @Get('hotels')
  hotels(@Query('from') from = '', @Query('to') to = '', @Query('q') q = '') {
    return this.search.hotels(String(from), String(to), String(q).slice(0, 80))
  }

  @Get('routes')
  async routes(): Promise<unknown> {
    return this.privacy.forViewer(await this.showcase.routeList(), false)
  }

  @Get('routes/:from/:to')
  async route(@Param('from') from: string, @Param('to') to: string): Promise<unknown> {
    return this.privacy.forViewer(await this.showcase.routePage(from, to), false)
  }

  @Sse('showcase/stream')
  showcaseStream(@Query() query: IShowcaseQuery): Observable<MessageEvent> {
    return this.showcase.stream(query).pipe(map(event => ({ data: this.privacy.forViewer(event, false) })))
  }

  @Sse('offers/stream')
  async stream(@Query() query: SearchQueryDto, @Query('ticket') ticket?: string): Promise<Observable<MessageEvent>> {
    const staff = await this.staffTicket(ticket)
    const criteria = toCriteria(this.inbound(query, staff))

    return this.search.stream(criteria).pipe(map(event => ({ data: this.privacy.forViewer(event, staff) })))
  }

  @Get('offer/details')
  @UseGuards(OptionalAuthGuard)
  async offerDetails(@Query() query: SearchQueryDto, @Req() request: ViewerRequest): Promise<unknown> {
    const staff = isStaffRole(request.user?.role)

    return this.privacy.forViewer(await this.search.offerDetails(this.inbound(query, staff)), staff)
  }

  @Get('offer')
  @UseGuards(OptionalAuthGuard)
  async offer(@Query() query: SearchQueryDto, @Req() request: ViewerRequest): Promise<unknown> {
    const staff = isStaffRole(request.user?.role)

    return this.privacy.forViewer(await this.search.offer(this.inbound(query, staff)), staff)
  }

  @Get('offers')
  @UseGuards(OptionalAuthGuard)
  async offers(@Query() query: SearchQueryDto, @Req() request: ViewerRequest, @Query('page') page?: string): Promise<unknown> {
    const staff = isStaffRole(request.user?.role)
    const criteria = toCriteria(this.inbound(query, staff))
    const pageNumber = Math.max(1, Math.min(Number(page) || 1, 20))

    const result = await this.search.fetchPage(criteria, pageNumber)

    return this.privacy.forViewer({
      criteria,
      page: result.page,
      hasMore: result.hasMore,
      appliedLocally: result.appliedLocally,
      statuses: result.statuses,
      total: result.offers.length,
      items: result.offers.map(o => o.toObject()),
      facets: buildFacets(result.offers, 100),
    }, staff)
  }

  private inbound(query: SearchQueryDto, staff: boolean): SearchQueryDto {
    const privacy = this.privacy.privacy()

    return {
      ...query,
      id: privacy.realOfferId(query.id),
      suppliers: staff ? privacy.realSupplierList(query.suppliers) : undefined,
    }
  }

  private async staffTicket(ticket: string | undefined): Promise<boolean> {
    const claims = ticket ? await this.tokens.verifyStreamTicket(ticket) : null

    if (!claims || !isStaffRole(claims.role)) return false

    return isStaffRole((await this.users.standing(claims.sub))?.role)
  }
}
