import { Body, Controller, Delete, Get, HttpCode, Patch, Post, Req, UseGuards } from '@nestjs/common'
import type { Request } from 'express'
import { AuthService } from '~/modules/auth/services/auth.service'
import { VerificationService } from '~/modules/auth/services/verification.service'
import { AuthGuard, clientIp } from '~/modules/auth/guards/auth.guard'
import { CurrentUser } from '~/modules/auth/decorators'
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
    @Body() body: { current_password?: string, new_password?: string, new?: string },
  ): Promise<void> {
    await this.auth.changePassword(claims.sub, body?.current_password ?? '', body?.new_password ?? body?.new ?? '')
  }

  @Post('profile/phone/send-code')
  @HttpCode(204)
  async sendPhoneCode(@CurrentUser() claims: IAccessTokenClaims, @Body() body: { locale?: string }): Promise<void> {
    await this.verification.sendPhoneCode(claims.sub, typeof body?.locale === 'string' ? body.locale : 'ru')
  }

  @Post('profile/phone/verify')
  async verifyPhone(@CurrentUser() claims: IAccessTokenClaims, @Body() body: { code?: string }): Promise<IUserRaw> {
    await this.verification.verifyPhone(claims.sub, String(body?.code ?? ''))

    return (await this.auth.profile(claims.sub)).toPublic()
  }

  @Post('profile/delete/send-code')
  @HttpCode(200)
  async sendDeletionCode(@CurrentUser() claims: IAccessTokenClaims, @Body() body: { locale?: string }, @Req() request: Request): Promise<IPhoneCodeSent> {
    return this.auth.sendDeletionCode(claims.sub, typeof body?.locale === 'string' ? body.locale.slice(0, 5) : 'ru', clientIp(request))
  }

  @Delete('profile')
  @HttpCode(204)
  async remove(@CurrentUser() claims: IAccessTokenClaims, @Body() body: { password?: string, code?: string }, @Req() request: Request): Promise<void> {
    const proof = { password: String(body?.password ?? ''), code: typeof body?.code === 'string' ? body.code.trim() : '' }

    await this.auth.deleteAccount(claims.sub, proof, clientIp(request))
  }
}
