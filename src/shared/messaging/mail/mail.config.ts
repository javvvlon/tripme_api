/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export interface IMailConfig {
  host: string
  port: number
  secure: boolean
  requireTls: boolean
  user: string | null
  password: string | null
  from: { name: string, address: string }
  notifications: boolean
  timeoutMs: number
}

export const CODE_MAIL_KINDS = ['email_code', 'reset_code', 'sign_code']

const ADDRESS = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/
const NAMED = /^(.*?)\s*<([^<>]+)>$/
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '::1']
const IMPLICIT_TLS_PORT = 465
const DEFAULT_PORT = 587

export const mailNotificationsOn = (env: NodeJS.ProcessEnv = process.env): boolean => env.MAIL_NOTIFICATIONS?.trim() === '1'

export const mailKindAllowed = (kind: string, notifications: boolean): boolean => CODE_MAIL_KINDS.includes(kind) || (notifications && Boolean(kind))

export function mailSender(raw: string): IMailConfig['from'] {
  const [, name, bracketed] = NAMED.exec(raw.trim()) ?? []
  const address = (bracketed ?? raw).trim()

  if (!ADDRESS.test(address)) throw new Error('MAIL_FROM must be an address, for example TripMe <noreply@tripme.uz>')

  return { name: (name ?? '').replace(/^"|"$/g, '').trim() || 'TripMe', address }
}

export function mailConfig(env: NodeJS.ProcessEnv = process.env): IMailConfig | null {
  const host = env.MAIL_HOST?.trim()
  const from = env.MAIL_FROM?.trim()

  if (!host || !from) return null

  const port = Number(env.MAIL_PORT?.trim() || DEFAULT_PORT)

  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('MAIL_PORT must be a port number')

  const user = env.MAIL_USER?.trim() || null
  const password = env.MAIL_PASSWORD || null

  if (Boolean(user) !== Boolean(password)) throw new Error('MAIL_USER and MAIL_PASSWORD must be set together')

  const secure = port === IMPLICIT_TLS_PORT

  return {
    host,
    port,
    secure,
    requireTls: !secure && !LOCAL_HOSTS.includes(host),
    user,
    password,
    from: mailSender(from),
    notifications: mailNotificationsOn(env),
    timeoutMs: 12_000,
  }
}
