import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export class PaynetTransactions1755900057000 implements MigrationInterface {
  name = 'PaynetTransactions1755900057000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      create table if not exists paynet_transactions (
        id uuid primary key default gen_random_uuid(),
        provider_trn_id bigserial not null unique,
        paynet_id bigint not null unique,
        service_id int not null,
        order_id uuid not null references orders(id),
        order_no bigint not null,
        amount_tiyin bigint not null,
        state int not null,
        payment_id uuid null references order_payments(id),
        reversal_id uuid null references order_payments(id),
        paynet_time timestamptz null,
        performed_at timestamptz not null default now(),
        cancelled_at timestamptz null,
        fields jsonb not null default '{}'
      )
    `)
    await queryRunner.query(`create index if not exists paynet_transactions_order_idx on paynet_transactions (order_id)`)
    await queryRunner.query(`create index if not exists paynet_transactions_performed_idx on paynet_transactions (performed_at)`)
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`drop table if exists paynet_transactions`)
  }
}
