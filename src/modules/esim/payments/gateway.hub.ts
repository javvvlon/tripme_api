import { Injectable } from '@nestjs/common'
import { esimSandbox } from '../esim.links'
import type { IEsimGateway } from './gateway'
import { SandboxGateway } from './sandbox.gateway'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Injectable()
export class EsimGatewayHub {
  readonly sandbox = new SandboxGateway()

  private real: IEsimGateway | null = null

  register(gateway: IEsimGateway): void {
    this.real = gateway
  }

  current(): IEsimGateway | null {
    if (this.real?.ready()) return this.real

    return esimSandbox() ? this.sandbox : null
  }

  byCode(code: string): IEsimGateway | null {
    return [this.real, this.sandbox].find(gateway => gateway?.code === code) ?? null
  }
}
