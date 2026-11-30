import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export class OperatorItour1755900064000 implements MigrationInterface {
  name = 'OperatorItour1755900064000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`update operators set name = 'iTour', updated_at = now() where slug = 'fstravel' and name = 'FUN&SUN Asia'`)
    await queryRunner.query(`update operators set site_url = 'https://b2b.itour.travel', updated_at = now() where slug = 'fstravel' and site_url = 'https://b2b.fstravel.asia'`)
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`update operators set name = 'FUN&SUN Asia', updated_at = now() where slug = 'fstravel' and name = 'iTour'`)
    await queryRunner.query(`update operators set site_url = 'https://b2b.fstravel.asia', updated_at = now() where slug = 'fstravel' and site_url = 'https://b2b.itour.travel'`)
  }
}
