/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export const UZUM_DEFAULT_SPIC = '10703999001000000'

export const UZUM_DEFAULT_PACKAGE_CODE = '1495086'

const DEFAULT_SESSION_SECS = 1200

const SESSION_LIMITS = { min: 600, max: 1800 }

export enum UzumReceiptType {
  Purchase = 'PURCHASE',
  Prepaid = 'PREPAID',
}

export interface IUzumConfig {
  enabled: boolean
  terminalId: string
  apiKey: string
  baseUrl: string
  receipts: boolean
  spic: string
  packageCode: string
  vatPercent: number | null
  depositReceipt: UzumReceiptType
  sessionSecs: number
  allowedIps: string[]
}

const vatOf = (value: string | undefined): number | null => {
  if (value === undefined || value.trim() === '') return null

  const vat = Number(value)

  return Number.isInteger(vat) && vat >= 0 && vat <= 100 ? vat : null
}

export function uzumConfig(env: NodeJS.ProcessEnv = process.env): IUzumConfig {
  const terminalId = env.UZUM_TERMINAL_ID?.trim() ?? ''
  const apiKey = env.UZUM_API_KEY?.trim() ?? ''
  const baseUrl = (env.UZUM_BASE_URL?.trim() ?? '').replace(/\/+$/, '')
  const session = Number(env.UZUM_SESSION_SECS)

  return {
    enabled: env.UZUM_ENABLED === '1' && Boolean(terminalId) && Boolean(apiKey) && Boolean(baseUrl),
    terminalId,
    apiKey,
    baseUrl,
    receipts: env.UZUM_RECEIPTS === '1',
    spic: env.UZUM_SPIC?.trim() || UZUM_DEFAULT_SPIC,
    packageCode: env.UZUM_PACKAGE_CODE?.trim() || UZUM_DEFAULT_PACKAGE_CODE,
    vatPercent: vatOf(env.UZUM_VAT_PERCENT),
    depositReceipt: env.UZUM_DEPOSIT_RECEIPT?.trim().toUpperCase() === UzumReceiptType.Prepaid ? UzumReceiptType.Prepaid : UzumReceiptType.Purchase,
    sessionSecs: Number.isInteger(session) && session >= SESSION_LIMITS.min && session <= SESSION_LIMITS.max ? session : DEFAULT_SESSION_SECS,
    allowedIps: (env.UZUM_ALLOWED_IPS ?? '').split(',').map(ip => ip.trim()).filter(Boolean),
  }
}

export const receiptsReady = (config: IUzumConfig): boolean =>
  !config.receipts || (/^\d{17}$/.test(config.spic) && Boolean(config.packageCode) && config.vatPercent !== null)
