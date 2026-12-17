import { Controller, Get, Param, Query } from '@nestjs/common'
import { SupplierPrivacyService } from '~/modules/suppliers/privacy/supplier-privacy.service'
import { PostsService } from './posts.service'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Controller('posts')
export class PostsController {
  constructor(
    private readonly posts: PostsService,
    private readonly privacy: SupplierPrivacyService,
  ) {}

  @Get()
  async list(@Query('limit') limit?: string) {
    const take = Number(limit)

    return this.privacy.privacy().scrubField(await this.posts.published(Number.isFinite(take) && take > 0 ? Math.min(take, 50) : 12), 'tour')
  }

  @Get(':slug')
  async one(@Param('slug') slug: string) {
    return this.privacy.privacy().scrubField(await this.posts.bySlug(slug), 'tour')
  }
}
