import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { AuthModule } from '~/modules/auth/auth.module'
import { OperatorsModule } from '~/modules/operators/operators.module'
import { SuppliersModule } from '~/modules/suppliers/suppliers.module'
import { HotelEntity, HotelEventEntity, SupplierHotelEntity } from './hotel.entities'
import { HotelHistoryService } from './hotel-history.service'
import { HotelDirectoryService } from './hotel-directory.service'
import { SupplierHotelsService } from './supplier-hotels.service'
import { HotelsService } from './hotels.service'
import { HotelMatchingService } from './hotel-matching.service'
import { HotelImportService } from './hotel-import.service'
import { HotelLookupService } from './hotel-lookup.service'
import { HotelsAdminController } from './hotels.admin.controller'
import { HotelsController } from './hotels.controller'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Module({
  imports: [AuthModule, OperatorsModule, SuppliersModule, TypeOrmModule.forFeature([HotelEntity, SupplierHotelEntity, HotelEventEntity])],
  controllers: [HotelsAdminController, HotelsController],
  providers: [HotelDirectoryService, SupplierHotelsService, HotelHistoryService, HotelsService, HotelMatchingService, HotelImportService, HotelLookupService],
  exports: [SupplierHotelsService, HotelsService],
})
export class HotelsModule {}
