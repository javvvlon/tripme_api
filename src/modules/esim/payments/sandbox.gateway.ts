import { randomUUID } from 'node:crypto'
import { EsimPaymentState } from './gateway'
import type { IEsimGateway, IGatewayOpened, IGatewayOpening, IGatewayRefund, IGatewayStanding } from './gateway'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export class SandboxGateway implements IEsimGateway {
  readonly code = 'sandbox'
  readonly sandbox = true

  private readonly sessions = new Map<string, IGatewayStanding & { amountUzs: number }>()

  ready(): boolean {
    return true
  }

  sessionSecs(): number {
    return 1200
  }

  async open(input: IGatewayOpening): Promise<IGatewayOpened> {
    const externalId = randomUUID()

    this.sessions.set(externalId, { state: EsimPaymentState.Registered, paidUzs: 0, refundedUzs: 0, amountUzs: input.amountUzs })

    return { externalId, url: input.successUrl.replace('/esim/order/', '/esim/pay/') }
  }

  async standing(externalId: string): Promise<IGatewayStanding> {
    const session = this.sessions.get(externalId)

    return session
      ? { state: session.state, paidUzs: session.paidUzs, refundedUzs: session.refundedUzs }
      : { state: EsimPaymentState.Closed, paidUzs: 0, refundedUzs: 0 }
  }

  async refund(input: IGatewayRefund): Promise<void> {
    if (process.env.ESIM_SANDBOX_REFUND_FAIL === '1') throw new Error('Sandbox gateway refused the refund')

    const session = this.sessions.get(input.externalId)

    if (session) Object.assign(session, { state: EsimPaymentState.Refunded, refundedUzs: input.refundedUzs + input.amountUzs })
  }

  async receiptUrl(): Promise<string | null> {
    return null
  }

  settle(externalId: string, paid: boolean): void {
    const session = this.sessions.get(externalId)

    if (session?.state !== EsimPaymentState.Registered) return

    Object.assign(session, paid
      ? { state: EsimPaymentState.Paid, paidUzs: session.amountUzs }
      : { state: EsimPaymentState.Closed })
  }
}
