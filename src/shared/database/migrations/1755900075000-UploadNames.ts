import type { MigrationInterface, QueryRunner } from 'typeorm'
import { repairedFileName, repairedUploadNote } from '~/shared/helpers/file-name'

/**
 * @author Javlon Khalimjonov
 */
export class UploadNames1755900075000 implements MigrationInterface {
  name = 'UploadNames1755900075000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    const documents = await queryRunner.query(`select id, name from order_documents`) as Array<{ id: string, name: string }>

    for (const document of documents) {
      const name = repairedFileName(document.name)

      if (name) await queryRunner.query(`update order_documents set name = $1 where id = $2`, [name, document.id])
    }

    const messages = await queryRunner.query(`
      select id, body from messages
      where author_role = 'client' and body like '%«%»%' and body like '%ORD-%'
    `) as Array<{ id: string, body: string }>

    for (const message of messages) {
      const body = repairedUploadNote(message.body)

      if (body) await queryRunner.query(`update messages set body = $1 where id = $2`, [body, message.id])
    }
  }

  public async down(): Promise<void> {}
}
