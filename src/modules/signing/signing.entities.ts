import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm'
import type { ISigningSnapshot, SignatureStatus } from './signing.rules'

/**
 * @author Javlon Khalimjonov
 */
@Entity('order_travellers')
export class OrderTravellerEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string

  @Index()
  @Column({ name: 'order_id', type: 'uuid' })
  orderId!: string

  @Column({ type: 'int', default: 0 })
  position!: number

  @Column({ name: 'first_name', type: 'text', default: '' })
  firstName!: string

  @Column({ name: 'last_name', type: 'text', default: '' })
  lastName!: string

  @Column({ name: 'birth_date', type: 'date', nullable: true })
  birthDate!: string | null

  @Column({ type: 'text', default: '' })
  gender!: string

  @Column({ type: 'text', default: '' })
  citizenship!: string

  @Column({ name: 'passport_number', type: 'text', default: '' })
  passportNumber!: string

  @Column({ name: 'passport_expires_at', type: 'date', nullable: true })
  passportExpiresAt!: string | null

  @Column({ name: 'source_traveller_id', type: 'uuid', nullable: true })
  sourceTravellerId!: string | null

  @Column({ name: 'created_at', type: 'timestamptz', default: () => 'now()' })
  createdAt!: Date

  @Column({ name: 'updated_at', type: 'timestamptz', default: () => 'now()' })
  updatedAt!: Date
}

@Entity('order_signatures')
@Index(['orderId', 'version'], { unique: true })
export class OrderSignatureEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string

  @Index()
  @Column({ name: 'order_id', type: 'uuid' })
  orderId!: string

  @Column({ type: 'int' })
  version!: number

  @Column({ type: 'text' })
  status!: SignatureStatus

  @Column({ type: 'jsonb' })
  snapshot!: ISigningSnapshot

  @Column({ name: 'snapshot_hash', type: 'text' })
  snapshotHash!: string

  @Column({ name: 'total_uzs', type: 'numeric', nullable: true })
  totalUzs!: string | null

  @Column({ name: 'deposit_uzs', type: 'numeric', nullable: true })
  depositUzs!: string | null

  @Column({ name: 'sent_by', type: 'uuid', nullable: true })
  sentBy!: string | null

  @Column({ name: 'sent_at', type: 'timestamptz', default: () => 'now()' })
  sentAt!: Date

  @Column({ name: 'signed_at', type: 'timestamptz', nullable: true })
  signedAt!: Date | null

  @Column({ name: 'closed_at', type: 'timestamptz', nullable: true })
  closedAt!: Date | null

  @Column({ name: 'closed_by', type: 'uuid', nullable: true })
  closedBy!: string | null

  @Column({ name: 'event_id', type: 'uuid', nullable: true })
  eventId!: string | null

  @Column({ name: 'document_id', type: 'uuid', nullable: true })
  documentId!: string | null
}

@Entity('signing_events')
export class SigningEventEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string

  @Index()
  @Column({ name: 'signature_id', type: 'uuid' })
  signatureId!: string

  @Index()
  @Column({ name: 'order_id', type: 'uuid' })
  orderId!: string

  @Column({ name: 'order_ref', type: 'text' })
  orderRef!: string

  @Column({ type: 'int' })
  version!: number

  @Column({ name: 'user_id', type: 'uuid', nullable: true })
  userId!: string | null

  @Column({ type: 'text' })
  phone!: string

  @Column({ type: 'text' })
  channel!: string

  @Column({ type: 'text', default: '' })
  email!: string

  @Column({ name: 'otp_session_id', type: 'uuid', nullable: true })
  otpSessionId!: string | null

  @Column({ name: 'code_hmac', type: 'text' })
  codeHmac!: string

  @Column({ name: 'signed_at', type: 'timestamptz' })
  signedAt!: Date

  @Column({ type: 'text', default: '' })
  ip!: string

  @Column({ name: 'user_agent', type: 'text', default: '' })
  userAgent!: string

  @Column({ name: 'offer_version_id', type: 'uuid' })
  offerVersionId!: string

  @Column({ name: 'privacy_version_id', type: 'uuid' })
  privacyVersionId!: string

  @Column({ name: 'snapshot_hash', type: 'text' })
  snapshotHash!: string

  @Column({ name: 'cancellation_terms', type: 'text' })
  cancellationTerms!: string

  @Column({ type: 'jsonb' })
  consents!: Record<string, boolean>

  @Column({ name: 'total_uzs', type: 'numeric', nullable: true })
  totalUzs!: string | null
}

@Entity('legal_versions')
@Index(['doc', 'locale', 'sha256'], { unique: true })
export class LegalVersionEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string

  @Column({ type: 'text' })
  doc!: string

  @Column({ type: 'text' })
  locale!: string

  @Column({ type: 'int' })
  version!: number

  @Column({ type: 'text' })
  sha256!: string

  @Column({ type: 'text', default: '' })
  title!: string

  @Column({ type: 'text' })
  body!: string

  @Column({ name: 'first_seen_at', type: 'timestamptz', default: () => 'now()' })
  firstSeenAt!: Date
}
