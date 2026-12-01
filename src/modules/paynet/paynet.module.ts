import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { AuthModule } from '~/modules/auth/auth.module'
import { FinanceModule } from '~/modules/finance/finance.module'
import { PaynetTransactionEntity } from './paynet-transaction.entity'
import { PaynetController, PaynetReportController } from './paynet.controller'
import { PaynetService } from './paynet.service'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Module({
  imports: [AuthModule, FinanceModule, TypeOrmModule.forFeature([PaynetTransactionEntity])],
  controllers: [PaynetController, PaynetReportController],
  providers: [PaynetService],
})
export class PaynetModule {}
