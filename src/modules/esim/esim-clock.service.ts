import { Injectable, Logger } from '@nestjs/common'
import type { OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common'
import { EsimService } from './esim.service'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export const ESIM_CLOCK_MS = 30 * 1000

@Injectable()
export class EsimClockService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(EsimClockService.name)

  private timer: NodeJS.Timeout | null = null

  private running = false

  constructor(private readonly esim: EsimService) {}

  onApplicationBootstrap(): void {
    if (process.env.ESIM_CLOCK === 'off' || process.env.NODE_ENV === 'test') return

    this.timer = setInterval(() => void this.tick(), ESIM_CLOCK_MS)
    this.timer.unref()
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer)
  }

  private async tick(): Promise<void> {
    if (this.running) return

    this.running = true

    try {
      await this.esim.tick()
    }
    catch (error) {
      this.logger.warn(`eSIM clock failed: ${String(error)}`)
    }
    finally {
      this.running = false
    }
  }
}
