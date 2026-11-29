import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export class TaskParents1755900063000 implements MigrationInterface {
  name = 'TaskParents1755900063000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`alter table tasks add column if not exists parent_id uuid null references tasks(id) on delete set null`)
    await queryRunner.query(`create index if not exists tasks_parent_idx on tasks (parent_id)`)
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`drop index if exists tasks_parent_idx`)
    await queryRunner.query(`alter table tasks drop column if exists parent_id`)
  }
}
