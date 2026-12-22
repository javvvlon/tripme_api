import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Entity('document_views')
export class DocumentViewEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string

  @Column({ name: 'document_id', type: 'uuid' })
  documentId!: string

  @Index()
  @Column({ name: 'order_id', type: 'uuid' })
  orderId!: string

  @Column({ type: 'text' })
  kind!: string

  @Column({ name: 'viewer_id', type: 'uuid' })
  viewerId!: string

  @Column({ name: 'viewer_role', type: 'text' })
  viewerRole!: string

  @CreateDateColumn({ name: 'viewed_at', type: 'timestamptz' })
  viewedAt!: Date
}
