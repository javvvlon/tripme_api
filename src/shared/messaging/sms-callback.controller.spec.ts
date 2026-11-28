import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { NotFoundException } from '@nestjs/common'
import { SmsCallbackController } from './sms-callback.controller'
import { SmsRecords } from './sms.records'
import type { IDeliveryUpdate, } from './sms.rules'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const REF = 'a1b2c3d4-0000-4000-8000-000000000001'

class Rows {
  rows = [{ id: REF, provider: 'eskiz', providerId: 'req-1', status: 'waiting', parts: 1 as number | null }]

  async update(where: Record<string, unknown>, changes: Record<string, unknown>): Promise<{ affected: number }> {
    const ids = where.providerId as { value?: unknown } | undefined
    const matching = this.rows.filter(row =>
      row.provider === where.provider
      && (where.id === undefined || row.id === where.id)
      && (ids === undefined || (Array.isArray(ids.value) && ids.value.includes(row.providerId))))

    for (const row of matching) Object.assign(row, changes)

    return { affected: matching.length }
  }
}

let rows: Rows
let controller: SmsCallbackController
let calls: Array<[string, IDeliveryUpdate, string | null]>

beforeEach(() => {
  process.env.ESKIZ_CALLBACK_SECRET = 'cb-secret'
  rows = new Rows()
  calls = []

  const records = new SmsRecords(rows as never)
  const delivered = records.delivered.bind(records)

  records.delivered = async (provider, update, ref) => {
    calls.push([provider, update, ref])

    return delivered(provider, update, ref)
  }

  controller = new SmsCallbackController(records)
})

afterEach(() => {
  delete process.env.ESKIZ_CALLBACK_SECRET
})

describe('Eskiz delivery callback', () => {
  it('answers 404 to a missing or wrong key, and when no secret is set', async () => {
    await expect(controller.callback(undefined, REF, { status: 'DELIVRD' })).rejects.toBeInstanceOf(NotFoundException)
    await expect(controller.callback('wrong', REF, { status: 'DELIVRD' })).rejects.toBeInstanceOf(NotFoundException)

    delete process.env.ESKIZ_CALLBACK_SECRET
    await expect(controller.callback('cb-secret', REF, { status: 'DELIVRD' })).rejects.toBeInstanceOf(NotFoundException)

    expect(calls).toEqual([])
    expect(rows.rows[0].status).toBe('waiting')
  })

  it('updates the message named by ref', async () => {
    expect(await controller.callback('cb-secret', REF, { request_id: 'req-1', status: 'DELIVRD', sms_count: 1 })).toEqual({ ok: true })
    expect(rows.rows[0]).toMatchObject({ status: 'delivered', parts: 1 })
  })

  it('falls back to the Eskiz id when there is no ref', async () => {
    await controller.callback('cb-secret', undefined, { request_id: 'req-1', message_id: '4385062', status: 'UNDELIV', sms_count: '2' })

    expect(rows.rows[0]).toMatchObject({ status: 'undelivered', parts: 2 })
  })

  it('ignores a body it cannot read and still answers 200', async () => {
    expect(await controller.callback('cb-secret', REF, { nothing: true })).toEqual({ ok: true })
    expect(rows.rows[0].status).toBe('waiting')
  })
})
