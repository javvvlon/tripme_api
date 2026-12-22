import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export class EmailCodes1755900074000 implements MigrationInterface {
  name = 'EmailCodes1755900074000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      alter table verification_codes
        add column if not exists channel text not null default 'sms',
        add column if not exists address text not null default ''
    `)
    await queryRunner.query(`update verification_codes set channel = 'email' where purpose in ('email', 'reset') and channel = 'sms'`)
    await queryRunner.query(`alter table signing_events add column if not exists email text not null default ''`)
    await queryRunner.query(`alter table users add column if not exists email_added_at timestamptz`)
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`alter table users drop column if exists email_added_at`)
    await queryRunner.query(`alter table signing_events drop column if exists email`)
    await queryRunner.query(`
      alter table verification_codes
        drop column if exists address,
        drop column if exists channel
    `)
  }
}
