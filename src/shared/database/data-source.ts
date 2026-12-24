import 'reflect-metadata'
import { config as loadEnv } from 'dotenv'
import { DataSource } from 'typeorm'
import type { DataSourceOptions } from 'typeorm'
import { UserEntity, SessionEntity, VerificationCodeEntity } from '~/modules/auth/entities'
import {
  ContentBannerEntity,
  ContentPageEntity,
  ContentBannerTranslationEntity,
  ContentItemEntity,
  ContentItemTranslationEntity,
  ContentLayoutEntity,
  ContentListEntity,
  ContentSectionEntity,
  ContentSectionTranslationEntity,
} from '~/modules/content/entities'
import { PostEntity, PostTranslationEntity } from '~/modules/posts/entities'
import { ContactMessageEntity } from '~/modules/contact/contact-message.entity'
import { LeadEntity } from '~/modules/leads/lead.entity'
import { LeadEventEntity } from '~/modules/leads/lead-event.entity'
import { OrderEntity } from '~/modules/orders/order.entity'
import { OrderEventEntity } from '~/modules/orders/order-event.entity'
import { OrderDocumentEntity } from '~/modules/orders/order-document.entity'
import { DocumentViewEntity } from '~/modules/orders/documents/document-view.entity'
import { OrderItemEntity } from '~/modules/orders/items/order-item.entity'
import { PaymentEntity } from '~/modules/finance/payment.entity'
import { FiscalReceiptEntity } from '~/modules/finance/fiscal-receipt.entity'
import { EsimPurchaseEntity } from '~/modules/esim/purchase.entity'
import { EsimPaymentEntity } from '~/modules/esim/payments/esim-payment.entity'
import { MarketingBotLinkEntity, MarketingSelectionEntity, MarketingSettingsEntity, MarketingTemplateEntity } from '~/modules/marketing/selection.entity'
import { TravellerEntity } from '~/modules/account/traveller.entity'
import { ConversationEntity, MessageEntity } from '~/modules/messages/message.entities'
import { PointsSettingsEntity, PointsTierEntity, PointsTransactionEntity } from '~/modules/points/points.entities'
import { OperatorEntity } from '~/modules/operators/operator.entity'
import { OperatorRateEntity } from '~/modules/operators/operator-rate.entity'
import { MediaFileEntity } from '~/shared/storage/media-file.entity'
import { MediaFolderEntity } from '~/shared/storage/media-folder.entity'
import { Auth1755900000000 } from './migrations/1755900000000-Auth'
import { Content1755900001000 } from './migrations/1755900001000-Content'
import { ItemBadges1755900002000 } from './migrations/1755900002000-ItemBadges'
import { Banner1755900003000 } from './migrations/1755900003000-Banner'
import { BannerSubtitle1755900004000 } from './migrations/1755900004000-BannerSubtitle'
import { Posts1755900005000 } from './migrations/1755900005000-Posts'
import { PostAuthor1755900006000 } from './migrations/1755900006000-PostAuthor'
import { SectionPosts1755900007000 } from './migrations/1755900007000-SectionPosts'
import { Leads1755900008000 } from './migrations/1755900008000-Leads'
import { LeadOrders1755900009000 } from './migrations/1755900009000-LeadOrders'
import { LeadPassport1755900010000 } from './migrations/1755900010000-LeadPassport'
import { PostTour1755900011000 } from './migrations/1755900011000-PostTour'
import { Orders1755900012000 } from './migrations/1755900012000-Orders'
import { ClientFields1755900013000 } from './migrations/1755900013000-ClientFields'
import { Operators1755900014000 } from './migrations/1755900014000-Operators'
import { MediaTitles1755900015000 } from './migrations/1755900015000-MediaTitles'
import { MediaFolders1755900016000 } from './migrations/1755900016000-MediaFolders'
import { OrderDocuments1755900017000 } from './migrations/1755900017000-OrderDocuments'
import { LeadUser1755900018000 } from './migrations/1755900018000-LeadUser'
import { Points1755900019000 } from './migrations/1755900019000-Points'
import { ComplianceFields1755900020000 } from './migrations/1755900020000-ComplianceFields'
import { UserConsent1755900021000 } from './migrations/1755900021000-UserConsent'
import { ContentBlocks1755900022000 } from './migrations/1755900022000-ContentBlocks'
import { DropSectionVariant1755900023000 } from './migrations/1755900023000-DropSectionVariant'
import { PageBuilder1755900025000 } from './migrations/1755900025000-PageBuilder'
import { RichBlocks1755900026000 } from './migrations/1755900026000-RichBlocks'
import { HomeBlocks1755900027000 } from './migrations/1755900027000-HomeBlocks'
import { PrestigeOperator1755900028000 } from './migrations/1755900028000-PrestigeOperator'
import { LeadOwnership1755900029000 } from './migrations/1755900029000-LeadOwnership'
import { OrderItems1755900030000 } from './migrations/1755900030000-OrderItems'
import { Payments1755900031000 } from './migrations/1755900031000-Payments'
import { ConfirmationRule1755900032000 } from './migrations/1755900032000-ConfirmationRule'
import { EsimPurchases1755900033000 } from './migrations/1755900033000-EsimPurchases'
import { LeadCustomerLink1755900034000 } from './migrations/1755900034000-LeadCustomerLink'
import { Archive1755900035000 } from './migrations/1755900035000-Archive'
import { ClientAccount1755900036000 } from './migrations/1755900036000-ClientAccount'
import { Messages1755900037000 } from './migrations/1755900037000-Messages'
import { PaymentRates1755900038000 } from './migrations/1755900038000-PaymentRates'
import { LeadTrips1755900039000 } from './migrations/1755900039000-LeadTrips'
import { LeadParty1755900040000 } from './migrations/1755900040000-LeadParty'
import { MessageQuotes1755900041000 } from './migrations/1755900041000-MessageQuotes'
import { FlykhivaOperator1755900042000 } from './migrations/1755900042000-FlykhivaOperator'
import { StaffArchive1755900043000 } from './migrations/1755900043000-StaffArchive'
import { ContentItemIcon1755900044000 } from './migrations/1755900044000-ContentItemIcon'
import { ReviewFields1755900047000 } from './migrations/1755900047000-ReviewFields'
import { MarketingSelections1755900048000 } from './migrations/1755900048000-MarketingSelections'
import { MarketingStudio1755900049000 } from './migrations/1755900049000-MarketingStudio'
import { MarketingTemplates1755900050000 } from './migrations/1755900050000-MarketingTemplates'
import { MarketingIntake1755900051000 } from './migrations/1755900051000-MarketingIntake'
import { MarketingOwnOffers1755900052000 } from './migrations/1755900052000-MarketingOwnOffers'
import { OperatorDomains1755900053000 } from './migrations/1755900053000-OperatorDomains'
import { LeadAutoStatuses1755900054000 } from './migrations/1755900054000-LeadAutoStatuses'
import { Tasks1755900055000 } from './migrations/1755900055000-Tasks'
import { TaskEntity, TaskEventEntity } from '~/modules/tasks/task.entities'
import { Notes1755900056000 } from './migrations/1755900056000-Notes'
import { NoteAckEntity, NoteEntity } from '~/modules/notes/note.entities'
import { UzumPayments1755900058000 } from './migrations/1755900058000-UzumPayments'
import { OrderBalanceDue1755900059000 } from './migrations/1755900059000-OrderBalanceDue'
import { PhoneLogin1755900060000 } from './migrations/1755900060000-PhoneLogin'
import { SmsMessages1755900061000 } from './migrations/1755900061000-SmsMessages'
import { TaskParents1755900063000 } from './migrations/1755900063000-TaskParents'
import { OperatorItour1755900064000 } from './migrations/1755900064000-OperatorItour'
import { PushDevices1755900065000 } from './migrations/1755900065000-PushDevices'
import { MediaSubfolders1755900066000 } from './migrations/1755900066000-MediaSubfolders'
import { WebPush1755900067000 } from './migrations/1755900067000-WebPush'
import { OperatorRateHistory1755900068000 } from './migrations/1755900068000-OperatorRateHistory'
import { OrderSigning1755900069000 } from './migrations/1755900069000-OrderSigning'
import { Hotels1755900070000 } from './migrations/1755900070000-Hotels'
import { FiscalReceipts1755900071000 } from './migrations/1755900071000-FiscalReceipts'
import { DocumentViews1755900072000 } from './migrations/1755900072000-DocumentViews'
import { EsimPayments1755900073000 } from './migrations/1755900073000-EsimPayments'
import { EmailCodes1755900074000 } from './migrations/1755900074000-EmailCodes'
import { UploadNames1755900075000 } from './migrations/1755900075000-UploadNames'
import { UploadNamesAgain1755900076000 } from './migrations/1755900076000-UploadNamesAgain'
import { UserExtraAccess1755900079000 } from './migrations/1755900079000-UserExtraAccess'
import { HotelEntity, HotelEventEntity, SupplierHotelEntity } from '~/modules/hotels/hotel.entities'
import { LegalVersionEntity, OrderSignatureEntity, OrderTravellerEntity, SigningEventEntity } from '~/modules/signing/signing.entities'
import { PushDeviceEntity, PushReminderEntity, PushSendEntity } from '~/modules/push/push.entities'
import { SmsMessageEntity } from '~/shared/messaging/sms-message.entity'
import { UzumPaymentEntity } from '~/modules/uzum/uzum-payment.entity'
import { SamoOperators1755900045000 } from './migrations/1755900045000-SamoOperators'
import { KazunionOperator1755900046000 } from './migrations/1755900046000-KazunionOperator'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export const databaseOptions = (): DataSourceOptions => {
  loadEnv()

  const url = process.env.DATABASE_URL

  if (!url) {
    throw new Error('DATABASE_URL is not set — see .env.example')
  }

  return {
    type: 'postgres',
    url,
    entities: [
      UserEntity, SessionEntity, VerificationCodeEntity,
      ContentLayoutEntity, ContentListEntity, ContentItemEntity,
      ContentItemTranslationEntity, ContentSectionEntity, ContentSectionTranslationEntity,
      ContentBannerEntity, ContentBannerTranslationEntity, ContentPageEntity,
      PostEntity, PostTranslationEntity, ContactMessageEntity, LeadEntity, LeadEventEntity, OrderEntity, OrderEventEntity, OrderDocumentEntity, DocumentViewEntity, OrderItemEntity, PaymentEntity, FiscalReceiptEntity, EsimPurchaseEntity, EsimPaymentEntity, TravellerEntity, ConversationEntity, MessageEntity, OperatorEntity, OperatorRateEntity,
      PointsTierEntity, PointsSettingsEntity, PointsTransactionEntity,
      MediaFileEntity, MediaFolderEntity, MarketingSelectionEntity, MarketingSettingsEntity, MarketingTemplateEntity, MarketingBotLinkEntity,
      TaskEntity, TaskEventEntity,
      NoteEntity, NoteAckEntity,
      UzumPaymentEntity,
      SmsMessageEntity,
      PushDeviceEntity, PushSendEntity, PushReminderEntity,
      OrderTravellerEntity, OrderSignatureEntity, SigningEventEntity, LegalVersionEntity,
      HotelEntity, SupplierHotelEntity, HotelEventEntity,
    ],
    migrations: [
      Auth1755900000000, Content1755900001000, ItemBadges1755900002000, Banner1755900003000,
      BannerSubtitle1755900004000,
      Posts1755900005000,
      PostAuthor1755900006000,
      SectionPosts1755900007000,
      Leads1755900008000,
      LeadOrders1755900009000,
      LeadPassport1755900010000,
      PostTour1755900011000,
      Orders1755900012000,
      ClientFields1755900013000,
      Operators1755900014000,
      MediaTitles1755900015000,
      MediaFolders1755900016000,
      OrderDocuments1755900017000,
      LeadUser1755900018000,
      Points1755900019000,
      ComplianceFields1755900020000,
      UserConsent1755900021000,
      ContentBlocks1755900022000,
      DropSectionVariant1755900023000,
      PageBuilder1755900025000,
      RichBlocks1755900026000,
      HomeBlocks1755900027000,
      PrestigeOperator1755900028000,
      LeadOwnership1755900029000,
      OrderItems1755900030000,
      Payments1755900031000,
      ConfirmationRule1755900032000, EsimPurchases1755900033000, LeadCustomerLink1755900034000, Archive1755900035000, ClientAccount1755900036000, Messages1755900037000, PaymentRates1755900038000, LeadTrips1755900039000, LeadParty1755900040000, MessageQuotes1755900041000, FlykhivaOperator1755900042000, StaffArchive1755900043000, ContentItemIcon1755900044000, SamoOperators1755900045000, KazunionOperator1755900046000, ReviewFields1755900047000, MarketingSelections1755900048000, MarketingStudio1755900049000, MarketingTemplates1755900050000, MarketingIntake1755900051000, MarketingOwnOffers1755900052000, OperatorDomains1755900053000, LeadAutoStatuses1755900054000, Tasks1755900055000, Notes1755900056000, UzumPayments1755900058000, OrderBalanceDue1755900059000, PhoneLogin1755900060000, SmsMessages1755900061000, TaskParents1755900063000, OperatorItour1755900064000, PushDevices1755900065000, MediaSubfolders1755900066000, WebPush1755900067000, OperatorRateHistory1755900068000, OrderSigning1755900069000, Hotels1755900070000, FiscalReceipts1755900071000, DocumentViews1755900072000, EsimPayments1755900073000, EmailCodes1755900074000, UploadNames1755900075000, UploadNamesAgain1755900076000, UserExtraAccess1755900079000,
    ],
    synchronize: false,
    migrationsRun: false,
    logging: process.env.DATABASE_LOGGING === '1',
    ssl: process.env.DATABASE_SSL === '0' ? undefined : { rejectUnauthorized: false },
    extra: {
      max: Number(process.env.DATABASE_POOL_MAX ?? 5),
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
    },
  }
}

export default new DataSource(databaseOptions())
