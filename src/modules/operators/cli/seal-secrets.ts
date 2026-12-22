import 'reflect-metadata'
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
  api_login: string
}

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply')
  const app = await NestFactory.createApplicationContext(AppModule, { logger: false })
  const say = (line: string): void => void process.stdout.write(`${line}\n`)

  try {
    const db = app.get(DataSource)
    const rows: ISecretRow[] = await db.query('select id, api_key, api_secret, api_login from operators')
    const open = (value: string): boolean => Boolean(value) && !isSealed(value)
    const plain = rows.filter(row => open(row.api_key) || open(row.api_secret) || open(row.api_login))

    say(`${rows.length} operators, ${plain.length} with plaintext credentials`)

    if (!apply) {
      say('dry run: pass --apply to encrypt them')
      return
    }

    for (const row of plain) {
      await db.query('update operators set api_key = $1, api_secret = $2, api_login = $3 where id = $4', [seal(row.api_key), seal(row.api_secret), seal(row.api_login), row.id])
    }

    say(`encrypted ${plain.length}`)
  }
  finally {
    await app.close()
  }
}

void main()
