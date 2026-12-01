import { Body, Controller, ForbiddenException, Get, HttpCode, NotFoundException, Post, Query, Req, Res, UnauthorizedException, UseGuards } from '@nestjs/common'
import type { Request, Response } from 'express'
import { AuthGuard } from '~/modules/auth/guards/auth.guard'
import { RolesGuard } from '~/modules/auth/guards/roles.guard'
import { Roles } from '~/modules/auth/decorators'
import { UserRole } from '~/modules/auth/contracts/auth'
import { PaynetService } from './paynet.service'
import { paynetConfig } from './paynet.config'
import { PAYNET_MESSAGES, PaynetError, PaynetFault, authorized, clientIp, requestOf, tashkentDay } from './paynet.rules'

const DAY = /^\d{4}-\d{2}-\d{2}$/

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Controller('payments/paynet')
export class PaynetController {
  constructor(private readonly paynet: PaynetService) {}

  @Post()
  @HttpCode(200)
  async rpc(@Req() request: Request, @Res({ passthrough: true }) response: Response, @Body() body: unknown) {
    this.guard(request, response)

    const id = body && typeof body === 'object' ? (body as Record<string, unknown>).id ?? null : null

    try {
      const call = requestOf(body)

      return { jsonrpc: '2.0', id: call.id, result: await this.paynet.handle(call) }
    }
    catch (error) {
      const code = error instanceof PaynetFault ? error.code : PaynetError.System

      if (code === PaynetError.System) this.paynet.logFailure(error)

      return { jsonrpc: '2.0', id, error: { code, message: PAYNET_MESSAGES[code] } }
    }
  }

  @Get()
  @HttpCode(200)
  notPost(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    this.guard(request, response)

    return { jsonrpc: '2.0', id: null, error: { code: PaynetError.NotPost, message: PAYNET_MESSAGES[PaynetError.NotPost] } }
  }

  private guard(request: Request, response: Response): void {
    const config = paynetConfig()

    if (!config.enabled) throw new NotFoundException()
    if (config.allowedIps.length && !config.allowedIps.includes(clientIp(request.headers['x-forwarded-for'], request.ip))) throw new ForbiddenException()

    if (!authorized(request.headers.authorization, config.login, config.password)) {
      response.setHeader('WWW-Authenticate', 'Basic realm="Paynet", charset="UTF-8"')
      throw new UnauthorizedException()
    }
  }
}

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Controller('cms/paynet')
@UseGuards(AuthGuard, RolesGuard)
@Roles(UserRole.Manager, UserRole.Admin)
export class PaynetReportController {
  constructor(private readonly paynet: PaynetService) {}

  @Get('transactions')
  transactions(@Query('from') from?: string, @Query('to') to?: string) {
    const today = tashkentDay(new Date())
    const end = to && DAY.test(to) ? to : today
    const start = from && DAY.test(from) && from <= end ? from : end

    return this.paynet.report(start, end)
  }
}
