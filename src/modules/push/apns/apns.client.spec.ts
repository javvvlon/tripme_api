import { describe, expect, it } from 'vitest'
import { generateKeyPairSync, verify } from 'node:crypto'
import { pushPayload } from '../push.rules'
import { OffPushSender, createPushSender } from '../push.sender'
import { ApnsClient, JWT_TTL_MS } from './apns.client'
import type { IApnsRequest, IApnsResponse } from './apns.client'
import { APNS_BUNDLE_ID, apnsConfig, pushOn } from './apns.config'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const TOKEN = 'a1b2c3d4'.repeat(8)

const { privateKey, publicKey } = generateKeyPairSync('ec', {
  namedCurve: 'prime256v1',
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
})

const escaped = privateKey.trim().replace(/\n/g, '\\n')

const ENV = { APNS_KEY_ID: 'ABC123DEFG', APNS_TEAM_ID: 'TEAM123456', APNS_PRIVATE_KEY: escaped }

const PAYLOAD = pushPayload({ title: 'Бронь подтверждена', body: 'Поездка по заказу ORD-2026-0042 подтверждена.' }, 'trip', '0f9a3c1e-5b7d-4e2a-9c8b-1d2e3f4a5b6c')

const decode = (part: string): Record<string, unknown> => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'))

function setup(replies: Array<IApnsResponse | Error> = []) {
  const requests: IApnsRequest[] = []
  let clock = Date.parse('2026-12-01T06:00:00Z')
  const client = new ApnsClient(
    { keyId: ENV.APNS_KEY_ID, teamId: ENV.APNS_TEAM_ID, privateKey, bundleId: APNS_BUNDLE_ID },
    async (request) => {
      requests.push(request)

      const reply = replies.shift() ?? { status: 200, body: '' }

      if (reply instanceof Error) throw reply

      return reply
    },
    () => clock,
  )

  return { client, requests, advance: (ms: number) => { clock += ms } }
}

const bearerOf = (request: IApnsRequest): string => request.headers.authorization!.replace(/^bearer /, '')

describe('push switch', () => {
  it('is on only when key id, team id and the private key are all set', () => {
    expect(apnsConfig({})).toBeNull()
    expect(apnsConfig({ APNS_KEY_ID: 'k', APNS_TEAM_ID: 't' })).toBeNull()
    expect(apnsConfig({ APNS_KEY_ID: 'k', APNS_PRIVATE_KEY: 'p' })).toBeNull()
    expect(apnsConfig({ ...ENV, APNS_TEAM_ID: '  ' })).toBeNull()
    expect(pushOn({})).toBe(false)
    expect(pushOn(ENV)).toBe(true)
  })

  it('defaults to the sandbox and the client bundle, and unescapes the key', () => {
    const config = apnsConfig(ENV)!

    expect(config).toMatchObject({ bundleId: 'uz.tripme.client', environment: 'sandbox', host: 'https://api.sandbox.push.apple.com' })
    expect(config.privateKey).toBe(privateKey.trim())
    expect(apnsConfig({ ...ENV, APNS_ENV: 'production', APNS_BUNDLE_ID: 'uz.tripme.other' })).toMatchObject({
      bundleId: 'uz.tripme.other',
      environment: 'production',
      host: 'https://api.push.apple.com',
    })
    expect(apnsConfig({ ...ENV, APNS_ENV: 'staging' })?.environment).toBe('sandbox')
  })

  it('sends nothing and says so once when switched off', async () => {
    const lines: string[] = []
    const logger = { log: (line: string) => { lines.push(line) }, warn: (line: string) => { lines.push(line) } }
    const sender = createPushSender({}, logger as never)

    expect(sender).toBeInstanceOf(OffPushSender)
    expect(sender.live).toBe(false)
    expect(await sender.send(TOKEN, PAYLOAD)).toEqual({ status: 'off', code: null, reason: null })
    expect(lines).toEqual(['push: off (APNS_KEY_ID, APNS_TEAM_ID and APNS_PRIVATE_KEY are not all set)'])
  })

  it('stays off with a broken or non-Apple key instead of failing the start', () => {
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } })
    const lines: string[] = []
    const logger = { log: (line: string) => { lines.push(line) }, warn: (line: string) => { lines.push(line) } }

    expect(createPushSender({ ...ENV, APNS_PRIVATE_KEY: 'not a key' }, logger as never).live).toBe(false)
    expect(createPushSender({ ...ENV, APNS_PRIVATE_KEY: rsa.privateKey }, logger as never).live).toBe(false)
    expect(createPushSender(ENV, logger as never).live).toBe(true)
    expect(lines).toEqual([
      'push: off (APNS_PRIVATE_KEY is not a valid .p8 key)',
      'push: off (APNS_PRIVATE_KEY is not a valid .p8 key)',
      'push: apns sandbox (uz.tripme.client)',
    ])
  })
})

