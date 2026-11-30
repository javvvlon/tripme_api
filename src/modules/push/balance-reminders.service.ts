import { Injectable, Logger } from '@nestjs/common'
import type { OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { In, Repository } from 'typeorm'
import { OrderEntity } from '~/modules/orders/order.entity'
import { OrdersService } from '~/modules/orders/orders.service'
import { tashkentDay } from '~/modules/orders/order-flow'
import { PushReminderEntity } from './push.entities'
import { REMINDER_STATUSES, reminderWindow, remindersDue, remindersOpen } from './push.rules'
import type { IReminder } from './push.rules'
import { PushService } from './push.service'
import { apnsConfig } from './apns/apns.config'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export const REMINDER_MINUTES = 60

@Injectable()
export class BalanceRemindersService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(BalanceRemindersService.name)

  private timer: NodeJS.Timeout | null = null

  private running = false

  constructor(
    @InjectRepository(OrderEntity) private readonly orders: Repository<OrderEntity>,
    @InjectRepository(PushReminderEntity) private readonly reminders: Repository<PushReminderEntity>,
    private readonly ordersService: OrdersService,
    private readonly push: PushService,
  ) {}

  onApplicationBootstrap(): void {
    if (process.env.BALANCE_REMINDERS === 'off' || process.env.NODE_ENV === 'test' || !apnsConfig(process.env)) return

    this.timer = setInterval(() => void this.tick(), REMINDER_MINUTES * 60 * 1000)
    this.timer.unref()

    void this.tick()
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer)
  }

  async remind(now = new Date()): Promise<number> {
    if (!remindersOpen(now)) return 0

    const today = tashkentDay(now)
    const { dueDates, checkIns } = reminderWindow(today)
    const candidates = await this.orders
      .createQueryBuilder('o')
      .where('o.status in (:...statuses)', { statuses: REMINDER_STATUSES })
      .andWhere('o.archivedAt is null')
      .andWhere('o.legacyPaid = false')
      .andWhere('(o.balanceDueDate in (:...dueDates) or (o.balanceDueDate is null and o.checkIn in (:...checkIns)))', { dueDates, checkIns })
      .getMany()

    if (!candidates.length) return 0

    const claimed = await this.reminders.find({ where: { orderId: In(candidates.map(order => order.id)) }, select: { dedupeKey: true } })
    let sent = 0

    for (const reminder of remindersDue(candidates, today, new Set(claimed.map(row => row.dedupeKey)))) {
      if (await this.remindOne(reminder)) sent += 1
    }

    return sent
  }

  private async tick(): Promise<void> {
    if (this.running) return

    this.running = true

    try {
      const sent = await this.remind()

      if (sent) this.logger.log(`sent ${sent} balance reminder(s)`)
    }
    catch (error) {
      this.logger.warn(`balance reminders failed: ${String(error)}`)
    }
    finally {
      this.running = false
    }
  }

  private async remindOne(reminder: IReminder): Promise<boolean> {
    const trip = await this.push.tripOf(reminder.orderId)

    if (!trip || !await this.push.hasDevices(trip.userId)) return false

    const money = await this.ordersService.customerMoney(reminder.orderId).catch(() => null)

    if (!money || money.balanceUzs <= 0) return false
    if (!await this.claim(reminder)) return false

    await this.push.toUser(trip.userId, {
      kind: 'balance_reminder',
      screen: 'trip',
      orderId: reminder.orderId,
      params: { ref: trip.ref, place: trip.place, amountUzs: money.balanceUzs, due: reminder.due, days: reminder.days },
    })

    return true
  }

  private async claim(reminder: IReminder): Promise<boolean> {
    const rows: unknown[] = await this.reminders.query(
      `insert into push_reminders (dedupe_key, order_id) values ($1, $2) on conflict (dedupe_key) do nothing returning dedupe_key`,
      [reminder.key, reminder.orderId],
    )

    return rows.length > 0
  }
}
