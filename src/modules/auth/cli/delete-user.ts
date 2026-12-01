import 'reflect-metadata'
import { NestFactory } from '@nestjs/core'
import { DataSource } from 'typeorm'
import { AppModule } from '~/app.module'
import { normaliseEmail } from '~/modules/auth/repositories/user.repository'
import { UserRole } from '~/modules/auth/contracts/auth'
import { LEAD_PREFIX, ORDER_PREFIX, reference } from '~/shared/helpers/reference'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
function arg(name: string): string | undefined {
  const found = process.argv.find(a => a.startsWith(`--${name}=`))

  return found?.slice(name.length + 3)
}

async function main(): Promise<void> {
  const email = arg('email')
  const execute = process.argv.includes('--execute')

  if (!email) {
    console.error('usage: node dist/modules/auth/cli/delete-user.js --email=… [--execute]')
    process.exit(1)
  }

  const app = await NestFactory.createApplicationContext(AppModule, { logger: false })

  try {
    const db = app.get(DataSource)
    const [user] = await db.query(`select id, email, role, first_name, last_name from users where email = $1`, [normaliseEmail(email)])

    if (!user) {
      console.error(`${email} not found`)
      process.exit(1)
    }

    if (user.role === UserRole.Admin) {
      const [{ n }] = await db.query(`select count(*)::int as n from users where role = 'ADMIN' and archived_at is null and deleted_at is null and id <> $1`, [user.id])

      if (!n) {
        console.error('this is the last admin — make someone else ADMIN first')
        process.exit(1)
      }
    }

    const leads: Array<{ id: string, order_id: number, created_at: Date, why: string }> = await db.query(
      `select id, order_id, created_at, case when user_id = $1 then 'client' else 'manager' end as why
       from leads where user_id = $1 or manager_id = $1 order by order_id`,
      [user.id],
    )
    const leadIds = leads.map(lead => lead.id)
    const orders: Array<{ id: string, order_no: number, created_at: Date }> = await db.query(
      `select id, order_no, created_at from orders where lead_id = any($1::uuid[]) or manager_id = $2 order by order_no`,
      [leadIds, user.id],
    )
    const orderIds = orders.map(order => order.id)
    const [{ payments }] = await db.query(`select count(*)::int as payments from order_payments where order_id = any($1::uuid[])`, [orderIds])

    const name = [user.first_name, user.last_name].filter(Boolean).join(' ')

    console.log(`user:     ${user.email}${name ? ` (${name})` : ''} · ${user.role}`)
    console.log(`leads:    ${leads.length}${leads.length ? ` — ${leads.map(lead => `${reference(LEAD_PREFIX, lead.order_id, lead.created_at)} (${lead.why})`).join(', ')}` : ''}`)
    console.log(`orders:   ${orders.length}${orders.length ? ` — ${orders.map(order => reference(ORDER_PREFIX, order.order_no, order.created_at)).join(', ')}` : ''}`)
    console.log(`payments: ${payments}`)
    console.log('also gone: their chat, travellers, points, sessions; history of the deleted leads and orders')

    if (!execute) {
      console.log('\ndry run — nothing deleted')
      return
    }

    await db.transaction(async (manager) => {
      await manager.query(`update order_payments set reverses_payment_id = null where order_id = any($1::uuid[])`, [orderIds])
      await manager.query(`delete from order_payments where order_id = any($1::uuid[])`, [orderIds])
      await manager.query(`delete from orders where id = any($1::uuid[])`, [orderIds])
      await manager.query(`delete from leads where id = any($1::uuid[])`, [leadIds])
      await manager.query(`delete from users where id = $1`, [user.id])
    })

    console.log(`\ndeleted ${user.email}, ${leads.length} leads, ${orders.length} orders, ${payments} payments`)
  }
  finally {
    await app.close()
  }
}

void main().catch((error) => {
  console.error(String(error))
  process.exit(1)
})
