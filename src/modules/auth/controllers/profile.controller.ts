import { Body, Controller, Delete, Get, HttpCode, Patch, Post, Req, UseGuards } from '@nestjs/common'
import type { Request } from 'express'
import { AuthService } from '~/modules/auth/services/auth.service'
import { VerificationService } from '~/modules/auth/services/verification.service'
import { AuthGuard, clientIp } from '~/modules/auth/guards/auth.guard'
import { CurrentUser } from '~/modules/auth/decorators'
import { assertEmailLogin, requestLocale } from '~/modules/auth/rules/sms-only.rules'
import { parseUzPhone } from '~/modules/auth/validation/payloads'
import type { IAccessTokenClaims, IPhoneCodeSent, IUserRaw } from '~/modules/auth/contracts/auth'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Controller('users')
@UseGuards(AuthGuard)
export class ProfileController {
  constructor(
    private readonly auth: AuthService,
    private readonly verification: VerificationService,
  ) {}

  @Get('profile')
  async me(@CurrentUser() claims: IAccessTokenClaims): Promise<IUserRaw> {
    const user = await this.auth.profile(claims.sub)

    return user.toPublic()
  }

  @Patch('profile')
  async update(
    @CurrentUser() claims: IAccessTokenClaims,
    @Body() body: { first_name?: string, last_name?: string, phone_number?: string, email?: string },
  ): Promise<IUserRaw> {
    const user = await this.auth.updateProfile(claims.sub, body)

    return user.toPublic()
  }

  @Post('profile/password')
  @HttpCode(204)
  async password(
    @CurrentUser() claims: IAccessTokenClaims,
    @Body() body: { current_password?: string, new_password?: string, new?: string, locale?: string },
    @Req() request: Request,
  ): Promise<void> {
    assertEmailLogin(localeOf(body, request))

    await this.auth.changePassword(claims.sub, body?.current_password ?? '', body?.new_password ?? body?.new ?? '')
  }

  @Post('profile/phone/send-code')
  @HttpCode(200)
  async sendPhoneCode(
    @CurrentUser() claims: IAccessTokenClaims,
    @Body() body: { phone_number?: unknown, locale?: string },
    @Req() request: Request,
  ): Promise<IPhoneCodeSent> {
    return this.verification.sendPhoneCode(claims.sub, newPhone(body), localeOf(body, request), clientIp(request))
  }

  @Post('profile/phone/verify')
  @HttpCode(200)
  async verifyPhone(
    @CurrentUser() claims: IAccessTokenClaims,
    @Body() body: { code?: unknown, phone_number?: unknown },
    @Req() request: Request,
  ): Promise<IUserRaw> {
    await this.verification.verifyPhone(claims.sub, newPhone(body), String(body?.code ?? '').trim(), clientIp(request))

    return (await this.auth.profile(claims.sub)).toPublic()
  }

  @Post('profile/delete/send-code')
  @HttpCode(200)
  async sendDeletionCode(@CurrentUser() claims: IAccessTokenClaims, @Body() body: { locale?: string }, @Req() request: Request): Promise<IPhoneCodeSent> {
    return this.auth.sendDeletionCode(claims.sub, localeOf(body, request), clientIp(request))
  }

  @Delete('profile')
  @HttpCode(204)
  async remove(@CurrentUser() claims: IAccessTokenClaims, @Body() body: { password?: string, code?: string }, @Req() request: Request): Promise<void> {
    const proof = { password: String(body?.password ?? ''), code: typeof body?.code === 'string' ? body.code.trim() : '' }

    await this.auth.deleteAccount(claims.sub, proof, clientIp(request))
  }
}

const localeOf = (body: unknown, request: Request) => requestLocale(body, request.headers['accept-language'])

const newPhone = (body: { phone_number?: unknown } | null | undefined): string | null =>
  body?.phone_number === undefined || body.phone_number === null || body.phone_number === '' ? null : parseUzPhone(body.phone_number)
