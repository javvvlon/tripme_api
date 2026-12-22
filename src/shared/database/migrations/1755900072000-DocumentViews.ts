import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * @author Javlon Khalimjonov
 */
export class DocumentViews1755900072000 implements MigrationInterface {
  name = 'DocumentViews1755900072000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      create table if not exists document_views (
        id          uuid        primary key default gen_random_uuid(),
        document_id uuid        not null,
        order_id    uuid        not null,
        kind        text        not null,
        viewer_id   uuid        not null,
        viewer_role text        not null,
        viewed_at   timestamptz not null default now()
      )
    `)
    await queryRunner.query(`create index if not exists document_views_order_idx on document_views (order_id, viewed_at desc)`)
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`drop table if exists document_views`)
  }
}
