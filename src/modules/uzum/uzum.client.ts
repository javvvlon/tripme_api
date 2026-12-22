import type { IUzumConfig } from './uzum.config'
import type { IUzumCart, IUzumRemote } from './uzum.rules'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export interface IUzumRegisterInput {
  amount: number
  clientId: string
  orderNumber: string
  details: string
  successUrl: string
  failureUrl: string
  sessionSecs: number
  locale: string
  cart: IUzumCart | null
  operationId: string
}

export interface IUzumRegistered {
  orderId: string
  paymentRedirectUrl: string
}

export interface IUzumReceipt {
  receiptType: string
  receiptUrl: string
}

interface IApiResponse<T> {
  errorCode?: number
  message?: string
  result?: T
}

const TIMEOUT_MS = 15_000

export class UzumError extends Error {
  constructor(readonly code: number, message: string) {
    super(message)
  }
}

type Fetcher = typeof fetch

export class UzumClient {
  constructor(
    private readonly config: IUzumConfig,
    private readonly fetcher: Fetcher = fetch,
  ) {}

  register(input: IUzumRegisterInput): Promise<IUzumRegistered> {
    const body: Record<string, unknown> = {
      amount: input.amount,
      clientId: input.clientId,
      currency: 860,
      paymentDetails: input.details.slice(0, 1024),
      orderNumber: input.orderNumber,
      successUrl: input.successUrl,
      failureUrl: input.failureUrl,
      viewType: 'REDIRECT',
      paymentParams: { payType: 'ONE_STEP' },
      sessionTimeoutSecs: input.sessionSecs,
    }

    if (input.cart) body.merchantParams = { cart: input.cart }

    return this.call<IUzumRegistered>('/api/v1/payment/register', body, input.locale, input.operationId)
  }

  status(orderId: string): Promise<IUzumRemote> {
    return this.call<IUzumRemote>('/api/v1/payment/getOrderStatus', { orderId }, null, null)
  }

  async receipts(orderId: string): Promise<IUzumReceipt[]> {
    return (await this.call<{ receipts?: IUzumReceipt[] }>('/api/v1/payment/getReceipts', { orderId }, null, null)).receipts ?? []
  }

  refund(orderId: string, amount: number, cart: IUzumCart | null, operation: string): Promise<{ operationId: string }> {
    const body: Record<string, unknown> = { orderId, amount }

    if (cart) body.cart = { total: cart.total, items: cart.items.map(item => ({ productId: item.productId, quantity: item.quantity, receiptParams: item.receiptParams })) }

    return this.call<{ operationId: string }>('/api/v1/acquiring/refund', body, null, operation)
  }

  private async call<T>(path: string, body: Record<string, unknown>, locale: string | null, operation: string | null): Promise<T> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Terminal-Id': this.config.terminalId,
      'X-API-Key': this.config.apiKey,
    }

    if (locale) headers['Content-Language'] = locale
    if (operation) headers['X-Operation-Id'] = operation

    const response = await this.fetcher(`${this.config.baseUrl}${path}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    const payload = await response.json().catch(() => null) as IApiResponse<T> | null

    if (!response.ok || !payload) throw new UzumError(response.status, `Uzum answered ${response.status}`)
    if (payload.errorCode !== 0 || !payload.result) throw new UzumError(payload.errorCode ?? -1, payload.message || 'Uzum refused the request')

    return payload.result
  }
}
