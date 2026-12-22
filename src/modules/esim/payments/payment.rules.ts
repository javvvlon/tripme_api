import { EsimPaymentState } from './gateway'
import type { IGatewayStanding } from './gateway'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const NUMBER_LIMIT = 36

export const SESSION_GRACE_SECS = 60

export const purchaseRef = (number: number | string): string => `ESIM-${number}`

export function nextPaymentNumber(purchase: number | string, taken: string[]): string {
  const prefix = `${purchaseRef(purchase)}-`
  const used = taken
    .filter(number => number.startsWith(prefix))
    .map(number => Number(number.slice(prefix.length)))
    .filter(Number.isInteger)

  return `${prefix}${Math.max(0, ...used) + 1}`.slice(0, NUMBER_LIMIT)
}

export interface IOpenSession {
  state: string
  url: string
  externalId: string | null
  createdAt: Date
}

export function sessionLive(row: IOpenSession, sessionSecs: number, now = Date.now()): boolean {
  return row.state === EsimPaymentState.Registered
    && Boolean(row.url)
    && Boolean(row.externalId)
    && now - row.createdAt.getTime() < sessionSecs * 1000
}

export function settledState(row: IOpenSession, remote: IGatewayStanding, sessionSecs: number, now = Date.now()): EsimPaymentState {
  const over = now - row.createdAt.getTime() >= (sessionSecs + SESSION_GRACE_SECS) * 1000

  return remote.state === EsimPaymentState.Registered && over ? EsimPaymentState.Closed : remote.state
}

export const capturedUzs = (amountUzs: number, remote: IGatewayStanding): boolean =>
  [EsimPaymentState.Paid, EsimPaymentState.Refunded].includes(remote.state) && remote.paidUzs >= amountUzs
