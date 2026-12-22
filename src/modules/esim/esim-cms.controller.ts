import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseFilters, UseGuards } from '@nestjs/common'
import { AuthGuard } from '~/modules/auth/guards/auth.guard'
import { RolesGuard } from '~/modules/auth/guards/roles.guard'
import { Can, CurrentUser } from '~/modules/auth/decorators'
import { can } from '~/modules/auth/rules/access.rules'
import type { IAccessTokenClaims } from '~/modules/auth/contracts/auth'
import { DEFAULT_PER_PAGE, pageRequest } from '~/shared/helpers/pagination'
import { EsimErrorFilter } from './esim.errors'
import { EsimService, withoutMargin } from './esim.service'
import type { IEsimPurchaseRow } from './esim.service'

const visible = (row: IEsimPurchaseRow, claims: IAccessTokenClaims): IEsimPurchaseRow => {
  const open = can(claims.role, 'money') ? row : withoutMargin(row)

  return can(claims.role, 'esim.issue') ? open : { ...open, order_url: '' }
}

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Controller('cms/esim')
@UseGuards(AuthGuard, RolesGuard)
@UseFilters(EsimErrorFilter)
@Can('esim')
export class EsimCmsController {
  constructor(private readonly esim: EsimService) {}

  @Get('purchases')
  async list(
    @CurrentUser() claims: IAccessTokenClaims,
    @Query('page') page?: string,
    @Query('per_page') perPage?: string,
    @Query('status') status?: string,
    @Query('q') q?: string,
  ) {
    const result = await this.esim.page(pageRequest(page ?? 1, perPage) ?? { page: 1, perPage: DEFAULT_PER_PAGE, skip: 0 }, status, q)

    return { ...result, items: result.items.map(row => visible(row, claims)) }
  }

  @Post('purchases/:id/retry')
  @Can('esim.issue')
  @HttpCode(200)
  async retry(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() claims: IAccessTokenClaims) {
    return visible(await this.esim.retry(id, claims.sub), claims)
  }

  @Post('purchases/:id/cancel')
  @Can('esim.issue')
  @HttpCode(200)
  async cancel(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() claims: IAccessTokenClaims) {
    return visible(await this.esim.cancel(id, claims.sub), claims)
  }

  @Post('purchases/:id/resend')
  @Can('esim.issue')
  @HttpCode(200)
  async resend(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() claims: IAccessTokenClaims) {
    return visible(await this.esim.resend(id, claims.sub), claims)
  }

  @Post('purchases/:id/refund')
  @Can('esim.refund')
  @HttpCode(200)
  async refund(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() claims: IAccessTokenClaims) {
    return visible(await this.esim.refund(id, claims.sub), claims)
  }
}
