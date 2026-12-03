import { describe, expect, it } from 'vitest'
import { DeliveryError } from './messenger'
import { LogMessenger } from './log.messenger'
import { RoutingMessenger } from './routing.messenger'
import { EskizError } from './eskiz/eskiz.client'
import { eskizConfig } from './eskiz/eskiz.config'
import type { ISmsFinish, ISmsRecords, ISmsStart } from './sms.records'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
class Records implements ISmsRecords {
  started: ISmsStart[] = []
  finished: Array<[string, ISmsFinish]> = []

  async start(row: ISmsStart): Promise<string | null> {
    this.started.push(row)

    return 'a1b2c3d4-0000-4000-8000-000000000001'
  }

  async finish(id: string, changes: ISmsFinish): Promise<void> {
    this.finished.push([id, changes])
  }

  async delivered(): Promise<number> {
    return 0
  }

  async lastStatus(): Promise<string | null> {
    return null
  }
}

function setup(options: { fail?: Error, secret?: string, apiUrl?: string, dev?: Array<'sms' | 'email'>, notifications?: boolean } = {}) {
  const sent: Array<{ phone: string, text: string, callback: string | null }> = []
  const records = new Records()
  const client = {
    send: async (phone: string, text: string, callback: string | null) => {
      sent.push({ phone, text, callback })
      if (options.fail) throw options.fail

      return { id: 'eskiz-id-1' }
    },
  }
  const messenger = new RoutingMessenger(new LogMessenger(options.dev ?? []), records, {
    client,
    notifications: options.notifications ?? false,
    callbackSecret: options.secret,
    apiUrl: options.apiUrl,
  })

  return { messenger, sent, records }
}

describe('SMS routing', () => {
  it('opens sms when Eskiz is configured, and only then unless dev mode asks for it', () => {
    expect(setup().messenger.available('sms')).toBe(true)
    expect(setup().messenger.available('email')).toBe(false)
    expect(new RoutingMessenger(new LogMessenger([]), new Records(), null).available('sms')).toBe(false)
    expect(new RoutingMessenger(new LogMessenger(['sms']), new Records(), null).available('sms')).toBe(true)
  })

  it('reads Eskiz from the environment only when both credentials are there', () => {
    expect(eskizConfig({})).toBeNull()
    expect(eskizConfig({ ESKIZ_EMAIL: 'ops@example.uz' })).toBeNull()
    expect(eskizConfig({ ESKIZ_EMAIL: 'ops@example.uz', ESKIZ_PASSWORD: 'p' })).toMatchObject({ from: '4546', baseUrl: 'https://notify.eskiz.uz/api', notifications: false })
    expect(eskizConfig({ ESKIZ_EMAIL: 'a', ESKIZ_PASSWORD: 'p', ESKIZ_FROM: 'TripMe', SMS_NOTIFICATIONS: '1' })).toMatchObject({ from: 'TripMe', notifications: true })
    expect(() => eskizConfig({ ESKIZ_EMAIL: 'a', ESKIZ_PASSWORD: 'p', ESKIZ_BASE_URL: 'http://notify.eskiz.uz/api' })).toThrow()
  })

  it('sends E.164 as twelve digits and records the Eskiz id without the text', async () => {
    const { messenger, sent, records } = setup()

    await messenger.send({ channel: 'sms', to: '+998 90 123-45-67', subject: 'Код TripMe', text: 'Код для входа в TripMe: 482913', kind: 'login_code' })

    expect(sent).toEqual([{ phone: '998901234567', text: 'Код для входа в TripMe: 482913', callback: null }])
    expect(records.started).toEqual([{ provider: 'eskiz', kind: 'login_code', phoneKey: '998901234567', parts: 1 }])
    expect(records.finished).toEqual([['a1b2c3d4-0000-4000-8000-000000000001', { providerId: 'eskiz-id-1', status: 'waiting' }]])
    expect(JSON.stringify(records)).not.toContain('482913')
  })

  it('asks for delivery reports only when both the secret and the public URL are set', async () => {
    const withBoth = setup({ secret: 's3cret', apiUrl: 'https://api.tripme.uz/' })
    const withSecret = setup({ secret: 's3cret' })

    await withBoth.messenger.send({ channel: 'sms', to: '+998901234567', subject: '', text: 'x', kind: 'login_code' })
    await withSecret.messenger.send({ channel: 'sms', to: '+998901234567', subject: '', text: 'x', kind: 'login_code' })

    expect(withBoth.sent[0].callback).toBe('https://api.tripme.uz/api/v1/sms/eskiz/callback?key=s3cret&ref=a1b2c3d4-0000-4000-8000-000000000001')
    expect(withSecret.sent[0].callback).toBeNull()
  })

  it('turns an Eskiz failure into a delivery error and records it without the code', async () => {
    const { messenger, records } = setup({ fail: new EskizError('HTTP 400: Текст 123456 не прошёл модерацию', 400) })

    await expect(messenger.send({ channel: 'sms', to: '+998901234567', subject: '', text: 'Код для входа в TripMe: 123456', kind: 'login_code' }))
      .rejects.toBeInstanceOf(DeliveryError)

    const [, changes] = records.finished[0]

    expect(changes.status).toBe('failed')
    expect(changes.error).toContain('модерацию')
    expect(changes.error).not.toContain('123456')
  })

  it('keeps notification SMS off unless SMS_NOTIFICATIONS is on, and always lets codes through', async () => {
    const off = setup()
    const on = setup({ notifications: true })

    for (const kind of ['order_confirmed', 'esim_ready', 'new_message'] as const) {
      await off.messenger.send({ channel: 'sms', to: '+998901234567', subject: '', text: 'x', kind })
      await on.messenger.send({ channel: 'sms', to: '+998901234567', subject: '', text: 'x', kind })
    }

    await off.messenger.send({ channel: 'sms', to: '+998901234567', subject: '', text: 'x' })

    for (const kind of ['login_code', 'delete_code', 'phone_code', 'reset_code'] as const) {
      await off.messenger.send({ channel: 'sms', to: '+998901234567', subject: '', text: 'x', kind })
    }

    expect(off.sent).toHaveLength(4)
    expect(on.sent).toHaveLength(3)
  })

  it('refuses something that is not a phone number', async () => {
    await expect(setup().messenger.send({ channel: 'sms', to: '12', subject: '', text: 'x', kind: 'login_code' })).rejects.toBeInstanceOf(DeliveryError)
  })

  it('keeps email on the dev log', async () => {
    const { messenger, sent } = setup({ dev: ['email'] })

    await messenger.send({ channel: 'email', to: 'a@example.uz', subject: 's', text: 't', kind: 'email_code' })

    expect(sent).toEqual([])
  })
})
