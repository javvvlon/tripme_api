import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm'
import type { IFiscalLine } from './gateway'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Entity('esim_payments')
export class EsimPaymentEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string

  @Index()
  @Column({ name: 'purchase_id', type: 'uuid' })
  purchaseId!: string

  @Index({ unique: true })
  @Column({ type: 'text' })
  number!: string

  @Column({ type: 'text' })
  gateway!: string

  @Index({ unique: true, where: 'external_id is not null' })
  @Column({ name: 'external_id', type: 'text', nullable: true })
  externalId!: string | null

  @Column({ type: 'text', default: '' })
  url!: string

  @Column({ name: 'amount_uzs', type: 'bigint' })
  amountUzs!: string

  @Column({ name: 'refunded_uzs', type: 'bigint', default: 0 })
  refundedUzs!: string

  @Column({ type: 'text', default: 'new' })
  state!: string

  @Column({ type: 'jsonb', nullable: true })
  fiscal!: IFiscalLine | null

  @Column({ name: 'receipt_url', type: 'text', default: '' })
  receiptUrl!: string

  @Column({ type: 'text', default: '' })
  error!: string

  @Column({ name: 'created_at', type: 'timestamptz', default: () => 'now()' })
  createdAt!: Date

  @Column({ name: 'updated_at', type: 'timestamptz', default: () => 'now()' })
  updatedAt!: Date
}
