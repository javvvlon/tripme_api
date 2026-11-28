import { Body, Controller, HttpCode, Inject, NotFoundException, Post, Query, UseInterceptors } from '@nestjs/common'
import { NoFilesInterceptor } from '@nestjs/platform-express'
import { SMS_RECORDS } from './sms.tokens'
import type { ISmsRecords } from './sms.records'
import { callbackKeyMatches, deliveryUpdate } from './sms.rules'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Controller('sms/eskiz')
export class SmsCallbackController {
  constructor(@Inject(SMS_RECORDS) private readonly records: ISmsRecords) {}

  @Post('callback')
  @HttpCode(200)
  @UseInterceptors(NoFilesInterceptor())
  async callback(@Query('key') key: unknown, @Query('ref') ref: unknown, @Body() body: unknown): Promise<{ ok: true }> {
    if (!callbackKeyMatches(key, process.env.ESKIZ_CALLBACK_SECRET?.trim())) throw new NotFoundException()

    const update = deliveryUpdate(body)

    if (update) await this.records.delivered('eskiz', update, typeof ref === 'string' ? ref : null)

    return { ok: true }
  }
}
