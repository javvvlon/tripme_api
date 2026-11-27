import { Body, Controller, ForbiddenException, Get, HttpCode, NotFoundException, Param, Post, Req, UseGuards } from '@nestjs/common'
import type { Request } from 'express'
import { AuthGuard } from '~/modules/auth/guards/auth.guard'
import { RolesGuard } from '~/modules/auth/guards/roles.guard'
import { CurrentUser, Roles } from '~/modules/auth/decorators'
import { UserRole } from '~/modules/auth/contracts/auth'
import type { IAccessTokenClaims } from '~/modules/auth/contracts/auth'
import { viewerOf } from '~/modules/leads/lead.access'
import { UzumService } from './uzum.service'
import { uzumConfig } from './uzum.config'

const clientIp = (request: Request): string => {
  const forwarded = request.headers['x-forwarded-for']
  const first = (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(',')[0]?.trim()

  return first || request.ip || ''
}

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Controller('account/orders')
@UseGuards(AuthGuard, RolesGuard)
@Roles(UserRole.Client)
export class UzumAccountController {
  constructor(private readonly uzum: UzumService) {}

  @Get(':id/uzum')
  offer(@CurrentUser() claims: IAccessTokenClaims, @Param('id') id: string) {
    return this.uzum.offer(claims.sub, id)
  }

  @Post(':id/uzum')
  @HttpCode(201)
  start(@CurrentUser() claims: IAccessTokenClaims, @Param('id') id: string, @Body() body: { kind?: string, locale?: string }) {
    return this.uzum.start(claims.sub, id, body?.kind, body?.locale)
  }

  @Get(':id/uzum/:number')
  check(@CurrentUser() claims: IAccessTokenClaims, @Param('id') id: string, @Param('number') number: string) {
    return this.uzum.check(claims.sub, id, number)
  }
}

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Controller('payments/uzum')
export class UzumCallbackController {
  constructor(private readonly uzum: UzumService) {}

  @Post('callback')
  @HttpCode(200)
  async callback(@Req() request: Request, @Body() body: unknown) {
    const config = uzumConfig()

    if (!config.enabled) throw new NotFoundException()
    if (config.allowedIps.length && !config.allowedIps.includes(clientIp(request))) throw new ForbiddenException()

    await this.uzum.callback(body)

    return {}
  }
}

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Controller('cms/uzum')
@UseGuards(AuthGuard, RolesGuard)
@Roles(UserRole.Manager, UserRole.Admin)
export class UzumCmsController {
  constructor(private readonly uzum: UzumService) {}

  @Get('payments/:paymentId')
  refundable(@Param('paymentId') paymentId: string) {
    return this.uzum.refundable(paymentId)
  }

  @Post('payments/:paymentId/refund')
  @HttpCode(200)
  async refund(@CurrentUser() claims: IAccessTokenClaims, @Param('paymentId') paymentId: string, @Body() body: { amount_uzs?: number | string }) {
    await this.uzum.refund(paymentId, body?.amount_uzs, viewerOf(claims))

    return { ok: true }
  }

  @Post('payments/:paymentId/sync')
  @HttpCode(200)
  async sync(@Param('paymentId') paymentId: string) {
    const rows = await this.uzum.byPayment(paymentId)

    if (!rows) throw new NotFoundException('This is not an Uzum payment')

    const synced = await this.uzum.sync(rows.id)

    return { state: synced.state }
  }
}
