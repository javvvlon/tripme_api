import { Module } from '@nestjs/common'
import { SuppliersModule } from '~/modules/suppliers/suppliers.module'
import { OperatorsModule } from '~/modules/operators/operators.module'
import { ReferencesModule } from '~/modules/references/references.module'
import { HotelsModule } from '~/modules/hotels/hotels.module'
import { AuthModule } from '~/modules/auth/auth.module'
import { SearchController } from './search.controller'
import { SearchService } from './search.service'
import { SoonestCache } from './soonest.cache'
import { ShowcaseService } from './showcase.service'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Module({
  imports: [SuppliersModule, OperatorsModule, ReferencesModule, HotelsModule, AuthModule],
  controllers: [SearchController],
  providers: [SearchService, SoonestCache, ShowcaseService],
  exports: [SearchService],
})
export class SearchModule {}
