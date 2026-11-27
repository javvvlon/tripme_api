import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export class UzumPayments1755900058000 implements MigrationInterface {
  name = 'UzumPayments1755900058000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      create table if not exists uzum_payments (
        id uuid primary key default gen_random_uuid(),
        order_id uuid not null references orders(id),
        number text not null unique,
        uzum_order_id text null,
        kind text not null,
        amount_uzs numeric not null,
        state text not null default 'new',
        redirect_url text not null default '',
        payment_id uuid null references order_payments(id),
        refunded_uzs numeric not null default 0,
        reversal_id uuid null references order_payments(id),
        user_id uuid null references users(id),
        error text not null default '',
        created_at timestamptz not null default now(),
        updated_at timestamptz not null default now()
      )
    `)
    await queryRunner.query(`create index if not exists uzum_payments_order_idx on uzum_payments (order_id)`)
    await queryRunner.query(`create unique index if not exists uzum_payments_remote_idx on uzum_payments (uzum_order_id) where uzum_order_id is not null`)
    await queryRunner.query(`alter table operators add column if not exists tin text not null default ''`)
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`alter table operators drop column if exists tin`)
    await queryRunner.query(`drop table if exists uzum_payments`)
  }
}
