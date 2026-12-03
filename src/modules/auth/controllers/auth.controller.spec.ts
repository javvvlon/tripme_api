import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { HttpException } from '@nestjs/common'
import type { Request } from 'express'
import { AuthController } from './auth.controller'
import { ProfileController } from './profile.controller'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
let calls: string[]
let auth: AuthController
let profile: ProfileController

const request = (language = 'ru'): Request => ({ headers: { 'accept-language': language }, ip: '10.0.0.1', socket: {} }) as unknown as Request

const record = (name: string) => async () => {
  calls.push(name)

  return { access_token: 'a', refresh_token: 'r' }
}

async function failure(promise: Promise<unknown>): Promise<{ status: number, body: Record<string, unknown> }> {
  try {
    await promise
  }
  catch (error) {
    if (error instanceof HttpException) return { status: error.getStatus(), body: error.getResponse() as Record<string, unknown> }
    throw error
  }

  return { status: 200, body: {} }
}

beforeEach(() => {
  calls = []

  const service = { login: record('login'), signup: record('signup'), changePassword: record('changePassword') }
  const verification = {
    capabilities: () => ({ email: false, sms: true }),
    send: record('send'),
    sendReset: record('sendReset'),
    resetPassword: record('resetPassword'),
    verify: record('verify'),
  }

  auth = new AuthController(service as never, verification as never, { available: () => true } as never, {} as never, {} as never)
  profile = new ProfileController(service as never, verification as never)
})

afterEach(() => {
  delete process.env.AUTH_SMS_ONLY
})

describe('email and password endpoints', () => {
  const body = { email: 'aziz@example.uz', password: 'secret-123', code: '123456', first_name: 'Aziz', last_name: 'K', phone_number: '+998901112233', consent: true }

  const endpoints = (language?: string): Array<[string, () => Promise<unknown>]> => [
    ['login', () => auth.login(body, request(language))],
    ['signup', () => auth.signup(body, request(language))],
    ['forgot', () => auth.forgot(body, request(language))],
    ['reset', () => auth.reset(body, request(language))],
    ['send-verification-message', () => auth.sendVerification(body, request(language))],
    ['verify', () => auth.verify(body, request(language))],
    ['profile/password', () => profile.password({ sub: 'u', email: '', role: 'CLIENT' } as never, { current_password: 'a', new_password: 'secret-123' }, request(language))],
  ]

  it('work as before while the switch is off', async () => {
    for (const [name, call] of endpoints()) expect((await failure(call())).status, name).toBe(200)

    expect(calls).toEqual(['login', 'signup', 'sendReset', 'resetPassword', 'send', 'verify', 'changePassword'])
  })

  it('answer 410 email_login_disabled in the caller\'s language, and never reach the service, once it is on', async () => {
    process.env.AUTH_SMS_ONLY = '1'

    for (const [name, call] of endpoints('uz')) {
      const { status, body: answer } = await failure(call())

      expect(status, name).toBe(410)
      expect(answer, name).toMatchObject({ code: 'email_login_disabled', message: expect.stringMatching(/^Pochta va parol/) })
    }

    expect(calls).toEqual([])
  })
})

describe('capabilities', () => {
  it('report whether email sign-in is still on', () => {
    expect(auth.capabilities()).toEqual({ email: false, sms: true, phone_login: true, email_login: true })

    process.env.AUTH_SMS_ONLY = '1'

    expect(auth.capabilities()).toEqual({ email: false, sms: true, phone_login: true, email_login: false })
  })
})
