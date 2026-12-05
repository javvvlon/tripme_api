import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto'
import type { ValueTransformer } from 'typeorm'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const PREFIX = 'enc:v1:'

export function secretsKey(env: NodeJS.ProcessEnv = process.env): Buffer {
  if (env.OPERATOR_SECRETS_KEY) return createHash('sha256').update(env.OPERATOR_SECRETS_KEY).digest()
  if (env.JWT_SECRET) return createHmac('sha256', env.JWT_SECRET).update('tripme-operator-secrets').digest()

  throw new Error('OPERATOR_SECRETS_KEY is not set')
}

export const isSealed = (value: string): boolean => value.startsWith(PREFIX)

export function seal(value: string, key: Buffer = secretsKey()): string {
  if (!value || isSealed(value)) return value

  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const body = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])

  return `${PREFIX}${iv.toString('base64')}:${cipher.getAuthTag().toString('base64')}:${body.toString('base64')}`
}

export function unseal(value: string, key: Buffer = secretsKey()): string {
  if (!value || !isSealed(value)) return value

  const [iv, tag, body] = value.slice(PREFIX.length).split(':')

  if (!iv || !tag || body === undefined) throw new Error('sealed secret is malformed')

  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'))

  decipher.setAuthTag(Buffer.from(tag, 'base64'))

  return Buffer.concat([decipher.update(Buffer.from(body, 'base64')), decipher.final()]).toString('utf8')
}

export const sealedColumn: ValueTransformer = {
  to: (value: unknown) => (typeof value === 'string' ? seal(value) : value),
  from: (value: unknown) => (typeof value === 'string' ? unseal(value) : value),
}
