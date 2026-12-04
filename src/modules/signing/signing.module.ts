import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { AuthModule } from '~/modules/auth/auth.module'
import { UserEntity } from '~/modules/auth/entities'
import { LeadEntity } from '~/modules/leads/lead.entity'
import { OperatorEntity } from '~/modules/operators/operator.entity'
import { OrderEntity } from '~/modules/orders/order.entity'
import { OrdersModule } from '~/modules/orders/orders.module'
import { PostsModule } from '~/modules/posts/posts.module'
import { LegalVersionEntity, OrderSignatureEntity, OrderTravellerEntity, SigningEventEntity } from './signing.entities'
import { ClientSigningController, StaffSigningController } from './signing.controller'
import { SigningService } from './signing.service'

/**
 * @author Javlon Khalimjonov
 */
@Module({
  imports: [
    AuthModule,
    OrdersModule,
    PostsModule,
    TypeOrmModule.forFeature([OrderEntity, LeadEntity, UserEntity, OperatorEntity, OrderTravellerEntity, OrderSignatureEntity, SigningEventEntity, LegalVersionEntity]),
  ],
  controllers: [StaffSigningController, ClientSigningController],
  providers: [SigningService],
  exports: [SigningService],
})
export class SigningModule {}
