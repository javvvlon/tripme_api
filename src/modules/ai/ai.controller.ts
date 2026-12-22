import { Body, Controller, HttpCode, Post, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common'
import { AuthGuard } from '~/modules/auth/guards/auth.guard'
import { RolesGuard } from '~/modules/auth/guards/roles.guard'
import { Can, CurrentUser } from '~/modules/auth/decorators'
import type { IAccessTokenClaims } from '~/modules/auth/contracts/auth'
import { MAX_IMAGE_BYTES } from '~/shared/storage/storage.service'
import type { IUploadedFile } from '~/shared/storage/storage.service'
import { UploadedFileInterceptor } from '~/shared/storage/upload.interceptor'
import { viewerOf } from '~/modules/leads/lead.access'
import { AiService } from './ai.service'

const imageOf = (file: IUploadedFile | undefined) =>
  file?.buffer?.length && /^image\/(png|jpe?g|webp)$/.test(file.mimetype) ? { mimeType: file.mimetype, data: file.buffer } : null

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Controller('cms/ai')
@UseGuards(AuthGuard, RolesGuard)
@Can('ai')
export class AiController {
  constructor(private readonly ai: AiService) {}

  @Post()
  @HttpCode(200)
  @UseInterceptors(UploadedFileInterceptor('image', MAX_IMAGE_BYTES))
  ask(
    @Body() body: { text?: unknown, history?: unknown, context?: unknown },
    @UploadedFile() file: IUploadedFile | undefined,
    @CurrentUser() claims: IAccessTokenClaims,
  ) {
    return this.ai.ask({ text: body?.text, history: body?.history, context: body?.context, image: imageOf(file) }, viewerOf(claims))
  }
}
