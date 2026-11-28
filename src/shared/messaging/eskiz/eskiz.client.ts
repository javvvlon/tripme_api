import { createHash } from 'node:crypto'
import type { ICacheStore } from '~/shared/cache/cache.store'
import type { IEskizConfig } from './eskiz.config'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export const TOKEN_TTL_MS = 29 * 24 * 60 * 60 * 1000

type Http = (url: string, init: RequestInit) => Promise<Response>

type Body = Record<string, unknown> | null

interface IStoredToken {
  value: string
  until: number
}

export class EskizError extends Error {
  constructor(message: string, readonly status: number | null) {
    super(message)
    this.name = 'EskizError'
  }
}

const parse = (text: string): Body => {
  try {
    const value: unknown = JSON.parse(text)

    return value && typeof value === 'object' ? value as Record<string, unknown> : null
  }
  catch {
    return null
  }
}

const describe = (body: Body, text: string): string => {
  const message = body?.message ?? body?.error ?? body?.status

  if (typeof message === 'string') return message.slice(0, 200)
  if (message !== undefined) return JSON.stringify(message).slice(0, 200)

  return text.replace(/\s+/g, ' ').slice(0, 120) || 'empty response'
}

export class EskizClient {
  private token: IStoredToken | null = null
  private pending: Promise<string> | null = null

  constructor(
    private readonly config: Pick<IEskizConfig, 'email' | 'password' | 'from' | 'baseUrl' | 'timeoutMs'>,
    private readonly store: ICacheStore,
    private readonly http: Http = fetch,
    private readonly now: () => number = Date.now,
  ) {}

  async send(phone: string, text: string, callbackUrl: string | null): Promise<{ id: string }> {
    const form = (): FormData => {
      const data = new FormData()

      data.set('mobile_phone', phone)
      data.set('message', text)
      data.set('from', this.config.from)
      if (callbackUrl) data.set('callback_url', callbackUrl)

      return data
    }

    const body = await this.authorised('POST', '/message/sms/send', form)
    const id = body?.id
    const status = typeof body?.status === 'string' ? body.status.toLowerCase() : ''

    if ((typeof id !== 'string' && typeof id !== 'number') || !String(id) || status !== 'waiting') {
      throw new EskizError(`not accepted: ${describe(body, '')}`, 200)
    }

    return { id: String(id) }
  }

  async account(): Promise<Body> {
    return this.authorised('GET', '/auth/user')
  }

  async nicknames(): Promise<Body> {
    return this.authorised('GET', '/nick/me')
  }

  async status(id: string): Promise<Body> {
    return this.authorised('GET', `/message/sms/status_by_id/${encodeURIComponent(id)}`)
  }

  private get cacheKey(): string {
    return `eskiz:token:${createHash('sha256').update(`${this.config.baseUrl}|${this.config.email}`).digest('hex').slice(0, 24)}`
  }

  private async bearer(): Promise<string> {
    if (this.token && this.token.until > this.now()) return this.token.value

    const stored = parse((await this.store.get(this.cacheKey)) ?? '') as Partial<IStoredToken> | null

    if (stored && typeof stored.value === 'string' && stored.value && typeof stored.until === 'number' && stored.until > this.now()) {
      this.token = { value: stored.value, until: stored.until }

      return stored.value
    }

    return this.login()
  }

  private login(): Promise<string> {
    this.pending ??= this.requestToken().finally(() => { this.pending = null })

    return this.pending
  }

  private async requestToken(): Promise<string> {
    const form = new FormData()

    form.set('email', this.config.email)
    form.set('password', this.config.password)

    const body = await this.request('POST', '/auth/login', form, null)
    const data = body?.data as Record<string, unknown> | undefined
    const value = data?.token

    if (typeof value !== 'string' || !value) throw new EskizError('login returned no token', 200)

    const token = { value, until: this.now() + TOKEN_TTL_MS }

    this.token = token
    await this.store.set(this.cacheKey, JSON.stringify(token), TOKEN_TTL_MS)

    return value
  }

  private async forget(value: string): Promise<void> {
    if (this.token?.value !== value) return

    this.token = null
    await this.store.set(this.cacheKey, '', 1)
  }

  private async authorised(method: string, path: string, form?: () => FormData): Promise<Body> {
    const token = await this.bearer()

    try {
      return await this.request(method, path, form?.() ?? null, token)
    }
    catch (error) {
      if (!(error instanceof EskizError) || error.status !== 401) throw error

      await this.forget(token)

      const fresh = this.token && this.token.value !== token ? this.token.value : await this.login()

      return this.request(method, path, form?.() ?? null, fresh)
    }
  }

  private async request(method: string, path: string, form: FormData | null, token: string | null): Promise<Body> {
    let response: Response

    try {
      response = await this.http(`${this.config.baseUrl}${path}`, {
        method,
        body: form ?? undefined,
        headers: { Accept: 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        signal: AbortSignal.timeout(this.config.timeoutMs),
      })
    }
    catch (error) {
      const name = error instanceof Error ? error.name : 'error'

      throw new EskizError(name === 'TimeoutError' ? 'timed out' : `network ${name}`, null)
    }

    const text = await response.text().catch(() => '')
    const body = parse(text)

    if (!response.ok) throw new EskizError(`HTTP ${response.status}: ${describe(body, text)}`, response.status)

    return body
  }
}
