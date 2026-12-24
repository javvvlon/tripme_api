import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export class UserExtraAccess1755900079000 implements MigrationInterface {
  name = 'UserExtraAccess1755900079000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`alter table users add column if not exists extra_access text[] not null default '{}'`)
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`alter table users drop column if exists extra_access`)
  }
}
