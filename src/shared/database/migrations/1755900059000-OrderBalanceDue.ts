import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export class OrderBalanceDue1755900059000 implements MigrationInterface {
  name = 'OrderBalanceDue1755900059000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`alter table orders add column if not exists balance_due_date date null`)
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`alter table orders drop column if exists balance_due_date`)
  }
}
