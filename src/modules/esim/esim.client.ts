import type { IIssuedEsim } from './provider/esim-provider'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export interface IClientEsimPlan {
  id: string
  country: string
  title: string
  data_gb: number | null
  dataMb: number | null
  days: number
  networks: string[]
}

export type IClientIssuedEsim = Omit<IIssuedEsim, 'providerRef'>

const text = (value: unknown): string => (typeof value === 'string' ? value : '')

const textOrNull = (value: unknown): string | null => (typeof value === 'string' && value ? value : null)

const amount = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

export const gigabytes = (dataMb: number | null): number | null => (dataMb === null ? null : Math.round(dataMb / 1024 * 10) / 10)

export function clientPlan(stored: Record<string, unknown> | null): IClientEsimPlan {
  const plan = stored ?? {}
  const dataMb = amount(plan.dataMb)

  return {
    id: text(plan.id),
    country: text(plan.country),
    title: text(plan.title),
    data_gb: gigabytes(dataMb),
    dataMb,
    days: amount(plan.days) ?? 0,
    networks: Array.isArray(plan.networks) ? plan.networks.filter((name): name is string => typeof name === 'string') : [],
  }
}

export function clientEsim(stored: Record<string, unknown> | null): IClientIssuedEsim | null {
  if (!stored) return null

  return {
    iccid: text(stored.iccid),
    smdp: text(stored.smdp),
    activationCode: text(stored.activationCode),
    lpa: text(stored.lpa),
    apn: textOrNull(stored.apn),
    qrUrl: textOrNull(stored.qrUrl),
  }
}
