import { UnauthorizedException } from '@nestjs/common'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { UserRole } from '~/modules/auth/contracts/auth'
import { AccessHub } from '~/modules/auth/services/access.hub'
import { MessagesHub } from './messages.hub'
import { MessagesStreamController } from './messages-stream.controller'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
let standing: { role: UserRole } | null
let access: AccessHub
let hub: MessagesHub
let controller: MessagesStreamController

beforeEach(() => {
  vi.useFakeTimers()
  standing = { role: UserRole.Manager }
  access = new AccessHub()
  hub = new MessagesHub()
  controller = new MessagesStreamController(
    { verifyStreamTicket: async (ticket: string) => (ticket === 'good' ? { sub: 'nodira', role: UserRole.Manager } : null) } as never,
    hub,
    { canStaffSee: async () => true } as never,
    { privacy: () => ({ scrubField: (event: unknown) => event }) } as never,
    { standing: async () => standing } as never,
    access,
  )
})

afterEach(() => {
  vi.useRealTimers()
})

const listen = async () => {
  const seen: string[] = []
  const state = { closed: false }

  ;(await controller.stream('good')).subscribe({
    next: event => seen.push((event.data as { type: string }).type),
    complete: () => { state.closed = true },
  })

  return { seen, state }
}

const say = async () => {
  hub.emit({ type: 'message', clientId: 'client', message: { body: 'Здравствуйте' } } as never)
  await vi.advanceTimersByTimeAsync(0)
}

describe('the staff chat stream', () => {
  it('closes the moment the account is deactivated and sends nothing after', async () => {
    const { seen, state } = await listen()

    await say()
    expect(seen).toEqual(['ready', 'message'])

    access.changed('someone-else')
    expect(state.closed).toBe(false)

    access.changed('nodira')
    expect(state.closed).toBe(true)

    await say()
    expect(seen).toEqual(['ready', 'message'])
  })

  it('notices on the next heartbeat when the change came from outside this process', async () => {
    const { state } = await listen()

    await vi.advanceTimersByTimeAsync(25_000)
    expect(state.closed).toBe(false)

    standing = null
    await vi.advanceTimersByTimeAsync(25_000)
    expect(state.closed).toBe(true)
  })

  it('refuses a ticket issued before the account was deactivated', async () => {
    standing = null

    await expect(controller.stream('good')).rejects.toBeInstanceOf(UnauthorizedException)
    await expect(controller.stream('bad')).rejects.toBeInstanceOf(UnauthorizedException)
  })

  it('follows the role held now, not the one in the ticket', async () => {
    standing = { role: UserRole.Marketing }

    const { seen } = await listen()

    await say()
    expect(seen).toEqual(['ready'])
  })
})
