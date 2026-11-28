import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Entity('sms_messages')
export class SmsMessageEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string

  @Column({ type: 'text' })
  provider!: string

  @Column({ name: 'provider_id', type: 'text', nullable: true })
  providerId!: string | null

  @Column({ type: 'text', default: '' })
  kind!: string

  @Column({ name: 'phone_key', type: 'text', default: '' })
  phoneKey!: string

  @Column({ type: 'text' })
  status!: string

  @Column({ type: 'integer', nullable: true })
  parts!: number | null

  @Column({ type: 'text', nullable: true })
  error!: string | null

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date
}
