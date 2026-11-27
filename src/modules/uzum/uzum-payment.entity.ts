import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Entity('uzum_payments')
export class UzumPaymentEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string

  @Index()
  @Column({ name: 'order_id', type: 'uuid' })
  orderId!: string

  @Index({ unique: true })
  @Column({ type: 'text' })
  number!: string

  @Index({ unique: true, where: 'uzum_order_id is not null' })
  @Column({ name: 'uzum_order_id', type: 'text', nullable: true })
  uzumOrderId!: string | null

  @Column({ type: 'text' })
  kind!: string

  @Column({ name: 'amount_uzs', type: 'numeric' })
  amountUzs!: string

  @Column({ type: 'text', default: 'new' })
  state!: string

  @Column({ name: 'redirect_url', type: 'text', default: '' })
  redirectUrl!: string

  @Column({ name: 'payment_id', type: 'uuid', nullable: true })
  paymentId!: string | null

  @Column({ name: 'refunded_uzs', type: 'numeric', default: 0 })
  refundedUzs!: string

  @Column({ name: 'reversal_id', type: 'uuid', nullable: true })
  reversalId!: string | null

  @Column({ name: 'user_id', type: 'uuid', nullable: true })
  userId!: string | null

  @Column({ type: 'text', default: '' })
  error!: string

  @Column({ name: 'created_at', type: 'timestamptz', default: () => 'now()' })
  createdAt!: Date

  @Column({ name: 'updated_at', type: 'timestamptz', default: () => 'now()' })
  updatedAt!: Date
}
