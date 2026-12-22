import { Module } from '@nestjs/common'
import type { OnModuleInit } from '@nestjs/common'
import { FinanceService } from '~/modules/finance/finance.service'
import { TypeOrmModule } from '@nestjs/typeorm'
import { AuthModule } from '~/modules/auth/auth.module'
import { EsimModule } from '~/modules/esim/esim.module'
import { EsimGatewayHub } from '~/modules/esim/payments/gateway.hub'
import { FinanceModule } from '~/modules/finance/finance.module'
import { OperatorsModule } from '~/modules/operators/operators.module'
import { OrderEntity } from '~/modules/orders/order.entity'
import { LeadEntity } from '~/modules/leads/lead.entity'
import { UzumPaymentEntity } from './uzum-payment.entity'
import { UzumAccountController, UzumCallbackController, UzumCmsController } from './uzum.controller'
import { UzumService } from './uzum.service'
import { UzumEsimGateway } from './uzum-esim.gateway'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Module({
  imports: [AuthModule, EsimModule, FinanceModule, OperatorsModule, TypeOrmModule.forFeature([UzumPaymentEntity, OrderEntity, LeadEntity])],
  controllers: [UzumAccountController, UzumCallbackController, UzumCmsController],
  providers: [UzumService],
})
export class UzumModule implements OnModuleInit {
  constructor(
    private readonly uzum: UzumService,
    private readonly finance: FinanceService,
    private readonly esimGateways: EsimGatewayHub,
  ) {}

  onModuleInit(): void {
    this.esimGateways.register(new UzumEsimGateway())
    this.finance.registerSystemDetails(ids => this.uzum.detailsOf(ids))
  }
}
