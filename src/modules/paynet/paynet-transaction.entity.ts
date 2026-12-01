import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Entity('paynet_transactions')
export class PaynetTransactionEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string

  @Column({ name: 'provider_trn_id', type: 'bigint', generated: 'increment' })
  providerTrnId!: string

  @Index({ unique: true })
  @Column({ name: 'paynet_id', type: 'bigint' })
  paynetId!: string

  @Column({ name: 'service_id', type: 'int' })
  serviceId!: number

  @Index()
  @Column({ name: 'order_id', type: 'uuid' })
  orderId!: string

  @Column({ name: 'order_no', type: 'bigint' })
  orderNo!: string

  @Column({ name: 'amount_tiyin', type: 'bigint' })
  amountTiyin!: string

  @Column({ type: 'int' })
  state!: number

  @Column({ name: 'payment_id', type: 'uuid', nullable: true })
  paymentId!: string | null

  @Column({ name: 'reversal_id', type: 'uuid', nullable: true })
  reversalId!: string | null

  @Column({ name: 'paynet_time', type: 'timestamptz', nullable: true })
  paynetTime!: Date | null

  @Index()
  @Column({ name: 'performed_at', type: 'timestamptz', default: () => 'now()' })
  performedAt!: Date

  @Column({ name: 'cancelled_at', type: 'timestamptz', nullable: true })
  cancelledAt!: Date | null

  @Column({ type: 'jsonb', default: () => `'{}'` })
  fields!: Record<string, unknown>
}
