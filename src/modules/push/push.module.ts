import { Module } from '@nestjs/common'
import type { OnModuleInit } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { AuthModule } from '~/modules/auth/auth.module'
import { AuthService } from '~/modules/auth/services/auth.service'
import { UserEntity } from '~/modules/auth/entities'
import { LeadEntity } from '~/modules/leads/lead.entity'
import { OrderEntity } from '~/modules/orders/order.entity'
import { OrdersModule } from '~/modules/orders/orders.module'
import { OrdersService } from '~/modules/orders/orders.service'
import { MessagesModule } from '~/modules/messages/messages.module'
import { MessagesService } from '~/modules/messages/messages.service'
import { PushDeviceEntity, PushReminderEntity, PushSendEntity } from './push.entities'
import { PUSH_SENDER, createPushSender } from './push.sender'
import { PushService } from './push.service'
import { BalanceRemindersService } from './balance-reminders.service'
import { PushDevicesController } from './push-devices.controller'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Module({
  imports: [
    AuthModule,
    OrdersModule,
    MessagesModule,
    TypeOrmModule.forFeature([PushDeviceEntity, PushSendEntity, PushReminderEntity, OrderEntity, LeadEntity, UserEntity]),
  ],
  controllers: [PushDevicesController],
  providers: [
    { provide: PUSH_SENDER, useFactory: () => createPushSender() },
    PushService,
    BalanceRemindersService,
  ],
  exports: [PushService],
})
export class PushModule implements OnModuleInit {
  constructor(
    private readonly push: PushService,
    private readonly orders: OrdersService,
    private readonly messages: MessagesService,
    private readonly auth: AuthService,
  ) {}

  onModuleInit(): void {
    this.orders.onEvent(event => this.push.orderEvent(event))
    this.messages.onStaffMessage(message => this.push.staffMessage(message.clientId))
    this.auth.onAccountDeleted(userId => this.push.forget(userId))
  }
}
