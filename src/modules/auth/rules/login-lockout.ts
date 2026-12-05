import type { ICacheStore } from '~/shared/cache/cache.store'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export const LOGIN_ATTEMPTS = 5

export const LOGIN_WINDOW_MS = 15 * 60_000

interface IFailures {
  count: number
  until: number
}

const parse = (raw: string | null): IFailures | null => {
  if (!raw) return null

  try {
    const state = JSON.parse(raw) as Partial<IFailures>

    return typeof state.count === 'number' && typeof state.until === 'number' ? { count: state.count, until: state.until } : null
  }
  catch {
    return null
  }
}

const seconds = (until: number, now: number): number => Math.max(1, Math.ceil((until - now) / 1000))

export class LoginLockout {
  constructor(private readonly store: ICacheStore) {}

  private slot(email: string): string {
    return `auth:login-fail:${email}`
  }

  async waitFor(email: string, now: number = Date.now()): Promise<number> {
    const state = parse(await this.store.get(this.slot(email)))

    return state && state.until > now && state.count >= LOGIN_ATTEMPTS ? seconds(state.until, now) : 0
  }

  async fail(email: string, now: number = Date.now()): Promise<number> {
    const state = parse(await this.store.get(this.slot(email)))
    const next = state && state.until > now ? { count: state.count + 1, until: state.until } : { count: 1, until: now + LOGIN_WINDOW_MS }

    await this.store.set(this.slot(email), JSON.stringify(next), next.until - now)

    return next.count >= LOGIN_ATTEMPTS ? seconds(next.until, now) : 0
  }

  async clear(email: string): Promise<void> {
    await this.store.set(this.slot(email), '', 1)
  }
}
