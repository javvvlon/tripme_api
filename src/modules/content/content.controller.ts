import { Controller, Get, NotFoundException, Param } from '@nestjs/common'
import { SupplierPrivacyService } from '~/modules/suppliers/privacy/supplier-privacy.service'
import { ContentService } from './content.service'
import { isPage } from './content.blocks'
import type { IPageContentResponse } from './content.service'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Controller('cms')
export class ContentController {
  constructor(
    private readonly content: ContentService,
    private readonly privacy: SupplierPrivacyService,
  ) {}

  @Get('home/sections')
  async home(): Promise<IPageContentResponse> {
    return this.privacy.privacy().scrubField(await this.content.forPage('home'), 'tour')
  }

  @Get('pages/:page')
  async page(@Param('page') page: string): Promise<IPageContentResponse> {
    if (!isPage(page)) throw new NotFoundException('No such page')

    return this.privacy.privacy().scrubField(await this.content.forPage(page), 'tour')
  }
}
