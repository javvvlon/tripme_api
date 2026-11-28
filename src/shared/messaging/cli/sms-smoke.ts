import { MemoryStore } from '~/shared/cache/cache.store'
import { EskizClient } from '~/shared/messaging/eskiz/eskiz.client'
import { eskizConfig } from '~/shared/messaging/eskiz/eskiz.config'
import { isProductionDatabase, maskPhone } from '~/shared/messaging/sms.rules'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const TEST_TEXT = 'Это тест от Eskiz'

function arg(name: string): string | undefined {
  const args = process.argv.slice(2)
  const inline = args.find(value => value.startsWith(`--${name}=`))

  if (inline) return inline.slice(name.length + 3)

  const index = args.indexOf(`--${name}`)

  return index >= 0 ? args[index + 1] : undefined
}

const pick = (body: Record<string, unknown> | null, ...path: string[]): unknown =>
  path.reduce<unknown>((value, key) => value && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined, body)

async function main(): Promise<void> {
  if (isProductionDatabase(process.env.DATABASE_URL)) {
    console.error('refusing: DATABASE_URL points at a non-local database; run this without the production environment loaded')
    process.exit(1)
  }

  const to = (arg('to') ?? '').replace(/\D/g, '')

  if (!/^998\d{9}$/.test(to)) {
    console.error('usage: ESKIZ_EMAIL=… ESKIZ_PASSWORD=… npm run sms:smoke -- --to 998XXXXXXXXX')
    process.exit(1)
  }

  const config = eskizConfig(process.env)

  if (!config) {
    console.error('refusing: ESKIZ_EMAIL and ESKIZ_PASSWORD must be set in the environment')
    process.exit(1)
  }

  const client = new EskizClient(config, new MemoryStore())
  const account = await client.account()
  const nicknames = await client.nicknames()

  console.log(`account: ${String(pick(account, 'data', 'email') ?? pick(account, 'email') ?? '?')}`)
  console.log(`balance: ${String(pick(account, 'data', 'balance') ?? pick(account, 'balance') ?? '?')}`)
  console.log(`nicknames: ${JSON.stringify(pick(nicknames, 'data') ?? nicknames)}`)
  console.log(`sender: ${config.from}`)

  const { id } = await client.send(to, TEST_TEXT, null)

  console.log(`sent "${TEST_TEXT}" to ${maskPhone(to)} — Eskiz id ${id}`)

  await new Promise(resolve => setTimeout(resolve, 5000))

  const status = await client.status(id).catch((error: unknown) => ({ error: error instanceof Error ? error.message : String(error) }))

  console.log(`status after 5 s: ${JSON.stringify(pick(status as Record<string, unknown>, 'data') ?? status)}`)
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
})
