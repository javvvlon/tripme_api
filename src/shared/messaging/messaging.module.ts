import { Global, Logger, Module } from '@nestjs/common'
import { TypeOrmModule, getRepositoryToken } from '@nestjs/typeorm'
import type { Repository } from 'typeorm'
import { CacheService } from '~/shared/cache/cache.service'
import { MESSENGER } from './messenger'
import { LogMessenger, devChannels } from './log.messenger'
import { RoutingMessenger } from './routing.messenger'
import { EskizClient } from './eskiz/eskiz.client'
import { eskizConfig } from './eskiz/eskiz.config'
import { SmtpClient } from './mail/mail.client'
import { mailConfig } from './mail/mail.config'
import { SmsMessageEntity } from './sms-message.entity'
import { SmsRecords } from './sms.records'
import type { ISmsRecords } from './sms.records'
import { SmsCallbackController } from './sms-callback.controller'
import { SMS_RECORDS } from './sms.tokens'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
function createMessenger(records: ISmsRecords, cache: CacheService): RoutingMessenger {
  const config = eskizConfig()
  const sms = config
    ? { client: new EskizClient(config, cache.store), notifications: config.notifications, callbackSecret: config.callbackSecret, apiUrl: config.apiUrl }
    : null
  const mail = mailConfig()
  const messenger = new RoutingMessenger(new LogMessenger(devChannels()), records, sms, mail ? { client: new SmtpClient(mail), notifications: mail.notifications } : null)

  new Logger('Messenger').log(`sms: ${messenger.smsProvider}${config ? ` (notification SMS ${config.notifications ? 'on' : 'off'}; delivery callback ${config.callbackSecret && config.apiUrl ? 'on' : 'off'})` : ''}`)

  new Logger('Messenger').log(`email: ${messenger.mailProvider}${mail ? ` (notification emails ${mail.notifications ? 'on' : 'off'})` : ''}`)

  return messenger
}

@Global()
@Module({
  imports: [TypeOrmModule.forFeature([SmsMessageEntity])],
  controllers: [SmsCallbackController],
  providers: [
    { provide: SMS_RECORDS, inject: [getRepositoryToken(SmsMessageEntity)], useFactory: (rows: Repository<SmsMessageEntity>) => new SmsRecords(rows) },
    { provide: MESSENGER, inject: [SMS_RECORDS, CacheService], useFactory: createMessenger },
  ],
  exports: [MESSENGER, SMS_RECORDS],
})
export class MessagingModule {}
