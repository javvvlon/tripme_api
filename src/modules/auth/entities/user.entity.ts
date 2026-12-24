import { Column, CreateDateColumn, Entity, Index, OneToMany, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm'
import { UserRole } from '~/modules/auth/contracts/auth'
import type { ExtraAccess } from '~/modules/auth/rules/access.rules'
import { SessionEntity } from './session.entity'
import { VerificationCodeEntity } from './verification-code.entity'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Entity('users')
export class UserEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string

  @Index({ unique: true })
  @Column({ type: 'text', nullable: true })
  email!: string | null

  @Column({ name: 'email_added_at', type: 'timestamptz', nullable: true })
  emailAddedAt!: Date | null

  @Column({ name: 'password_hash', type: 'text', nullable: true, select: false })
  passwordHash!: string | null

  @Column({ name: 'first_name', type: 'text', default: '' })
  firstName!: string

  @Column({ name: 'last_name', type: 'text', default: '' })
  lastName!: string

  @Column({ name: 'phone_number', type: 'text', default: '' })
  phoneNumber!: string

  @Column({ type: 'text', default: UserRole.Client })
  role!: UserRole

  @Column({ name: 'extra_access', type: 'text', array: true, default: '{}' })
  extraAccess!: ExtraAccess[]

  @Column({ name: 'is_verified', type: 'boolean', default: false })
  isVerified!: boolean

  @Column({ name: 'consent_at', type: 'timestamptz', nullable: true })
  consentAt!: Date | null

  @Column({ name: 'phone_verified_at', type: 'timestamptz', nullable: true })
  phoneVerifiedAt!: Date | null

  @Column({ name: 'deleted_at', type: 'timestamptz', nullable: true })
  deletedAt!: Date | null

  @Column({ name: 'archived_at', type: 'timestamptz', nullable: true })
  archivedAt!: Date | null

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date

  @OneToMany(() => SessionEntity, session => session.user)
  sessions!: SessionEntity[]

  @OneToMany(() => VerificationCodeEntity, code => code.user)
  verificationCodes!: VerificationCodeEntity[]
}
