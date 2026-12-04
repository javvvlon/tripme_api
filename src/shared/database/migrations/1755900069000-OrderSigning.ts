import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * @author Javlon Khalimjonov
 */
export class OrderSigning1755900069000 implements MigrationInterface {
  name = 'OrderSigning1755900069000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`alter table orders add column if not exists cancellation_terms text not null default ''`)
    await queryRunner.query(`alter table operators add column if not exists cancellation_terms text not null default ''`)

    await queryRunner.query(`
      create table if not exists order_travellers (
        id                  uuid        primary key default gen_random_uuid(),
        order_id            uuid        not null references orders (id),
        position            int         not null default 0,
        first_name          text        not null default '',
        last_name           text        not null default '',
        birth_date          date,
        gender              text        not null default '',
        citizenship         text        not null default '',
        passport_number     text        not null default '',
        passport_expires_at date,
        source_traveller_id uuid,
        created_at          timestamptz not null default now(),
        updated_at          timestamptz not null default now()
      )
    `)
    await queryRunner.query(`create index if not exists order_travellers_order_idx on order_travellers (order_id, position)`)

    await queryRunner.query(`
      create table if not exists order_signatures (
        id            uuid        primary key default gen_random_uuid(),
        order_id      uuid        not null references orders (id),
        version       int         not null,
        status        text        not null,
        snapshot      jsonb       not null,
        snapshot_hash text        not null,
        total_uzs     numeric,
        deposit_uzs   numeric,
        sent_by       uuid,
        sent_at       timestamptz not null default now(),
        signed_at     timestamptz,
        closed_at     timestamptz,
        closed_by     uuid,
        event_id      uuid,
        document_id   uuid,
        unique (order_id, version)
      )
    `)
    await queryRunner.query(`create index if not exists order_signatures_open_idx on order_signatures (order_id, status)`)

    await queryRunner.query(`
      create table if not exists legal_versions (
        id            uuid        primary key default gen_random_uuid(),
        doc           text        not null,
        locale        text        not null,
        version       int         not null,
        sha256        text        not null,
        title         text        not null default '',
        body          text        not null,
        first_seen_at timestamptz not null default now(),
        unique (doc, locale, sha256)
      )
    `)

    await queryRunner.query(`
      create table if not exists signing_events (
        id                 uuid        primary key,
        signature_id       uuid        not null,
        order_id           uuid        not null,
        order_ref          text        not null,
        version            int         not null,
        user_id            uuid,
        phone              text        not null,
        channel            text        not null,
        otp_session_id     uuid,
        code_hmac          text        not null,
        signed_at          timestamptz not null,
        ip                 text        not null default '',
        user_agent         text        not null default '',
        offer_version_id   uuid        not null,
        privacy_version_id uuid        not null,
        snapshot_hash      text        not null,
        cancellation_terms text        not null,
        consents           jsonb       not null,
        total_uzs          numeric
      )
    `)
    await queryRunner.query(`create index if not exists signing_events_order_idx on signing_events (order_id)`)
    await queryRunner.query(`create index if not exists signing_events_signature_idx on signing_events (signature_id)`)

    await queryRunner.query(`
      create or replace function signing_events_append_only() returns trigger language plpgsql as $$
      begin
        raise exception 'signing_events is append-only';
      end
      $$
    `)
    await queryRunner.query(`drop trigger if exists signing_events_append_only on signing_events`)
    await queryRunner.query(`
      create trigger signing_events_append_only
      before update or delete on signing_events
      for each row execute function signing_events_append_only()
    `)
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`drop trigger if exists signing_events_append_only on signing_events`)
    await queryRunner.query(`drop function if exists signing_events_append_only()`)
    await queryRunner.query(`drop table if exists signing_events`)
    await queryRunner.query(`drop table if exists legal_versions`)
    await queryRunner.query(`drop table if exists order_signatures`)
    await queryRunner.query(`drop table if exists order_travellers`)
    await queryRunner.query(`alter table operators drop column if exists cancellation_terms`)
    await queryRunner.query(`alter table orders drop column if exists cancellation_terms`)
  }
}
