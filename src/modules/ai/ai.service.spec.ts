import { beforeEach, describe, expect, it } from 'vitest'
import { UserRole } from '~/modules/auth/contracts/auth'
import { AiService } from './ai.service'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const CLIENT_ASKS = 'Помогите ответить клиенту. Он пишет: отель 5* на 7 ночей за 900 $ ещё есть?'

let systems: string[]
let assisted: string[]
let service: AiService

const as = (role: UserRole) => ({ id: 'u-1', role })

beforeEach(() => {
  systems = []
  assisted = []
  service = new AiService(
    { assist: async ({ text }: { text: string }) => { assisted.push(text); return { kind: 'reply', reply: 'ok' } } } as never,
    { assist: async () => ({ reply: 'ok' }) } as never,
    { configured: true, json: async (system: string) => { systems.push(system); return { route: 'marketing', reply: 'Черновик ответа', suggestions: [] } } } as never,
    { create: async () => ({ images: [] }) } as never,
    { findOne: async () => null } as never,
  )
})

describe('TripMe AI for people who only talk to it', () => {
  it.each([UserRole.Agent, UserRole.Manager, UserRole.Product])('answers %s about a client who asks for a price', async (role) => {
    const answer = await service.ask({ text: CLIENT_ASKS, image: null }, as(role))

    expect(answer).toMatchObject({ domain: 'general', reply: 'Черновик ответа' })
    expect(assisted).toEqual([])
    expect(systems[0]).toContain('never names a tour operator')
  })

  it('still refuses a screenshot, which only builds an ad selection', async () => {
    await expect(service.ask({ text: '', image: { mimeType: 'image/png', data: '' } as never }, as(UserRole.Agent)))
      .rejects.toMatchObject({ response: { code: 'ai_forbidden' } })
  })

  it('keeps building selections for marketing from the same words', async () => {
    const answer = await service.ask({ text: CLIENT_ASKS, image: null }, as(UserRole.Marketing))

    expect(answer.domain).toBe('marketing')
    expect(assisted).toEqual([CLIENT_ASKS])
  })
})
