import { Global, Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { OperatorEntity } from '~/modules/operators/operator.entity'
import { SuppliersModule } from '../suppliers.module'
import { SupplierPrivacyService } from './supplier-privacy.service'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Global()
@Module({
  imports: [SuppliersModule, TypeOrmModule.forFeature([OperatorEntity])],
  providers: [SupplierPrivacyService],
  exports: [SupplierPrivacyService],
})
export class SupplierPrivacyModule {}
