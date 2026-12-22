import { Controller, Get, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common'
import { AuthGuard } from '~/modules/auth/guards/auth.guard'
import { RolesGuard } from '~/modules/auth/guards/roles.guard'
import { Can, CurrentUser } from '~/modules/auth/decorators'
import { can } from '~/modules/auth/rules/access.rules'
import type { IAccessTokenClaims } from '~/modules/auth/contracts/auth'
import { DEFAULT_PER_PAGE, pageRequest } from '~/shared/helpers/pagination'
import { EsimService, withoutMargin } from './esim.service'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Controller('cms/esim')
@UseGuards(AuthGuard, RolesGuard)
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

    return can(claims.role, 'money') ? result : { ...result, items: result.items.map(withoutMargin) }
  }

  @Post('purchases/:id/retry')
  @Can('esim.issue')
  @HttpCode(200)
  async retry(@Param('id') id: string, @CurrentUser() claims: IAccessTokenClaims) {
    const row = await this.esim.retry(id)

    return can(claims.role, 'money') ? row : withoutMargin(row)
  }
}
