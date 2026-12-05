import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { isSealed, seal, sealedColumn, secretsKey, unseal } from './secrets'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
describe('operator secrets', () => {
  const key = randomBytes(32)

  it('round-trips through AES-256-GCM with a fresh IV each time', () => {
    const first = seal('agent-password', key)
    const second = seal('agent-password', key)

    expect(isSealed(first)).toBe(true)
    expect(first).not.toBe(second)
    expect(first).not.toContain('agent-password')
    expect(unseal(first, key)).toBe('agent-password')
  })

  it('leaves empty and legacy plaintext values readable', () => {
    expect(seal('', key)).toBe('')
    expect(unseal('', key)).toBe('')
    expect(unseal('plain-legacy', key)).toBe('plain-legacy')
  })

  it('does not seal a value twice', () => {
    const sealed = seal('x', key)

    expect(seal(sealed, key)).toBe(sealed)
  })

  it('rejects a tampered value', () => {
    const sealed = seal('agent-password', key)
    const tampered = `${sealed.slice(0, -4)}AAAA`

    expect(() => unseal(tampered, key)).toThrow()
    expect(() => unseal(sealed, randomBytes(32))).toThrow()
  })

  it('takes the key from OPERATOR_SECRETS_KEY, then from JWT_SECRET', () => {
    const own = secretsKey({ OPERATOR_SECRETS_KEY: 'k', JWT_SECRET: 'j' } as NodeJS.ProcessEnv)
    const derived = secretsKey({ JWT_SECRET: 'j' } as NodeJS.ProcessEnv)

    expect(own.length).toBe(32)
    expect(derived.length).toBe(32)
    expect(own.equals(derived)).toBe(false)
    expect(() => secretsKey({} as NodeJS.ProcessEnv)).toThrow()
  })

  it('works as a column transformer', () => {
    process.env.OPERATOR_SECRETS_KEY = 'spec-key'

    const stored = sealedColumn.to('token') as string

    expect(isSealed(stored)).toBe(true)
    expect(sealedColumn.from(stored)).toBe('token')
    expect(sealedColumn.to(null)).toBe(null)
  })
})
