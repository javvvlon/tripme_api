import { describe, expect, it } from 'vitest'
import { paynetConfig } from './paynet.config'
import {
  PaynetError,
  PaynetFault,
  authorized,
  clientIp,
  maskName,
  orderNumberOf,
  parseStamp,
  paynetIdOf,
  requestOf,
  tashkentDay,
  tashkentStamp,
  tiyinOf,
} from './paynet.rules'

const basic = (login: string, password: string) => `Basic ${Buffer.from(`${login}:${password}`).toString('base64')}`

const faultOf = (run: () => unknown): PaynetError | null => {
  try {
    run()

    return null
  }
  catch (error) {
    return error instanceof PaynetFault ? error.code : null
  }
}

describe('paynet rules', () => {
  it('reads every date format the spec uses as Tashkent time', () => {
    const expected = '2021-06-16T04:43:56.000Z'

    expect(parseStamp('2021-06-16 09:43:56')?.toISOString()).toBe(expected)
    expect(parseStamp('16.06.2021 09:43:56')?.toISOString()).toBe(expected)
    expect(parseStamp('Wed Jun 16 09:43:56 UZT 2021')?.toISOString()).toBe(expected)
    expect(parseStamp('not a date')).toBeNull()
  })

  it('writes timestamps in Tashkent time', () => {
    const at = new Date('2026-10-22T19:30:00Z')

    expect(tashkentStamp(at)).toBe('2026-10-23 00:30:00')
    expect(tashkentDay(at)).toBe('2026-10-23')
  })

  it('takes the order number from the field or any value, with or without the ORD prefix', () => {
    expect(orderNumberOf({ order_id: '1025' }, 'order_id')).toBe(1025)
    expect(orderNumberOf({ order_id: 'ORD-2026-1025' }, 'order_id')).toBe(1025)
    expect(orderNumberOf({ client_id: 634247 }, 'order_id')).toBe(634247)
    expect(orderNumberOf({ order_id: '' }, 'order_id')).toBeNull()
    expect(orderNumberOf(null, 'order_id')).toBeNull()
  })

  it('accepts only positive whole tiyin amounts and real transaction ids', () => {
    expect(tiyinOf(100000)).toBe(100000)
    expect(tiyinOf('250000')).toBe(250000)
    expect(tiyinOf(0)).toBeNull()
    expect(tiyinOf(12.5)).toBeNull()
    expect(paynetIdOf(12345678900)).toBe('12345678900')
    expect(paynetIdOf('0')).toBeNull()
    expect(paynetIdOf('abc')).toBeNull()
  })

  it('shows only the first name and the initial of the last name', () => {
    expect(maskName('Азиз', 'Каримов')).toBe('Азиз К.')
    expect(maskName('Азиз', '')).toBe('Азиз')
    expect(maskName('', '')).toBe('Клиент TripMe')
  })

  it('checks the Basic login and password', () => {
    expect(authorized(basic('tripme_paynet', 's3cret'), 'tripme_paynet', 's3cret')).toBe(true)
    expect(authorized(basic('tripme_paynet', 'wrong'), 'tripme_paynet', 's3cret')).toBe(false)
    expect(authorized(undefined, 'tripme_paynet', 's3cret')).toBe(false)
    expect(authorized(basic('', ''), '', '')).toBe(false)
  })

  it('reads the caller address behind the proxy', () => {
    expect(clientIp('213.230.1.2, 10.0.0.1', '10.0.0.9')).toBe('213.230.1.2')
    expect(clientIp(undefined, '::ffff:127.0.0.1')).toBe('127.0.0.1')
  })

  it('validates the JSON-RPC envelope and tolerates spaces in method names', () => {
    expect(requestOf({ jsonrpc: '2.0', id: 1, method: ' CancelTransaction', params: {} }).method).toBe('CancelTransaction')
    expect(faultOf(() => requestOf({ id: 1, params: {} }))).toBe(PaynetError.InvalidRequest)
    expect(faultOf(() => requestOf({ id: 1, method: 'Refund', params: {} }))).toBe(PaynetError.MethodNotFound)
    expect(faultOf(() => requestOf({ id: 1, method: 'GetInformation' }))).toBe(PaynetError.MissingParams)
  })

  it('stays off until the switch and both credentials are set', () => {
    expect(paynetConfig({ PAYNET_ENABLED: '1', PAYNET_LOGIN: 'a' }).enabled).toBe(false)
    expect(paynetConfig({ PAYNET_LOGIN: 'a', PAYNET_PASSWORD: 'b' }).enabled).toBe(false)

    const on = paynetConfig({ PAYNET_ENABLED: '1', PAYNET_LOGIN: 'a', PAYNET_PASSWORD: 'b', PAYNET_ALLOWED_IPS: '1.1.1.1, 2.2.2.2' })

    expect(on.enabled).toBe(true)
    expect(on.allowedIps).toEqual(['1.1.1.1', '2.2.2.2'])
    expect(on.orderServiceId).toBe(1)
  })
})
