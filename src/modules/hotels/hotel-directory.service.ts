import { Injectable, Logger } from '@nestjs/common'
import type { OnModuleDestroy, OnModuleInit } from '@nestjs/common'
import { DataSource } from 'typeorm'
import type { HotelKind, IHotelBrief, IHotelPhoto } from './hotel.contracts'
import { linkKey, setDirectory } from './hotel-directory'
import { briefOf } from './hotel.rules'

const REFRESH_MS = 60_000

interface IDirectoryRow {
  operator: string
  code: string
  hotel_id: string
  name: string
  stars: number | null
  kind: HotelKind
  resort: string
  photos: IHotelPhoto[]
}

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Injectable()
export class HotelDirectoryService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(HotelDirectoryService.name)
  private timer: NodeJS.Timeout | null = null
  private running: Promise<void> | null = null
  private again = false

  constructor(private readonly dataSource: DataSource) {}

  onModuleInit(): void {
    void this.refresh()
    this.timer = setInterval(() => void this.refresh(), REFRESH_MS)
    this.timer.unref?.()
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer)
  }

  refresh(): Promise<void> {
    if (this.running) {
      this.again = true

      return this.running
    }

    this.running = this.load()
      .catch(error => this.logger.warn(`hotel directory refresh failed: ${String(error)}`))
      .finally(() => {
        this.running = null

        if (this.again) {
          this.again = false
          void this.refresh()
        }
      })

    return this.running
  }

  private async load(): Promise<void> {
    const rows = await this.dataSource.query<IDirectoryRow[]>(`
      select s.operator, s.code, h.id as hotel_id, h.name, h.stars, h.kind, h.resort, h.photos
      from supplier_hotels s
      join hotels h on h.id = s.hotel_id
      where s.state in ('auto', 'confirmed')
        and h.status = 'published'
        and h.archived_at is null
    `)

    const links = new Map<string, string>()
    const briefs = new Map<string, IHotelBrief>()

    for (const row of rows) {
      links.set(linkKey(row.operator, row.code), row.hotel_id)

      if (!briefs.has(row.hotel_id)) {
        briefs.set(row.hotel_id, briefOf({
          id: row.hotel_id,
          name: row.name,
          stars: row.stars,
          kind: row.kind,
          resort: row.resort,
          photos: Array.isArray(row.photos) ? row.photos : [],
        }))
      }
    }

    setDirectory(links, briefs)
  }
}
