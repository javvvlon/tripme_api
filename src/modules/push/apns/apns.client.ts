import { connect, constants } from 'node:http2'
import type { ClientHttp2Session } from 'node:http2'
import { createPrivateKey, sign } from 'node:crypto'
import type { KeyObject } from 'node:crypto'
import { apnsResult } from '../push.rules'
import type { IPushPayload, IPushResult } from '../push.rules'
import type { IPushSender } from '../push.sender'
import type { IApnsConfig } from './apns.config'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export const JWT_TTL_MS = 50 * 60 * 1000

export interface IApnsRequest {
  path: string
  headers: Record<string, string>
  body: string
}

export interface IApnsResponse {
  status: number
  body: string
}

export type ApnsTransport = (request: IApnsRequest) => Promise<IApnsResponse>

const PROVIDER_TOKEN_REASONS = ['ExpiredProviderToken', 'InvalidProviderToken']

const part = (value: Record<string, unknown>): string => Buffer.from(JSON.stringify(value)).toString('base64url')

export function apnsJwt(keyId: string, teamId: string, key: KeyObject, issuedAt: number): string {
  const unsigned = `${part({ alg: 'ES256', kid: keyId })}.${part({ iss: teamId, iat: issuedAt })}`
  const signature = sign('sha256', Buffer.from(unsigned), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')

  return `${unsigned}.${signature}`
}

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error)).slice(0, 120)

export class Http2Transport {
  private session: ClientHttp2Session | null = null

  constructor(private readonly host: string, private readonly timeoutMs: number) {}

  request(request: IApnsRequest): Promise<IApnsResponse> {
    return new Promise((resolve, reject) => {
      const stream = this.open().request({ ':method': 'POST', ':path': request.path, 'content-type': 'application/json', ...request.headers })
      const chunks: Buffer[] = []
      let status = 0

      stream.setTimeout(this.timeoutMs, () => {
        stream.close(constants.NGHTTP2_CANCEL)
        reject(new Error('timed out'))
      })
      stream.on('response', (headers) => { status = Number(headers[':status'] ?? 0) })
      stream.on('data', (chunk: Buffer) => { chunks.push(chunk) })
      stream.on('end', () => resolve({ status, body: Buffer.concat(chunks).toString('utf8') }))
      stream.on('error', reject)
      stream.end(request.body)
    })
  }

  private open(): ClientHttp2Session {
    if (this.session && !this.session.closed && !this.session.destroyed) return this.session

    const session = connect(this.host)
    const drop = (): void => {
      if (this.session === session) this.session = null
    }

    session.on('error', drop)
    session.on('goaway', drop)
    session.on('close', drop)
    session.unref()
    this.session = session

    return session
  }
}

export class ApnsClient implements IPushSender {
  readonly live = true

  private readonly key: KeyObject

  private token: { value: string, until: number } | null = null

  constructor(
    private readonly config: Pick<IApnsConfig, 'keyId' | 'teamId' | 'privateKey' | 'bundleId'>,
    private readonly transport: ApnsTransport,
    private readonly now: () => number = Date.now,
  ) {
    this.key = createPrivateKey(config.privateKey)

    if (this.key.asymmetricKeyType !== 'ec') throw new Error('APNS_PRIVATE_KEY must be the .p8 key from Apple')
  }

  async send(token: string, payload: IPushPayload, collapseId?: string): Promise<IPushResult> {
    const bearer = this.bearer()
    let result: IPushResult

    try {
      const response = await this.transport({
        path: `/3/device/${token}`,
        headers: {
          'authorization': `bearer ${bearer}`,
          'apns-topic': this.config.bundleId,
          'apns-push-type': 'alert',
          'apns-priority': '10',
          ...(collapseId ? { 'apns-collapse-id': collapseId } : {}),
        },
        body: JSON.stringify(payload),
      })

      result = apnsResult(response.status, response.body)
    }
    catch (error) {
      result = { status: 'error', code: null, reason: errorText(error) }
    }

    if (result.reason && PROVIDER_TOKEN_REASONS.includes(result.reason) && this.token?.value === bearer) this.token = null

    return result
  }

  private bearer(): string {
    if (this.token && this.token.until > this.now()) return this.token.value

    const value = apnsJwt(this.config.keyId, this.config.teamId, this.key, Math.floor(this.now() / 1000))

    this.token = { value, until: this.now() + JWT_TTL_MS }

    return value
  }
}
