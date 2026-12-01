import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export class WebPush1755900067000 implements MigrationInterface {
  name = 'WebPush1755900067000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`alter table push_devices add column if not exists p256dh text`)
    await queryRunner.query(`alter table push_devices add column if not exists auth text`)
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`delete from push_devices where platform = 'web'`)
    await queryRunner.query(`alter table push_devices drop column if exists auth`)
    await queryRunner.query(`alter table push_devices drop column if exists p256dh`)
  }
}
