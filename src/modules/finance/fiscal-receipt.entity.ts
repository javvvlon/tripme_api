import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Entity('fiscal_receipts')
export class FiscalReceiptEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string

  @Index({ unique: true })
  @Column({ name: 'payment_id', type: 'uuid' })
  paymentId!: string

  @Index()
  @Column({ name: 'order_id', type: 'uuid' })
  orderId!: string

  @Column({ type: 'text' })
  kind!: string

  @Column({ type: 'text' })
  url!: string

  @Column({ name: 'terminal_id', type: 'text', default: '' })
  terminalId!: string

  @Column({ name: 'receipt_number', type: 'text', default: '' })
  receiptNumber!: string

  @Column({ name: 'fiscal_sign', type: 'text', default: '' })
  fiscalSign!: string

  @Column({ name: 'issued_at', type: 'timestamptz', nullable: true })
  issuedAt!: Date | null

  @Column({ type: 'text', default: 'manual' })
  source!: string

  @Column({ name: 'recorded_by', type: 'uuid', nullable: true })
  recordedBy!: string | null

  @Column({ name: 'created_at', type: 'timestamptz', default: () => 'now()' })
  createdAt!: Date

  @Column({ name: 'updated_at', type: 'timestamptz', default: () => 'now()' })
  updatedAt!: Date
}
