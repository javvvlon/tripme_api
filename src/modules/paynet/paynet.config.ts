/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export const PAYNET_SERVICE_NAME = 'TripMe'

export const PAYNET_ORDER_FIELD = 'order_id'

const DEFAULT_ORDER_SERVICE = 1

export interface IPaynetConfig {
  enabled: boolean
  login: string
  password: string
  allowedIps: string[]
  orderServiceId: number
}

export function paynetConfig(env: NodeJS.ProcessEnv = process.env): IPaynetConfig {
  const login = env.PAYNET_LOGIN?.trim() ?? ''
  const password = env.PAYNET_PASSWORD ?? ''
  const service = Number(env.PAYNET_ORDER_SERVICE_ID)

  return {
    enabled: env.PAYNET_ENABLED === '1' && Boolean(login) && Boolean(password),
    login,
    password,
    allowedIps: (env.PAYNET_ALLOWED_IPS ?? '').split(',').map(ip => ip.trim()).filter(Boolean),
    orderServiceId: Number.isInteger(service) && service > 0 ? service : DEFAULT_ORDER_SERVICE,
  }
}

export const paynetOn = (): boolean => paynetConfig().enabled
