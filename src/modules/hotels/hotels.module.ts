import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { AuthModule } from '~/modules/auth/auth.module'
import { HotelEntity, HotelEventEntity, SupplierHotelEntity } from './hotel.entities'
import { HotelHistoryService } from './hotel-history.service'
import { HotelDirectoryService } from './hotel-directory.service'
import { SupplierHotelsService } from './supplier-hotels.service'
import { HotelsService } from './hotels.service'
import { HotelMatchingService } from './hotel-matching.service'
import { HotelImportService } from './hotel-import.service'
import { HotelsAdminController } from './hotels.admin.controller'
import { HotelsController } from './hotels.controller'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Module({
  imports: [AuthModule, TypeOrmModule.forFeature([HotelEntity, SupplierHotelEntity, HotelEventEntity])],
  controllers: [HotelsAdminController, HotelsController],
  providers: [HotelDirectoryService, SupplierHotelsService, HotelHistoryService, HotelsService, HotelMatchingService, HotelImportService],
  exports: [SupplierHotelsService, HotelsService],
})
export class HotelsModule {}
