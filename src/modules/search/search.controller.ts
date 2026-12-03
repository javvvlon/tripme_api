import { Controller, Get, Param, Query, Sse } from '@nestjs/common'
import { map } from 'rxjs'
import type { MessageEvent } from '@nestjs/common'
import type { Observable } from 'rxjs'
import { SearchService } from './search.service'
import { SoonestCache } from './soonest.cache'
import { ShowcaseService } from './showcase.service'
import type { IShowcaseQuery } from './showcase.service'
import { toCriteria, toSoonestCriteria } from './search.query'
import { buildFacets } from './facets'
import { earliestDeparture } from './hot'
import type { SearchQueryDto } from './search.query'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Controller('search')
export class SearchController {
  constructor(
    private readonly search: SearchService,
    private readonly soonestCache: SoonestCache,
    private readonly showcase: ShowcaseService,
  ) {}

  @Get('soonest')
  async soonest(@Query() query: SearchQueryDto): Promise<unknown> {
    const criteria = toSoonestCriteria(query, earliestDeparture())

    return this.soonestCache.through(criteria, () => this.search.soonest(criteria))
  }

  @Get('hotels')
  hotels(@Query('from') from = '', @Query('to') to = '', @Query('q') q = ''): Promise<unknown> {
    return this.search.hotels(String(from), String(to), String(q).slice(0, 80))
  }

  @Get('routes')
  routes(): Promise<unknown> {
    return this.showcase.routeList()
  }

  @Get('routes/:from/:to')
  route(@Param('from') from: string, @Param('to') to: string): Promise<unknown> {
    return this.showcase.routePage(from, to)
  }

  @Sse('showcase/stream')
  showcaseStream(@Query() query: IShowcaseQuery): Observable<MessageEvent> {
    return this.showcase.stream(query).pipe(map(event => ({ data: event })))
  }

  @Sse('offers/stream')
  stream(@Query() query: SearchQueryDto): Observable<MessageEvent> {
    const criteria = toCriteria(query)

    return this.search.stream(criteria).pipe(map(event => ({ data: event })))
  }

  @Get('offer/details')
  async offerDetails(@Query() query: SearchQueryDto): Promise<unknown> {
    return this.search.offerDetails(query)
  }

  @Get('offer')
  async offer(@Query() query: SearchQueryDto): Promise<unknown> {
    return this.search.offer(query)
  }

  @Get('offers')
  async offers(@Query() query: SearchQueryDto, @Query('page') page?: string): Promise<unknown> {
    const criteria = toCriteria(query)
    const pageNumber = Math.max(1, Math.min(Number(page) || 1, 20))

    const result = await this.search.fetchPage(criteria, pageNumber)

    return {
      criteria,
      page: result.page,
      hasMore: result.hasMore,
      appliedLocally: result.appliedLocally,
      statuses: result.statuses,
      total: result.offers.length,
      items: result.offers.map(o => o.toObject()),
      facets: buildFacets(result.offers, 100),
    }
  }
}
