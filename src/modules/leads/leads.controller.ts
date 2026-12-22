import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common'
import { AuthGuard, clientIp, requestContext } from '~/modules/auth/guards/auth.guard'
import { OptionalAuthGuard } from '~/modules/auth/guards/optional-auth.guard'
import { RolesGuard } from '~/modules/auth/guards/roles.guard'
import { Can, CurrentUser } from '~/modules/auth/decorators'
import type { IAccessTokenClaims } from '~/modules/auth/contracts/auth'
import { LEAD_STATUSES, LeadSource } from './lead.entity'
import { LeadsService } from './leads.service'
import { viewerOf } from './lead.access'
import type { ILeadInput, ILeadPatch } from './leads.service'
import { pageRequest } from '~/shared/helpers/pagination'
import { LeadSearchService } from './ai/lead-search.service'
import { SiteRequestService } from './site-request.service'
import type { ISiteRequestInput } from './site-request.service'
import type { Request } from 'express'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Controller('leads')
export class LeadsController {
  constructor(private readonly requests: SiteRequestService) {}

  @Post()
  @HttpCode(201)
  @UseGuards(OptionalAuthGuard)
  submit(@Body() body: ISiteRequestInput, @Req() request: Request, @CurrentUser() claims?: IAccessTokenClaims) {
    return this.requests.submit(body, { claims, context: requestContext(request), ip: clientIp(request) })
  }
}

@Controller('cms/leads')
@UseGuards(AuthGuard, RolesGuard)
@Can('leads')
export class LeadsAdminController {
  constructor(
    private readonly leads: LeadsService,
    private readonly assistant: LeadSearchService,
  ) {}

  @Get('statuses')
  statuses() {
    return { items: LEAD_STATUSES }
  }

  @Get('staff')
  staff() {
    return this.leads.staff()
  }

  @Get()
  list(
    @CurrentUser() claims: IAccessTokenClaims,
    @Query('status') status?: string,
    @Query('q') q?: string,
    @Query('sort') sort?: string,
    @Query('dir') dir?: string,
    @Query('manager') manager?: string,
    @Query('page') page?: string,
    @Query('per_page') perPage?: string,
    @Query('archived') archived?: string,
  ) {
    const query = { status, q, sort, dir, manager, archived }
    const viewer = viewerOf(claims)
    const request = pageRequest(page, perPage)

    return request ? this.leads.page(query, request, viewer) : this.leads.list(query, viewer)
  }

  @Get(':id')
  one(@Param('id') id: string, @CurrentUser() claims: IAccessTokenClaims) {
    return this.leads.one(id, viewerOf(claims))
  }

  @Get(':id/related')
  related(@Param('id') id: string, @CurrentUser() claims: IAccessTokenClaims) {
    return this.leads.related(id, viewerOf(claims))
  }

  @Get(':id/history')
  history(@Param('id') id: string, @CurrentUser() claims: IAccessTokenClaims) {
    return this.leads.history(id, viewerOf(claims))
  }

  @Post()
  @Can('leads.edit')
  @HttpCode(201)
  create(@Body() body: ILeadInput, @CurrentUser() claims: IAccessTokenClaims) {
    return this.leads.submit(body, LeadSource.Manual, null, claims.sub)
  }

  @Post(':id/take')
  @Can('leads.edit')
  @HttpCode(200)
  take(@Param('id') id: string, @CurrentUser() claims: IAccessTokenClaims) {
    return this.leads.take(id, viewerOf(claims))
  }

  @Post(':id/new-request')
  @Can('leads.edit')
  @HttpCode(201)
  newRequest(@Param('id') id: string, @CurrentUser() claims: IAccessTokenClaims) {
    return this.leads.newRequest(id, viewerOf(claims))
  }

  @Patch(':id')
  @Can('leads.edit')
  patch(@Param('id') id: string, @Body() body: ILeadPatch, @CurrentUser() claims: IAccessTokenClaims) {
    return this.leads.patch(id, body, viewerOf(claims))
  }

  @Post(':id/ai-search')
  @Can('leads.edit')
  @HttpCode(200)
  aiSearch(@Param('id') id: string, @Body() body: { locale?: string } | undefined, @CurrentUser() claims: IAccessTokenClaims) {
    return this.assistant.plan(id, viewerOf(claims), typeof body?.locale === 'string' ? body.locale : 'ru')
  }

  @Post(':id/archive')
  @Can('leads.edit')
  @HttpCode(200)
  archive(@Param('id') id: string, @CurrentUser() claims: IAccessTokenClaims) {
    return this.leads.archive(id, viewerOf(claims))
  }

  @Post(':id/restore')
  @Can('leads.edit')
  @HttpCode(200)
  restore(@Param('id') id: string, @CurrentUser() claims: IAccessTokenClaims) {
    return this.leads.restore(id, viewerOf(claims))
  }

  @Delete(':id')
  @Can('leads.edit')
  @HttpCode(204)
  async remove(@Param('id') id: string, @CurrentUser() claims: IAccessTokenClaims): Promise<void> {
    await this.leads.remove(id, viewerOf(claims))
  }
}
