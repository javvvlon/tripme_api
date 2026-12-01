import { Body, Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common'
import { AuthGuard } from '~/modules/auth/guards/auth.guard'
import { CurrentUser } from '~/modules/auth/decorators'
import type { IAccessTokenClaims } from '~/modules/auth/contracts/auth'
import { PushService } from './push.service'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export interface IWebSubscriptionBody {
  endpoint?: string
  keys?: { p256dh?: string, auth?: string }
  locale?: string
}

@Controller('push/web')
@UseGuards(AuthGuard)
export class PushWebController {
  constructor(private readonly push: PushService) {}

  @Get('key')
  key(): { public_key: string | null } {
    return { public_key: this.push.webKey() }
  }

  @Post('subscriptions')
  @HttpCode(204)
  async subscribe(@CurrentUser() claims: IAccessTokenClaims, @Body() body: IWebSubscriptionBody): Promise<void> {
    await this.push.registerWeb(claims.sub, body)
  }

  @Post('subscriptions/remove')
  @HttpCode(204)
  async unsubscribe(@CurrentUser() claims: IAccessTokenClaims, @Body() body: { endpoint?: string }): Promise<void> {
    await this.push.unregisterWeb(claims.sub, body)
  }
}
