import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export class PushDevices1755900065000 implements MigrationInterface {
  name = 'PushDevices1755900065000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      create table if not exists push_devices (
        id           uuid primary key default gen_random_uuid(),
        user_id      uuid        not null references users(id) on delete cascade,
        platform     text        not null default 'ios',
        token        text        not null,
        locale       text        not null default 'ru',
        last_seen_at timestamptz not null default now(),
        created_at   timestamptz not null default now()
      )
    `)
    await queryRunner.query(`create unique index if not exists push_devices_token_key on push_devices (token)`)
    await queryRunner.query(`create index if not exists push_devices_user_idx on push_devices (user_id)`)

    await queryRunner.query(`
      create table if not exists push_sends (
        id           uuid primary key default gen_random_uuid(),
        user_id      uuid        references users(id) on delete set null,
        token_suffix text        not null default '',
        kind         text        not null,
        order_id     uuid        references orders(id) on delete set null,
        status       text        not null,
        reason       text,
        created_at   timestamptz not null default now()
      )
    `)
    await queryRunner.query(`create index if not exists push_sends_user_idx on push_sends (user_id, created_at)`)
    await queryRunner.query(`create index if not exists push_sends_order_idx on push_sends (order_id) where order_id is not null`)

    await queryRunner.query(`
      create table if not exists push_reminders (
        dedupe_key text primary key,
        order_id   uuid        not null references orders(id) on delete cascade,
        created_at timestamptz not null default now()
      )
    `)
    await queryRunner.query(`create index if not exists push_reminders_order_idx on push_reminders (order_id)`)
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`drop table if exists push_reminders`)
    await queryRunner.query(`drop table if exists push_sends`)
    await queryRunner.query(`drop table if exists push_devices`)
  }
}
