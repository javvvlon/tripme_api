import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import type { ITokenPair } from '~/modules/auth/contracts/auth'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export const REFRESH_GRACE_MS = 60 * 1000
export const REFRESH_GRACE_HOPS = 3

const keyOf = (token: string): Buffer => createHash('sha256').update(`refresh-grace:${token}`).digest()

export const graceKey = (tokenHash: string): string => `auth:refresh-grace:${tokenHash}`

export const sealPair = (pair: ITokenPair, token: string): string => {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', keyOf(token), iv)
  const body = Buffer.concat([cipher.update(JSON.stringify(pair), 'utf8'), cipher.final()])

  return [iv, cipher.getAuthTag(), body].map(part => part.toString('base64url')).join('.')
}

export const openPair = (sealed: string, token: string): ITokenPair | null => {
  const parts = sealed.split('.')

  if (parts.length !== 3) return null

  try {
    const [iv, tag, body] = parts.map(part => Buffer.from(part, 'base64url'))
    const decipher = createDecipheriv('aes-256-gcm', keyOf(token), iv)

    decipher.setAuthTag(tag)

    const pair = JSON.parse(Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8')) as Partial<ITokenPair>

    return typeof pair.access_token === 'string' && typeof pair.refresh_token === 'string'
      ? { access_token: pair.access_token, refresh_token: pair.refresh_token }
      : null
  }
  catch {
    return null
  }
}
