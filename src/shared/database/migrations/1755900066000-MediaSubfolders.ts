import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export class MediaSubfolders1755900066000 implements MigrationInterface {
  name = 'MediaSubfolders1755900066000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      alter table media_folders
      add column if not exists parent_id uuid
      references media_folders (id) on delete set null
    `)
    await queryRunner.query(`create index if not exists media_folders_parent_id_idx on media_folders (parent_id)`)
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`drop index if exists media_folders_parent_id_idx`)
    await queryRunner.query(`alter table media_folders drop column if exists parent_id`)
  }
}
