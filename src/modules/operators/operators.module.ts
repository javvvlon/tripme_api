import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { AuthModule } from '~/modules/auth/auth.module'
import { OperatorsController } from './operators.controller'
import { OperatorsService } from './operators.service'
import { OperatorEntity } from './operator.entity'
import { OperatorRateEntity } from './operator-rate.entity'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Module({
  imports: [AuthModule, TypeOrmModule.forFeature([OperatorEntity, OperatorRateEntity])],
  controllers: [OperatorsController],
  providers: [OperatorsService],
  exports: [OperatorsService],
})
export class OperatorsModule {}
