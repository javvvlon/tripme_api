import { Column, Entity, PrimaryColumn } from 'typeorm'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Entity('operator_rates')
export class OperatorRateEntity {
  @PrimaryColumn({ type: 'text' })
  operator!: string

  @PrimaryColumn({ type: 'date' })
  day!: string

  @PrimaryColumn({ type: 'text' })
  currency!: string

  @Column({ type: 'numeric', precision: 14, scale: 4 })
  rate!: string

  @Column({ name: 'captured_at', type: 'timestamptz', default: () => 'now()' })
  capturedAt!: Date
}
