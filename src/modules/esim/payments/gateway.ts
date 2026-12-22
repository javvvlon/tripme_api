/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export enum EsimPaymentState {
  New = 'new',
  Registered = 'registered',
  Paid = 'paid',
  Refunded = 'refunded',
  Closed = 'closed',
  Failed = 'failed',
}

export interface IFiscalLine {
  title: string
  productId: string
  principalTin: string
  productCode: string
  packageCode: string
  vatPercent: number
}

export interface IGatewayOpening {
  number: string
  clientRef: string
  amountUzs: number
  details: string
  successUrl: string
  failureUrl: string
  locale: string
  fiscal: IFiscalLine | null
}

export interface IGatewayOpened {
  externalId: string
  url: string
}

export interface IGatewayStanding {
  state: EsimPaymentState
  paidUzs: number
  refundedUzs: number
}

export interface IGatewayRefund {
  externalId: string
  number: string
  amountUzs: number
  refundedUzs: number
  fiscal: IFiscalLine | null
}

export interface IEsimGateway {
  readonly code: string
  readonly sandbox: boolean
  ready(): boolean
  sessionSecs(): number
  open(input: IGatewayOpening): Promise<IGatewayOpened>
  standing(externalId: string): Promise<IGatewayStanding>
  refund(input: IGatewayRefund): Promise<void>
  receiptUrl(externalId: string): Promise<string | null>
}
