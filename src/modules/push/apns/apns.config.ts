/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export type ApnsEnvironment = 'sandbox' | 'production'

export const APNS_HOSTS: Record<ApnsEnvironment, string> = {
  sandbox: 'https://api.sandbox.push.apple.com',
  production: 'https://api.push.apple.com',
}

export const APNS_BUNDLE_ID = 'uz.tripme.client'

export interface IApnsConfig {
  keyId: string
  teamId: string
  privateKey: string
  bundleId: string
  environment: ApnsEnvironment
  host: string
  timeoutMs: number
}

export function apnsConfig(env: NodeJS.ProcessEnv = process.env): IApnsConfig | null {
  const keyId = env.APNS_KEY_ID?.trim()
  const teamId = env.APNS_TEAM_ID?.trim()
  const privateKey = env.APNS_PRIVATE_KEY?.replace(/\\n/g, '\n').replace(/\r/g, '').trim()

  if (!keyId || !teamId || !privateKey) return null

  const environment: ApnsEnvironment = env.APNS_ENV?.trim().toLowerCase() === 'production' ? 'production' : 'sandbox'

  return {
    keyId,
    teamId,
    privateKey,
    bundleId: env.APNS_BUNDLE_ID?.trim() || APNS_BUNDLE_ID,
    environment,
    host: APNS_HOSTS[environment],
    timeoutMs: 10_000,
  }
}

export const pushOn = (env: NodeJS.ProcessEnv = process.env): boolean => apnsConfig(env) !== null