describe('APNs client', () => {
  it('posts the payload to the device path with the alert headers', async () => {
    const { client, requests } = setup()

    expect(await client.send(TOKEN, PAYLOAD)).toEqual({ status: 'sent', code: 200, reason: null })
    expect(requests).toHaveLength(1)
    expect(requests[0]!.path).toBe(`/3/device/${TOKEN}`)
    expect(requests[0]!.headers).toMatchObject({ 'apns-topic': 'uz.tripme.client', 'apns-push-type': 'alert', 'apns-priority': '10' })
    expect(requests[0]!.headers['apns-collapse-id']).toBeUndefined()
    expect(JSON.parse(requests[0]!.body)).toEqual(PAYLOAD)

    await client.send(TOKEN, PAYLOAD, 'tm-chat')

    expect(requests[1]!.headers['apns-collapse-id']).toBe('tm-chat')
  })

  it('signs an ES256 provider token Apple can verify', async () => {
    const { client, requests } = setup()

    await client.send(TOKEN, PAYLOAD)

    const [header, claims, signature] = bearerOf(requests[0]!).split('.')

    expect(decode(header!)).toEqual({ alg: 'ES256', kid: 'ABC123DEFG' })
    expect(decode(claims!)).toEqual({ iss: 'TEAM123456', iat: Date.parse('2026-12-01T06:00:00Z') / 1000 })
    expect(Buffer.from(signature!, 'base64url')).toHaveLength(64)
    expect(verify('sha256', Buffer.from(`${header}.${claims}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature!, 'base64url'))).toBe(true)
  })

  it('reuses the provider token for fifty minutes, then signs a new one', async () => {
    const { client, requests, advance } = setup()

    await client.send(TOKEN, PAYLOAD)
    advance(JWT_TTL_MS - 1000)
    await client.send(TOKEN, PAYLOAD)
    advance(2000)
    await client.send(TOKEN, PAYLOAD)

    expect(bearerOf(requests[1]!)).toBe(bearerOf(requests[0]!))
    expect(bearerOf(requests[2]!)).not.toBe(bearerOf(requests[0]!))
  })

  it('drops an expired provider token at once', async () => {
    const { client, requests, advance } = setup([{ status: 403, body: '{"reason":"ExpiredProviderToken"}' }])

    expect(await client.send(TOKEN, PAYLOAD)).toEqual({ status: 'rejected', code: 403, reason: 'ExpiredProviderToken' })
    advance(1000)
    await client.send(TOKEN, PAYLOAD)

    expect(bearerOf(requests[1]!)).not.toBe(bearerOf(requests[0]!))
  })

  it('reports dead tokens and network failures without throwing', async () => {
    const { client } = setup([{ status: 410, body: '{"reason":"Unregistered"}' }, new Error('timed out')])

    expect(await client.send(TOKEN, PAYLOAD)).toEqual({ status: 'rejected', code: 410, reason: 'Unregistered' })
    expect(await client.send(TOKEN, PAYLOAD)).toEqual({ status: 'error', code: null, reason: 'timed out' })
  })
})
