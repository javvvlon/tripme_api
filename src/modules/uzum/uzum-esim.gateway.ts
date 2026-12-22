import { EsimPaymentState } from '~/modules/esim/payments/gateway'
import type { IEsimGateway, IFiscalLine, IGatewayOpened, IGatewayOpening, IGatewayRefund, IGatewayStanding } from '~/modules/esim/payments/gateway'
import { UzumClient } from './uzum.client'
import { UzumReceiptType, uzumConfig } from './uzum.config'
import type { IUzumConfig } from './uzum.config'
import { UzumRemoteStatus, fromTiyin, localeOf, refundOperation, registerOperation, toTiyin } from './uzum.rules'
import type { IUzumCart, IUzumRemote } from './uzum.rules'

const STATES: Record<string, EsimPaymentState> = {
  [UzumRemoteStatus.Registered]: EsimPaymentState.Registered,
  [UzumRemoteStatus.Authorized]: EsimPaymentState.Registered,
  [UzumRemoteStatus.Completed]: EsimPaymentState.Paid,
  [UzumRemoteStatus.Refunded]: EsimPaymentState.Refunded,
  [UzumRemoteStatus.Reversed]: EsimPaymentState.Closed,
  [UzumRemoteStatus.Declined]: EsimPaymentState.Closed,
}

export function esimStanding(remote: IUzumRemote): IGatewayStanding {
  const paidUzs = fromTiyin(remote.completedAmount)
  const reversed = remote.status === UzumRemoteStatus.Reversed && paidUzs > 0

  if (reversed) return { state: EsimPaymentState.Refunded, paidUzs, refundedUzs: paidUzs }

  const refundedUzs = fromTiyin(remote.refundedAmount)
  const state = STATES[remote.status] ?? EsimPaymentState.Registered

  return { state: state === EsimPaymentState.Refunded && refundedUzs < paidUzs ? EsimPaymentState.Paid : state, paidUzs, refundedUzs }
}

export function esimCart(cartId: string, line: IFiscalLine, amountUzs: number): IUzumCart {
  const total = toTiyin(amountUzs)
  const principal: Record<string, string> = line.principalTin.length === 14 ? { PINFL: line.principalTin } : { TIN: line.principalTin }

  return {
    cartId,
    receiptType: UzumReceiptType.Purchase,
    items: [{
      title: line.title.slice(0, 63),
      productId: line.productId,
      quantity: 1,
      unitPrice: total,
      total,
      receiptParams: { spic: line.productCode, packageCode: line.packageCode, vatPercent: line.vatPercent, ...principal },
    }],
    total,
  }
}

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export class UzumEsimGateway implements IEsimGateway {
  readonly code = 'uzum'
  readonly sandbox = false

  constructor(private readonly config: () => IUzumConfig = uzumConfig) {}

  ready(): boolean {
    const config = this.config()

    return config.enabled && config.receipts
  }

  sessionSecs(): number {
    return this.config().sessionSecs
  }

  async open(input: IGatewayOpening): Promise<IGatewayOpened> {
    if (!input.fiscal) throw new Error('an eSIM payment needs the receipt details')

    const config = this.config()
    const registered = await this.client().register({
      amount: toTiyin(input.amountUzs),
      clientId: input.clientRef,
      orderNumber: input.number,
      details: input.details,
      successUrl: input.successUrl,
      failureUrl: input.failureUrl,
      sessionSecs: config.sessionSecs,
      locale: localeOf(input.locale),
      cart: esimCart(input.number, input.fiscal, input.amountUzs),
      operationId: registerOperation(input.number),
    })

    return { externalId: registered.orderId, url: registered.paymentRedirectUrl }
  }

  async standing(externalId: string): Promise<IGatewayStanding> {
    return esimStanding(await this.client().status(externalId))
  }

  async refund(input: IGatewayRefund): Promise<void> {
    if (!input.fiscal) throw new Error('an eSIM refund needs the receipt details')

    await this.client().refund(
      input.externalId,
      toTiyin(input.amountUzs),
      esimCart(input.number, input.fiscal, input.amountUzs),
      refundOperation(input.number, input.refundedUzs, input.amountUzs),
    )
  }

  async receiptUrl(externalId: string): Promise<string | null> {
    const receipts = await this.client().receipts(externalId)

    return receipts.find(receipt => receipt.receiptType === UzumReceiptType.Purchase)?.receiptUrl ?? null
  }

  private client(): UzumClient {
    return new UzumClient(this.config())
  }
}
