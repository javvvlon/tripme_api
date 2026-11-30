import { Body, Controller, Delete, HttpCode, Param, Post, UseGuards } from '@nestjs/common'
import { AuthGuard } from '~/modules/auth/guards/auth.guard'
import { RolesGuard } from '~/modules/auth/guards/roles.guard'
import { CurrentUser, Roles } from '~/modules/auth/decorators'
import { UserRole } from '~/modules/auth/contracts/auth'
import type { IAccessTokenClaims } from '~/modules/auth/contracts/auth'
import { PushService } from './push.service'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export interface IDeviceBody {
  token?: string
  platform?: string
  locale?: string
}

@Controller('account/devices')
@UseGuards(AuthGuard, RolesGuard)
@Roles(UserRole.Client)
export class PushDevicesController {
  constructor(private readonly push: PushService) {}

  @Post()
  @HttpCode(204)
  async register(@CurrentUser() claims: IAccessTokenClaims, @Body() body: IDeviceBody): Promise<void> {
    await this.push.register(claims.sub, body)
  }

  @Delete(':token')
  @HttpCode(204)
  async remove(@CurrentUser() claims: IAccessTokenClaims, @Param('token') token: string): Promise<void> {
    await this.push.unregister(claims.sub, token)
  }
}
