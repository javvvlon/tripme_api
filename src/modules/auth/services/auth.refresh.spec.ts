import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { UnauthorizedException } from '@nestjs/common'
import { MemoryStore } from '~/shared/cache/cache.store'
import { REFRESH_GRACE_MS, graceKey, openPair, sealPair } from '~/modules/auth/rules/refresh-grace.rules'
import { SessionRepository } from '~/modules/auth/repositories/session.repository'
import type { ITokenPair } from '~/modules/auth/contracts/auth'
import { AuthService } from './auth.service'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
class Sessions {
  rows = new Map<string, { userId: string, revokedAt: Date | null }>()
  revokedAll: string[] = []

  async findActive(token: string) {
    const row = this.rows.get(token)

    return row && !row.revokedAt ? { userId: row.userId } : null
  }

  async revoke(token: string): Promise<void> {
    const row = this.rows.get(token)

    if (row && !row.revokedAt) row.revokedAt = new Date()
  }

  async wasUsed(token: string) {
    const row = this.rows.get(token)

    return row?.revokedAt ? { userId: row.userId } : null
  }

  async revokeAllForUser(userId: string): Promise<void> {
    this.revokedAll.push(userId)
    for (const row of this.rows.values()) if (row.userId === userId && !row.revokedAt) row.revokedAt = new Date()
  }
}

let sessions: Sessions
let store: MemoryStore
let auth: AuthService
let issued = 0

const signIn = (): string => {
  const token = `refresh-${++issued}`

  sessions.rows.set(token, { userId: 'user-1', revokedAt: null })

  return token
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-03T06:00:00Z'))
  sessions = new Sessions()
  store = new MemoryStore()
  issued = 0
  auth = new AuthService(
    { findById: async () => ({ get: (key: string) => (key === 'archived' ? false : undefined) }) } as never,
    sessions as never,
    {} as never,
    {
      issue: async (): Promise<ITokenPair> => {
        const refresh = signIn()

        return { access_token: `access-${issued}`, refresh_token: refresh }
      },
    } as never,
    {} as never,
    { store } as never,
  )
})

afterEach(() => {
  vi.useRealTimers()
})

describe('refresh token grace window', () => {
  it('gives a second tab the same new pair instead of signing everyone out', async () => {
    const first = signIn()

    const tabA = await auth.refresh(first)
    const tabB = await auth.refresh(first)

    expect(tabB).toEqual(tabA)
    expect(sessions.revokedAll).toEqual([])
    expect(await sessions.findActive(tabA.refresh_token)).not.toBeNull()
  })

  it('follows a chain of quick rotations to the live pair', async () => {
    const first = signIn()

    const second = await auth.refresh(first)
    const third = await auth.refresh(second.refresh_token)

    expect(await auth.refresh(first)).toEqual(third)
    expect(sessions.revokedAll).toEqual([])
  })

  it('still treats a token reused after the window as stolen', async () => {
    const first = signIn()

    await auth.refresh(first)
    vi.setSystemTime(Date.now() + REFRESH_GRACE_MS + 1000)

    await expect(auth.refresh(first)).rejects.toBeInstanceOf(UnauthorizedException)
    expect(sessions.revokedAll).toEqual(['user-1'])
  })

  it('does not hand out a pair whose session was signed out', async () => {
    const first = signIn()

    const next = await auth.refresh(first)
    await sessions.revoke(next.refresh_token)

    await expect(auth.refresh(first)).rejects.toBeInstanceOf(UnauthorizedException)
  })

  it('rejects a token that was never issued without touching other sessions', async () => {
    signIn()

    await expect(auth.refresh('made-up')).rejects.toBeInstanceOf(UnauthorizedException)
    expect(sessions.revokedAll).toEqual([])
  })

  it('keeps the new pair unreadable without the old token', async () => {
    const first = signIn()

    const pair = await auth.refresh(first)
    const sealed = (await store.get(graceKey(SessionRepository.hash(first))))!

    expect(sealed).not.toContain(pair.refresh_token)
    expect(openPair(sealed, 'refresh-999')).toBeNull()
    expect(openPair(sealed, first)).toEqual(pair)
    expect(openPair('not.a.pair', first)).toBeNull()
    const resealed = sealPair(pair, first)

    expect(openPair(`${resealed[0] === 'A' ? 'B' : 'A'}${resealed.slice(1)}`, first)).toBeNull()
  })
})
