import type { ICacheStore } from './cache.store'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export interface IRateHit {
  allowed: boolean
  retryAfter: number
}

interface IWindowState {
  count: number
  until: number
}

const parse = (raw: string | null): IWindowState | null => {
  if (!raw) return null

  try {
    const state = JSON.parse(raw) as Partial<IWindowState>

    return typeof state.count === 'number' && typeof state.until === 'number' ? { count: state.count, until: state.until } : null
  }
  catch {
    return null
  }
}

export class RateWindow {
  constructor(private readonly store: ICacheStore, private readonly prefix: string) {}

  async hit(key: string, limit: number, windowMs: number, now: number = Date.now()): Promise<IRateHit> {
    const slot = `${this.prefix}:${key}`
    const state = parse(await this.store.get(slot))

    if (!state || state.until <= now) {
      await this.store.set(slot, JSON.stringify({ count: 1, until: now + windowMs }), windowMs)

      return { allowed: true, retryAfter: 0 }
    }

    if (state.count >= limit) return { allowed: false, retryAfter: Math.max(1, Math.ceil((state.until - now) / 1000)) }

    await this.store.set(slot, JSON.stringify({ count: state.count + 1, until: state.until }), state.until - now)

    return { allowed: true, retryAfter: 0 }
  }
}
