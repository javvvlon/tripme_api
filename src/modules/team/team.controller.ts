import { Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common'
import { AuthGuard } from '~/modules/auth/guards/auth.guard'
import { RolesGuard } from '~/modules/auth/guards/roles.guard'
import { Can, CurrentUser } from '~/modules/auth/decorators'
import type { IAccessTokenClaims } from '~/modules/auth/contracts/auth'
import { viewerOf } from '~/modules/leads/lead.access'
import { requestLocale } from '~/modules/auth/rules/sms-only.rules'
import { TeamService } from './team.service'
import type { IMemberInput, IRoleInput } from './team.service'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Controller('cms/team')
@UseGuards(AuthGuard, RolesGuard)
@Can('team')
export class TeamController {
  constructor(private readonly team: TeamService) {}

  @Get()
  members() {
    return this.team.members()
  }

  @Get('roles')
  roles() {
    return this.team.roles()
  }

  @Post()
  @HttpCode(201)
  create(@CurrentUser() claims: IAccessTokenClaims, @Body() body: IMemberInput) {
    return this.team.create(viewerOf(claims), body ?? {})
  }

  @Post(':id/password')
  @HttpCode(200)
  resetPassword(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() claims: IAccessTokenClaims, @Headers('accept-language') language?: string) {
    return this.team.resetPassword(viewerOf(claims), id, requestLocale(null, language))
  }

  @Post(':id/phone')
  @HttpCode(200)
  setPhone(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() claims: IAccessTokenClaims, @Body() body: { phone?: unknown }) {
    return this.team.setPhone(viewerOf(claims), id, body?.phone)
  }

  @Post(':id/role')
  @HttpCode(200)
  setRole(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() claims: IAccessTokenClaims, @Body() body: IRoleInput) {
    return this.team.setRole(viewerOf(claims), id, body ?? {})
  }

  @Post(':id/archive')
  @HttpCode(200)
  archive(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() claims: IAccessTokenClaims, @Body() body: { hand_to?: string | null }) {
    return this.team.archive(viewerOf(claims), id, body?.hand_to ?? null)
  }

  @Post(':id/restore')
  @HttpCode(200)
  restore(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() claims: IAccessTokenClaims) {
    return this.team.restore(viewerOf(claims), id)
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() claims: IAccessTokenClaims): Promise<void> {
    await this.team.remove(viewerOf(claims), id)
  }
}

@Controller('cms/me')
@UseGuards(AuthGuard, RolesGuard)
@Can('work')
export class MyWorkController {
  constructor(private readonly team: TeamService) {}

  @Get('work')
  work(@CurrentUser() claims: IAccessTokenClaims) {
    return this.team.work(viewerOf(claims))
  }
}
