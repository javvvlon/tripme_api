import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export class SmsMessages1755900061000 implements MigrationInterface {
  name = 'SmsMessages1755900061000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      create table if not exists sms_messages (
        id          uuid primary key default gen_random_uuid(),
        provider    text        not null,
        provider_id text,
        kind        text        not null default '',
        phone_key   text        not null default '',
        status      text        not null,
        parts       integer,
        error       text,
        created_at  timestamptz not null default now(),
        updated_at  timestamptz not null default now()
      )
    `)
    await queryRunner.query(`create index if not exists sms_messages_provider_id_idx on sms_messages (provider, provider_id) where provider_id is not null`)
    await queryRunner.query(`create index if not exists sms_messages_phone_key_idx on sms_messages (phone_key, created_at)`)
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`drop table if exists sms_messages`)
  }
}
