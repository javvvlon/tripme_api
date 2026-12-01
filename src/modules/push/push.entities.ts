import { Column, Entity, Index, PrimaryColumn, PrimaryGeneratedColumn } from 'typeorm'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Entity('push_devices')
export class PushDeviceEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string

  @Index()
  @Column({ name: 'user_id', type: 'uuid' })
  userId!: string

  @Column({ type: 'text', default: 'ios' })
  platform!: string

  @Index({ unique: true })
  @Column({ type: 'text' })
  token!: string

  @Column({ type: 'text', nullable: true, select: false })
  p256dh!: string | null

  @Column({ type: 'text', nullable: true, select: false })
  auth!: string | null

  @Column({ type: 'text', default: 'ru' })
  locale!: string

  @Column({ name: 'last_seen_at', type: 'timestamptz', default: () => 'now()' })
  lastSeenAt!: Date

  @Column({ name: 'created_at', type: 'timestamptz', default: () => 'now()' })
  createdAt!: Date
}

@Entity('push_sends')
@Index(['userId', 'createdAt'])
export class PushSendEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string

  @Column({ name: 'user_id', type: 'uuid', nullable: true })
  userId!: string | null

  @Column({ name: 'token_suffix', type: 'text', default: '' })
  tokenSuffix!: string

  @Column({ type: 'text' })
  kind!: string

  @Column({ name: 'order_id', type: 'uuid', nullable: true })
  orderId!: string | null

  @Column({ type: 'text' })
  status!: string

  @Column({ type: 'text', nullable: true })
  reason!: string | null

  @Column({ name: 'created_at', type: 'timestamptz', default: () => 'now()' })
  createdAt!: Date
}

@Entity('push_reminders')
export class PushReminderEntity {
  @PrimaryColumn({ name: 'dedupe_key', type: 'text' })
  dedupeKey!: string

  @Index()
  @Column({ name: 'order_id', type: 'uuid' })
  orderId!: string

  @Column({ name: 'created_at', type: 'timestamptz', default: () => 'now()' })
  createdAt!: Date
}
