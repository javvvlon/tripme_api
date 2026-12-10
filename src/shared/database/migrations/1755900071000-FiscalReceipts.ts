import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * @author Javlon Khalimjonov
 */
export class FiscalReceipts1755900071000 implements MigrationInterface {
  name = 'FiscalReceipts1755900071000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      create table if not exists fiscal_receipts (
        id             uuid        primary key default gen_random_uuid(),
        payment_id     uuid        not null references order_payments (id) on delete restrict,
        order_id       uuid        not null references orders (id) on delete restrict,
        kind           text        not null,
        url            text        not null,
        terminal_id    text        not null default '',
        receipt_number text        not null default '',
        fiscal_sign    text        not null default '',
        issued_at      timestamptz,
        source         text        not null default 'manual',
        recorded_by    uuid,
        created_at     timestamptz not null default now(),
        updated_at     timestamptz not null default now()
      )
    `)
    await queryRunner.query(`create unique index if not exists fiscal_receipts_payment_idx on fiscal_receipts (payment_id)`)
    await queryRunner.query(`create index if not exists fiscal_receipts_order_idx on fiscal_receipts (order_id)`)
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`drop table if exists fiscal_receipts`)
  }
}
