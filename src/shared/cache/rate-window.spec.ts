import { describe, expect, it } from 'vitest'
import { MemoryStore } from './cache.store'
import { RateWindow } from './rate-window'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
describe('RateWindow', () => {
  it('allows up to the limit in a window, then says when to come back', async () => {
    const window = new RateWindow(new MemoryStore(), 'test')
    const start = Date.now()

    for (let index = 0; index < 3; index++) {
      expect((await window.hit('ip:1', 3, 60_000, start + index)).allowed).toBe(true)
    }

    expect(await window.hit('ip:1', 3, 60_000, start + 30_000)).toEqual({ allowed: false, retryAfter: 30 })
  })

  it('keeps every key in its own bucket', async () => {
    const window = new RateWindow(new MemoryStore(), 'test')
    const start = Date.now()

    await window.hit('ip:1', 1, 60_000, start)

    expect((await window.hit('ip:1', 1, 60_000, start)).allowed).toBe(false)
    expect((await window.hit('ip:2', 1, 60_000, start)).allowed).toBe(true)
  })

  it('opens a new window once the old one is over', async () => {
    const window = new RateWindow(new MemoryStore(), 'test')
    const start = Date.now()

    await window.hit('ip:1', 1, 1000, start)

    expect((await window.hit('ip:1', 1, 1000, start + 500)).allowed).toBe(false)
    expect((await window.hit('ip:1', 1, 1000, start + 1000)).allowed).toBe(true)
  })
})
