import { describe, expect, it } from 'vitest'
import { MemoryStore } from '~/shared/cache/cache.store'
import { LOGIN_ATTEMPTS, LOGIN_WINDOW_MS, LoginLockout } from './login-lockout'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
describe('password login lockout', () => {
  it('locks after five failures within fifteen minutes and says how long to wait', async () => {
    const lockout = new LoginLockout(new MemoryStore())
    const start = 1_000_000

    for (let n = 1; n < LOGIN_ATTEMPTS; n++) expect(await lockout.fail('a@b.uz', start + n)).toBe(0)

    expect(await lockout.fail('a@b.uz', start + LOGIN_ATTEMPTS)).toBeGreaterThan(0)
    expect(await lockout.waitFor('a@b.uz', start + 60_000)).toBe(Math.ceil((LOGIN_WINDOW_MS - 60_000 + 1) / 1000))
    expect(await lockout.waitFor('other@b.uz', start + 60_000)).toBe(0)
  })

  it('opens again when the window ends, and a success clears the count', async () => {
    const lockout = new LoginLockout(new MemoryStore())
    const start = Date.now()

    for (let n = 0; n < LOGIN_ATTEMPTS; n++) await lockout.fail('a@b.uz', start)

    expect(await lockout.waitFor('a@b.uz', start + LOGIN_WINDOW_MS + 1)).toBe(0)

    await lockout.fail('c@b.uz', start)
    await lockout.clear('c@b.uz')
    await new Promise(resolve => setTimeout(resolve, 5))

    for (let n = 1; n < LOGIN_ATTEMPTS; n++) expect(await lockout.fail('c@b.uz')).toBe(0)
  })
})
