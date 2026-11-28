import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const PHONE_KEY = `(case when length(regexp_replace(phone_number, '\\D', '', 'g')) = 9
  then '998' || regexp_replace(phone_number, '\\D', '', 'g')
  else regexp_replace(phone_number, '\\D', '', 'g') end)`

export class PhoneLogin1755900060000 implements MigrationInterface {
  name = 'PhoneLogin1755900060000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`alter table users alter column email drop not null`)
    await queryRunner.query(`alter table users alter column password_hash drop not null`)
    await queryRunner.query(`
      create unique index if not exists users_verified_phone_key on users (${PHONE_KEY})
      where phone_verified_at is not null and deleted_at is null and phone_number <> ''
    `)
    await queryRunner.query(`alter table verification_codes alter column user_id drop not null`)
    await queryRunner.query(`alter table verification_codes add column if not exists attempts integer not null default 0`)
    await queryRunner.query(`create index if not exists verification_codes_target_idx on verification_codes (purpose, target, created_at)`)
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`drop index if exists verification_codes_target_idx`)
    await queryRunner.query(`delete from verification_codes where user_id is null`)
    await queryRunner.query(`alter table verification_codes alter column user_id set not null`)
    await queryRunner.query(`alter table verification_codes drop column if exists attempts`)
    await queryRunner.query(`drop index if exists users_verified_phone_key`)
    await queryRunner.query(`update users set email = 'phone-' || id || '@tripme.invalid' where email is null`)
    await queryRunner.query(`update users set password_hash = '' where password_hash is null`)
    await queryRunner.query(`alter table users alter column password_hash set not null`)
    await queryRunner.query(`alter table users alter column email set not null`)
  }
}
