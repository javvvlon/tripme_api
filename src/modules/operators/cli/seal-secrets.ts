import 'reflect-metadata'
import { Logger } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import { DataSource } from 'typeorm'
import { AppModule } from '~/app.module'
import { isSealed, seal } from '~/shared/helpers/secrets'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
interface ISecretRow {
  id: string
  api_key: string
  api_secret: string
}

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply')
  const app = await NestFactory.createApplicationContext(AppModule, { logger: false })
  const log = new Logger('operators:seal-secrets')

  try {
    const db = app.get(DataSource)
    const rows: ISecretRow[] = await db.query('select id, api_key, api_secret from operators')
    const plain = rows.filter(row => (row.api_key && !isSealed(row.api_key)) || (row.api_secret && !isSealed(row.api_secret)))

    log.log(`${rows.length} operators, ${plain.length} with plaintext credentials`)

    if (!apply) {
      log.log('dry run: pass --apply to encrypt them')
      return
    }

    for (const row of plain) {
      await db.query('update operators set api_key = $1, api_secret = $2 where id = $3', [seal(row.api_key), seal(row.api_secret), row.id])
    }

    log.log(`encrypted ${plain.length}`)
  }
  finally {
    await app.close()
  }
}

void main()
