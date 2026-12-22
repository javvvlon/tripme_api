import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export class EsimPayments1755900073000 implements MigrationInterface {
  name = 'EsimPayments1755900073000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      alter table esim_purchases
        add column if not exists idempotency_key    text,
        add column if not exists request_hash       text        not null default '',
        add column if not exists commission_percent numeric     not null default 0,
        add column if not exists offer_accepted_at  timestamptz,
        add column if not exists final_accepted_at  timestamptz,
        add column if not exists issue_started_at   timestamptz,
        add column if not exists refunded_at        timestamptz,
        add column if not exists events             jsonb       not null default '[]'::jsonb
    `)
    await queryRunner.query(`create unique index if not exists esim_purchases_idempotency_idx on esim_purchases (idempotency_key) where idempotency_key is not null`)
    await queryRunner.query(`create index if not exists esim_purchases_open_idx on esim_purchases (status, issue_started_at) where status in ('paid', 'issue_failed')`)
    await queryRunner.query(`update esim_purchases set issue_started_at = coalesce(paid_at, updated_at) where status = 'paid' and issue_started_at is null`)

    await queryRunner.query(`
      create table if not exists esim_payments (
        id           uuid        primary key default gen_random_uuid(),
        purchase_id  uuid        not null references esim_purchases (id) on delete cascade,
        number       text        not null unique,
        gateway      text        not null,
        external_id  text,
        url          text        not null default '',
        amount_uzs   bigint      not null,
        refunded_uzs bigint      not null default 0,
        state        text        not null default 'new',
        fiscal       jsonb,
        receipt_url  text        not null default '',
        error        text        not null default '',
        created_at   timestamptz not null default now(),
        updated_at   timestamptz not null default now()
      )
    `)
    await queryRunner.query(`create index if not exists esim_payments_purchase_idx on esim_payments (purchase_id)`)
    await queryRunner.query(`create index if not exists esim_payments_state_idx on esim_payments (state, updated_at)`)
    await queryRunner.query(`create unique index if not exists esim_payments_external_idx on esim_payments (external_id) where external_id is not null`)

    await queryRunner.query(`
      insert into operators (slug, name, connection, is_enabled, position)
      values ('sup-022', 'SUP-022', 'mirror', false, 22)
      on conflict (slug) do nothing
    `)
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`delete from operators where slug = 'sup-022'`)
    await queryRunner.query(`drop table if exists esim_payments`)
    await queryRunner.query(`drop index if exists esim_purchases_open_idx`)
    await queryRunner.query(`drop index if exists esim_purchases_idempotency_idx`)
    await queryRunner.query(`
      alter table esim_purchases
        drop column if exists events,
        drop column if exists refunded_at,
        drop column if exists issue_started_at,
        drop column if exists final_accepted_at,
        drop column if exists offer_accepted_at,
        drop column if exists commission_percent,
        drop column if exists request_hash,
        drop column if exists idempotency_key
    `)
  }
}
