import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export class OperatorRateHistory1755900068000 implements MigrationInterface {
  name = 'OperatorRateHistory1755900068000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      create table if not exists operator_rates (
        operator    text          not null,
        day         date          not null,
        currency    text          not null,
        rate        numeric(14,4) not null,
        captured_at timestamptz   not null default now(),
        primary key (operator, day, currency)
      )
    `)
    await queryRunner.query(`alter table operators add column if not exists contract_rates jsonb not null default '{}'::jsonb`)
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`alter table operators drop column if exists contract_rates`)
    await queryRunner.query(`drop table if exists operator_rates`)
  }
}
