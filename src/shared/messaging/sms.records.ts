import { Logger } from '@nestjs/common'
import { In, MoreThan } from 'typeorm'
import type { Repository } from 'typeorm'
import { SmsMessageEntity } from './sms-message.entity'
import type { IDeliveryUpdate } from './sms.rules'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export interface ISmsStart {
  provider: string
  kind: string
  phoneKey: string
  parts: number
}

export interface ISmsFinish {
  providerId?: string
  status: string
  error?: string | null
}

export interface ISmsRecords {
  start(row: ISmsStart): Promise<string | null>
  finish(id: string, changes: ISmsFinish): Promise<void>
  delivered(provider: string, update: IDeliveryUpdate, ref: string | null): Promise<number>
  lastStatus(kind: string, phoneKey: string, since: Date): Promise<string | null>
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export class SmsRecords implements ISmsRecords {
  private readonly logger = new Logger('SmsRecords')

  constructor(private readonly rows: Repository<SmsMessageEntity>) {}

  async start(row: ISmsStart): Promise<string | null> {
    try {
      const saved = await this.rows.save(this.rows.create({ ...row, status: 'sending', providerId: null, error: null }))

      return saved.id
    }
    catch (error) {
      this.logger.warn(`sms not recorded: ${error instanceof Error ? error.message : String(error)}`)

      return null
    }
  }

  async finish(id: string, changes: ISmsFinish): Promise<void> {
    try {
      await this.rows.update({ id }, changes)
    }
    catch (error) {
      this.logger.warn(`sms ${id} not updated: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  async delivered(provider: string, update: IDeliveryUpdate, ref: string | null): Promise<number> {
    const changes = { status: update.status, ...(update.parts ? { parts: update.parts } : {}) }

    if (ref && UUID.test(ref)) {
      const { affected } = await this.rows.update({ id: ref, provider }, changes)

      if (affected) return affected
    }

    if (!update.providerIds.length) return 0

    const { affected } = await this.rows.update({ provider, providerId: In(update.providerIds) }, changes)

    return affected ?? 0
  }

  async lastStatus(kind: string, phoneKey: string, since: Date): Promise<string | null> {
    try {
      const row = await this.rows.findOne({
        where: { kind, phoneKey, createdAt: MoreThan(since) },
        order: { createdAt: 'DESC' },
        select: { id: true, status: true },
      })

      return row?.status ?? null
    }
    catch {
      return null
    }
  }
}
