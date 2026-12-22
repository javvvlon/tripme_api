import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm'
import { UserEntity } from './user.entity'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Entity('verification_codes')
export class VerificationCodeEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string

  @Index()
  @Column({ name: 'user_id', type: 'uuid', nullable: true })
  userId!: string | null

  @ManyToOne(() => UserEntity, user => user.verificationCodes, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({ name: 'user_id' })
  user!: UserEntity | null

  @Column({ name: 'code_hash', type: 'text' })
  codeHash!: string

  @Column({ name: 'expires_at', type: 'timestamptz' })
  expiresAt!: Date

  @Column({ name: 'consumed_at', type: 'timestamptz', nullable: true })
  consumedAt!: Date | null

  @Column({ type: 'text', default: 'email' })
  purpose!: string

  @Column({ type: 'text', default: '' })
  target!: string

  @Column({ type: 'text', default: 'sms' })
  channel!: string

  @Column({ type: 'text', default: '' })
  address!: string

  @Column({ type: 'integer', default: 0 })
  attempts!: number

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date
}
