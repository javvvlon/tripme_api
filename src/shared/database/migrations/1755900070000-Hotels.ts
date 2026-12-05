import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * @author Javlon Khalimjonov
 */
export class Hotels1755900070000 implements MigrationInterface {
  name = 'Hotels1755900070000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      create table if not exists hotels (
        id             uuid             primary key default gen_random_uuid(),
        name           text             not null default '',
        alt_names      text[]           not null default '{}',
        kind           text             not null default 'hotel',
        stars          int,
        country        text             not null default '',
        country_label  text             not null default '',
        resort         text             not null default '',
        address        text             not null default '',
        lat            double precision,
        lng            double precision,
        airport        text             not null default '',
        airport_km     int,
        transfer_min   int,
        check_in       text             not null default '',
        check_out      text             not null default '',
        opened_year    int,
        renovated_year int,
        suits_for      text[]           not null default '{}',
        amenities      jsonb            not null default '{}',
        top_amenities  text[]           not null default '{}',
        beach_line     text             not null default '',
        beach_type     text             not null default '',
        beach_m        int,
        territory_ha   numeric,
        photos         jsonb            not null default '[]',
        texts          jsonb            not null default '{}',
        status         text             not null default 'draft',
        published_at   timestamptz,
        archived_at    timestamptz,
        created_by     uuid,
        updated_by     uuid,
        created_at     timestamptz      not null default now(),
        updated_at     timestamptz      not null default now()
      )
    `)
    await queryRunner.query(`create index if not exists hotels_country_idx on hotels (country)`)
    await queryRunner.query(`create index if not exists hotels_status_idx on hotels (status)`)

    await queryRunner.query(`
      create table if not exists supplier_hotels (
        id                 uuid             primary key default gen_random_uuid(),
        operator           text             not null,
        code               text             not null,
        name               text             not null default '',
        stars              int,
        kind               text,
        country            text             not null default '',
        resort             text             not null default '',
        raw_resort         text             not null default '',
        lat                double precision,
        lng                double precision,
        sample             jsonb            not null default '{}',
        seen_days          jsonb            not null default '{}',
        first_seen_at      timestamptz      not null default now(),
        last_seen_at       timestamptz      not null default now(),
        hotel_id           uuid             references hotels (id),
        state              text             not null default 'pending',
        score              real,
        matched_by         uuid,
        matched_at         timestamptz,
        skipped_until      timestamptz,
        rejected_hotel_ids uuid[]           not null default '{}',
        unique (operator, code)
      )
    `)
    await queryRunner.query(`create index if not exists supplier_hotels_country_idx on supplier_hotels (country)`)
    await queryRunner.query(`create index if not exists supplier_hotels_hotel_idx on supplier_hotels (hotel_id)`)
    await queryRunner.query(`create index if not exists supplier_hotels_state_idx on supplier_hotels (state)`)

    await queryRunner.query(`
      create table if not exists hotel_events (
        id         uuid        primary key default gen_random_uuid(),
        hotel_id   uuid        not null references hotels (id),
        kind       text        not null,
        changes    jsonb       not null default '{}',
        supplier   jsonb,
        actor_id   uuid,
        created_at timestamptz not null default now()
      )
    `)
    await queryRunner.query(`create index if not exists hotel_events_hotel_idx on hotel_events (hotel_id, created_at desc)`)
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`drop table if exists hotel_events`)
    await queryRunner.query(`drop table if exists supplier_hotels`)
    await queryRunner.query(`drop table if exists hotels`)
  }
}
