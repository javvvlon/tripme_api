import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Req, UseGuards } from '@nestjs/common'
import type { Request } from 'express'
import { AuthGuard, clientIp } from '~/modules/auth/guards/auth.guard'
import { RolesGuard } from '~/modules/auth/guards/roles.guard'
import { Can, CurrentUser, Roles } from '~/modules/auth/decorators'
import { UserRole } from '~/modules/auth/contracts/auth'
import type { IAccessTokenClaims } from '~/modules/auth/contracts/auth'
import { viewerOf } from '~/modules/leads/lead.access'
import { SigningService } from './signing.service'
import type { ICodeInput, ISignInput } from './signing.service'

/**
 * @author Javlon Khalimjonov
 */
const localeOf = (value: unknown): string => (typeof value === 'string' && ['ru', 'uz', 'en'].includes(value) ? value : 'ru')

@Controller('cms/orders/:id/signing')
@UseGuards(AuthGuard, RolesGuard)
@Can('orders')
export class StaffSigningController {
  constructor(private readonly signing: SigningService) {}

  @Get()
  view(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() claims: IAccessTokenClaims) {
    return this.signing.staffView(id, viewerOf(claims))
  }

  @Put('travellers')
  @Can('orders.edit')
  travellers(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() claims: IAccessTokenClaims, @Body() body: { travellers?: unknown }) {
    return this.signing.setTravellers(id, viewerOf(claims), body?.travellers)
  }

  @Put('terms')
  @Can('orders.edit')
  terms(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() claims: IAccessTokenClaims, @Body() body: { text?: unknown }) {
    return this.signing.setTerms(id, viewerOf(claims), body?.text)
  }

  @Post()
  @Can('orders.edit')
  @HttpCode(201)
  send(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() claims: IAccessTokenClaims) {
    return this.signing.send(id, viewerOf(claims))
  }

  @Post('remind')
  @Can('orders.edit')
  @HttpCode(201)
  remind(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() claims: IAccessTokenClaims) {
    return this.signing.remind(id, viewerOf(claims))
  }

  @Delete()
  @Can('orders.edit')
  withdraw(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() claims: IAccessTokenClaims) {
    return this.signing.withdraw(id, viewerOf(claims))
  }
}

@Controller('account/orders/:id/signing')
@UseGuards(AuthGuard, RolesGuard)
@Roles(UserRole.Client)
export class ClientSigningController {
  constructor(private readonly signing: SigningService) {}

  @Get()
  view(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() claims: IAccessTokenClaims, @Query('locale') locale?: string) {
    return this.signing.clientView(claims.sub, id, localeOf(locale))
  }

  @Post('code')
  @HttpCode(201)
  code(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() claims: IAccessTokenClaims, @Body() body: ICodeInput & { locale?: unknown }, @Req() request: Request) {
    return this.signing.requestCode(claims.sub, id, body ?? {}, localeOf(body?.locale), clientIp(request))
  }

  @Get('code')
  codeStatus(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() claims: IAccessTokenClaims, @Query('signature_id') signatureId?: string) {
    return this.signing.codeStatus(claims.sub, id, signatureId)
  }

  @Post()
  @HttpCode(201)
  sign(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() claims: IAccessTokenClaims, @Body() body: ISignInput & { locale?: unknown }, @Req() request: Request) {
    return this.signing.sign(claims.sub, id, body ?? {}, clientIp(request), String(request.headers['user-agent'] ?? ''), localeOf(body?.locale))
  }
}
