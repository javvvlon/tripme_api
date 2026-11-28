import { describe, expect, it } from 'vitest'
import { MemoryStore } from '~/shared/cache/cache.store'
import { EskizClient, EskizError, TOKEN_TTL_MS } from './eskiz.client'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const config = { email: 'ops@example.uz', password: 'not-a-real-password', from: '4546', baseUrl: 'https://notify.eskiz.uz/api', timeoutMs: 12_000 }

interface ICall {
  url: string
  method: string
  auth: string | null
  fields: Record<string, string>
  signal: boolean
}

type Reply = { status: number, body: unknown } | Error

function eskiz(replies: { login?: () => Reply, send?: () => Reply, other?: () => Reply } = {}) {
  const calls: ICall[] = []
  let tokens = 0

  const http = async (url: string, init: RequestInit): Promise<Response> => {
    const fields: Record<string, string> = {}

    if (init.body instanceof FormData) init.body.forEach((value, key) => { fields[key] = String(value) })

    const headers = (init.headers ?? {}) as Record<string, string>

    calls.push({ url, method: init.method ?? 'GET', auth: headers.Authorization ?? null, fields, signal: Boolean(init.signal) })
    await new Promise(resolve => setTimeout(resolve, 5))

    const reply: Reply = url.endsWith('/auth/login')
      ? replies.login?.() ?? { status: 200, body: { message: 'token_generated', data: { token: `token-${++tokens}` }, token_type: 'bearer' } }
      : url.endsWith('/message/sms/send')
        ? replies.send?.() ?? { status: 200, body: { id: 'f2b1c0de-0000-4000-8000-000000000001', message: 'Waiting for SMS provider', status: 'waiting' } }
        : replies.other?.() ?? { status: 200, body: { data: { balance: 1000 } } }

    if (reply instanceof Error) throw reply

    return new Response(JSON.stringify(reply.body), { status: reply.status })
  }

  return { calls, http, logins: () => calls.filter(call => call.url.endsWith('/auth/login')).length }
}

describe('Eskiz token', () => {
  it('logs in on the first send only, then reuses the token', async () => {
    const api = eskiz()
    const client = new EskizClient(config, new MemoryStore(), api.http)

    await client.send('998901234567', 'Код для входа в TripMe: 123456', null)
    await client.send('998901234567', 'Код для входа в TripMe: 654321', null)

    expect(api.logins()).toBe(1)
    expect(api.calls[0].fields).toEqual({ email: config.email, password: config.password })
    expect(api.calls.filter(call => call.auth === 'Bearer token-1')).toHaveLength(2)
  })

  it('shares the token through the cache store, so a restart does not log in again', async () => {
    const api = eskiz()
    const store = new MemoryStore()

    await new EskizClient(config, store, api.http).send('998901234567', 'x', null)
    await new EskizClient(config, store, api.http).send('998901234567', 'y', null)

    expect(api.logins()).toBe(1)
  })

  it('logs in again once the cached token is past its time', async () => {
    const api = eskiz()
    let now = Date.now()
    const client = new EskizClient(config, new MemoryStore(), api.http, () => now)

    await client.send('998901234567', 'x', null)
    now += TOKEN_TTL_MS + 1
    await client.send('998901234567', 'y', null)

    expect(api.logins()).toBe(2)
  })

  it('logs in once for many sends that start together', async () => {
    const api = eskiz()
    const client = new EskizClient(config, new MemoryStore(), api.http)

    await Promise.all([1, 2, 3, 4].map(index => client.send('998901234567', `m${index}`, null)))

    expect(api.logins()).toBe(1)
  })

  it('on a 401 logs in again and retries once', async () => {
    let sends = 0
    const api = eskiz({ send: () => ++sends === 1 ? { status: 401, body: { message: 'Expired' } } : { status: 200, body: { id: 'abc', status: 'waiting' } } })
    const client = new EskizClient(config, new MemoryStore(), api.http)

    expect(await client.send('998901234567', 'x', null)).toEqual({ id: 'abc' })
    expect(api.logins()).toBe(2)
    expect(api.calls.at(-1)?.auth).toBe('Bearer token-2')
  })

  it('gives up after the one retry instead of looping', async () => {
    const api = eskiz({ send: () => ({ status: 401, body: { message: 'Unauthorized' } }) })
    const client = new EskizClient(config, new MemoryStore(), api.http)

    await expect(client.send('998901234567', 'x', null)).rejects.toMatchObject({ status: 401 })
    expect(api.calls).toHaveLength(4)
  })

  it('reports wrong credentials without retrying the login forever', async () => {
    const api = eskiz({ login: () => ({ status: 401, body: { message: 'Invalid credentials' } }) })

    await expect(new EskizClient(config, new MemoryStore(), api.http).send('998901234567', 'x', null)).rejects.toBeInstanceOf(EskizError)
    expect(api.calls).toHaveLength(1)
  })
})

describe('Eskiz send', () => {
  it('posts the 12 digits, the text, the sender and the callback when there is one', async () => {
    const api = eskiz()
    const client = new EskizClient(config, new MemoryStore(), api.http)

    await client.send('998901234567', 'Код для входа в TripMe: 123456', 'https://api.example.uz/cb?key=k&ref=r')
    await client.send('998901234567', 'again', null)

    const [, first, second] = api.calls

    expect(first.url).toBe('https://notify.eskiz.uz/api/message/sms/send')
    expect(first.fields).toEqual({ mobile_phone: '998901234567', message: 'Код для входа в TripMe: 123456', from: '4546', callback_url: 'https://api.example.uz/cb?key=k&ref=r' })
    expect(second.fields).not.toHaveProperty('callback_url')
    expect(api.calls.every(call => call.signal)).toBe(true)
  })

  it('treats anything but a waiting message with an id as a failure', async () => {
    for (const body of [{ status: 'error', message: 'Insufficient funds' }, { status: 'waiting' }, { id: 'x', status: 'rejected' }, null]) {
      const api = eskiz({ send: () => ({ status: 200, body }) })

      await expect(new EskizClient(config, new MemoryStore(), api.http).send('998901234567', 'x', null)).rejects.toBeInstanceOf(EskizError)
    }
  })

  it('turns server errors, network errors and timeouts into one error type', async () => {
    const timeout = Object.assign(new Error('aborted'), { name: 'TimeoutError' })

    for (const reply of [{ status: 500, body: { message: 'Server Error' } }, { status: 429, body: {} }, new TypeError('fetch failed'), timeout] as Reply[]) {
      const api = eskiz({ send: () => reply })

      await expect(new EskizClient(config, new MemoryStore(), api.http).send('998901234567', 'x', null)).rejects.toBeInstanceOf(EskizError)
    }
  })
})
