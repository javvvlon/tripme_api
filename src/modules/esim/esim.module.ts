import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { AuthModule } from '~/modules/auth/auth.module'
import { OperatorsModule } from '~/modules/operators/operators.module'
import { ReferencesModule } from '~/modules/references/references.module'
import { CacheService } from '~/shared/cache/cache.service'
import { EsimPurchaseEntity } from './purchase.entity'
import { EsimService } from './esim.service'
import { EsimClockService } from './esim-clock.service'
import { EsimController } from './esim.controller'
import { EsimCmsController } from './esim-cms.controller'
import { ESIM_ADAPTERS } from './provider/esim-provider'
import { esimAdaptersFromEnv } from './provider/provider.factory'
import { EsimPaymentEntity } from './payments/esim-payment.entity'
import { EsimPaymentsService } from './payments/esim-payments.service'
import { EsimGatewayHub } from './payments/gateway.hub'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Module({
  imports: [TypeOrmModule.forFeature([EsimPurchaseEntity, EsimPaymentEntity]), AuthModule, OperatorsModule, ReferencesModule],
  controllers: [EsimController, EsimCmsController],
  providers: [
    EsimService,
    EsimPaymentsService,
    EsimGatewayHub,
    EsimClockService,
    { provide: ESIM_ADAPTERS, inject: [CacheService], useFactory: esimAdaptersFromEnv },
  ],
  exports: [EsimService, EsimGatewayHub],
})
export class EsimModule {}
