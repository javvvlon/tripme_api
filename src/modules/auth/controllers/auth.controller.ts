import { Body, Controller, Get, HttpCode, Post, Req } from '@nestjs/common'
import { AuthService } from '~/modules/auth/services/auth.service'
import { VerificationService } from '~/modules/auth/services/verification.service'
import { PhoneLoginService } from '~/modules/auth/services/phone-login.service'
import { TokenService } from '~/modules/auth/services/token.service'
import { SessionRepository } from '~/modules/auth/repositories/session.repository'
import { bearerToken, clientIp } from '~/modules/auth/guards/auth.guard'
import { parseEmail, parseLogin, parseLoginPhone, parsePhoneVerification, parseSignup, parseVerification } from '~/modules/auth/validation/payloads'
import { assertEmailLogin, requestLocale, smsOnly } from '~/modules/auth/rules/sms-only.rules'
import type { IAuthCapabilities, IPhoneCodeSent, IPhoneLoginTokens, ITokenPair } from '~/modules/auth/contracts/auth'
import type { IRequestContext } from '~/modules/auth/services/auth.service'
import type { Request } from 'express'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Controller('users/auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly verification: VerificationService,
    private readonly phoneLogin: PhoneLoginService,
    private readonly tokens: TokenService,
    private readonly sessions: SessionRepository,
  ) {}

  @Post('login')
  @HttpCode(200)
  async login(@Body() body: Record<string, unknown>, @Req() request: Request): Promise<ITokenPair> {
    assertEmailLogin(localeOf(body, request))

    return this.auth.login(parseLogin(body), context(request))
  }

  @Post('signup')
  @HttpCode(200)
  async signup(@Body() body: Record<string, unknown>, @Req() request: Request): Promise<ITokenPair> {
    assertEmailLogin(localeOf(body, request))

    return this.auth.signup(parseSignup(body), context(request))
  }

  @Post('login/refresh')
  @HttpCode(200)
  async refresh(@Req() request: Request): Promise<ITokenPair> {
    const token = bearerToken(request) ?? ''

    return this.auth.refresh(token, context(request))
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Body() body: Record<string, unknown>, @Req() request: Request): Promise<void> {
    const fromBody = typeof body?.refresh_token === 'string' ? body.refresh_token : null
    const header = bearerToken(request)

    if (fromBody) {
      await this.auth.logout(fromBody)
      return
    }

    if (!header) return

    const claims = await this.tokens.verifyAccess(header)

    if (claims) await this.sessions.revokeAllForUser(claims.sub)
    else await this.auth.logout(header)
  }

  @Get('capabilities')
  capabilities(): IAuthCapabilities {
    return { ...this.verification.capabilities(), phone_login: this.phoneLogin.available(), email_login: !smsOnly() }
  }

  @Post('phone/send-code')
  @HttpCode(200)
  async sendLoginCode(@Body() body: Record<string, unknown>, @Req() request: Request): Promise<IPhoneCodeSent> {
    return this.phoneLogin.send(parseLoginPhone(body), localeOf(body, request), clientIp(request))
  }

  @Post('phone/verify')
  @HttpCode(200)
  async verifyLoginCode(@Body() body: Record<string, unknown>, @Req() request: Request): Promise<IPhoneLoginTokens> {
    return this.phoneLogin.verify(parsePhoneVerification(body), context(request), clientIp(request))
  }

  @Post('send-verification-message')
  @HttpCode(204)
  async sendVerification(@Body() body: Record<string, unknown>, @Req() request: Request): Promise<void> {
    assertEmailLogin(localeOf(body, request))

    await this.verification.send(parseEmail(body), localeOf(body, request))
  }

  @Post('password/forgot')
  @HttpCode(204)
  async forgot(@Body() body: Record<string, unknown>, @Req() request: Request): Promise<void> {
    assertEmailLogin(localeOf(body, request))

    await this.verification.sendReset(parseEmail(body), localeOf(body, request))
  }

  @Post('password/reset')
  @HttpCode(200)
  async reset(@Body() body: Record<string, unknown>, @Req() request: Request): Promise<ITokenPair> {
    assertEmailLogin(localeOf(body, request))

    const email = parseEmail(body)
    const code = typeof body?.code === 'string' ? body.code : ''
    const password = typeof body?.password === 'string' ? body.password : ''

    return this.verification.resetPassword(email, code, password, context(request))
  }

  @Post('verify')
  @HttpCode(200)
  async verify(@Body() body: Record<string, unknown>, @Req() request: Request): Promise<ITokenPair> {
    assertEmailLogin(localeOf(body, request))

    const { email, code } = parseVerification(body)

    return this.verification.verify(email, code, context(request))
  }
}

const localeOf = (body: unknown, request: Request) => requestLocale(body, request.headers['accept-language'])

function context(request: Request): IRequestContext {
  return {
    userAgent: request.headers['user-agent']?.slice(0, 300),
    ip: request.ip,
  }
}
