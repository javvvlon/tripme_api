import { Injectable, Logger } from '@nestjs/common'
import type { OnModuleDestroy, OnModuleInit } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { DataSource, In, IsNull, Repository } from 'typeorm'
import type { SearchCriteria } from '~/modules/search/contracts/search'
import type { Offer } from '~/modules/search/models/Offer'
import { HotelEntity, SupplierHotelEntity } from './hotel.entities'
import { HotelDirectoryService } from './hotel-directory.service'
import { autoTarget } from './hotel-match'
import type { IMatchCandidate } from './hotel-match'
import { SEEN_DAYS_KEPT, collectHits, dayKey, daysAgo } from './hotel-seen'
import type { ISupplierHit } from './hotel-seen'
import type { IDirectoryHit } from './hotel-lookup'

const FLUSH_MS = 30_000

const MAX_BUFFER = 5_000

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Injectable()
export class SupplierHotelsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SupplierHotelsService.name)
  private buffer = new Map<string, ISupplierHit>()
  private timer: NodeJS.Timeout | null = null
  private flushing: Promise<void> | null = null

  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(HotelEntity) private readonly hotels: Repository<HotelEntity>,
    @InjectRepository(SupplierHotelEntity) private readonly rows: Repository<SupplierHotelEntity>,
    private readonly directory: HotelDirectoryService,
  ) {}

  onModuleInit(): void {
    this.timer = setInterval(() => void this.flush(), FLUSH_MS)
    this.timer.unref?.()
  }

  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer)

    await this.flush()
  }

  record(criteria: Pick<SearchCriteria, 'mode' | 'to'>, offers: Offer[], countImpressions: boolean): void {
    try {
      collectHits(this.buffer, criteria, offers, countImpressions)

      if (this.buffer.size >= MAX_BUFFER) void this.flush()
    }
    catch (error) {
      this.logger.warn(`supplier hotels record failed: ${String(error)}`)
    }
  }

  flush(): Promise<void> {
    if (this.flushing) return this.flushing
    if (!this.buffer.size) return Promise.resolve()

    const batch = [...this.buffer.values()]

    this.buffer = new Map()

    this.flushing = this.write(batch)
      .catch(error => this.logger.warn(`supplier hotels flush failed: ${String(error)}`))
      .finally(() => {
        this.flushing = null
      })

    return this.flushing
  }

  private async write(batch: ISupplierHit[]): Promise<void> {
    const today = dayKey(new Date())
    const payload = batch.map(hit => ({
      operator: hit.operator,
      code: hit.code,
      name: hit.name,
      stars: hit.stars,
      kind: hit.kind,
      country: hit.country,
      resort: hit.resort,
      raw_resort: hit.rawResort,
      lat: hit.lat,
      lng: hit.lng,
      sample: { rooms: [...hit.rooms], meals: [...hit.meals], price: hit.price },
      seen_days: hit.hits ? { [today]: hit.hits } : {},
    }))

    const written = await this.dataSource.query<Array<{ id: string, country: string, inserted: boolean }>>(`
      insert into supplier_hotels (operator, code, name, stars, kind, country, resort, raw_resort, lat, lng, sample, seen_days)
      select x.operator, x.code, x.name, x.stars, x.kind, x.country, x.resort, x.raw_resort, x.lat, x.lng, x.sample, x.seen_days
      from jsonb_to_recordset($1::jsonb) as x(
        operator text, code text, name text, stars int, kind text, country text, resort text, raw_resort text,
        lat double precision, lng double precision, sample jsonb, seen_days jsonb
      )
      on conflict (operator, code) do update set
        name = case when excluded.name <> '' then excluded.name else supplier_hotels.name end,
        stars = coalesce(excluded.stars, supplier_hotels.stars),
        kind = coalesce(excluded.kind, supplier_hotels.kind),
        country = case when excluded.country <> '' then excluded.country else supplier_hotels.country end,
        resort = case when excluded.resort <> '' then excluded.resort else supplier_hotels.resort end,
        raw_resort = case when excluded.raw_resort <> '' then excluded.raw_resort else supplier_hotels.raw_resort end,
        lat = coalesce(excluded.lat, supplier_hotels.lat),
        lng = coalesce(excluded.lng, supplier_hotels.lng),
        sample = excluded.sample,
        seen_days = (
          select coalesce(jsonb_object_agg(days.day, days.total), '{}'::jsonb)
          from (
            select merged.key as day, sum(merged.value::int) as total
            from (
              select key, value from jsonb_each_text(supplier_hotels.seen_days)
              union all
              select key, value from jsonb_each_text(excluded.seen_days)
            ) as merged
            where merged.key >= $2
            group by merged.key
          ) as days
        ),
        last_seen_at = now()
      returning id, country, (xmax = 0) as inserted
    `, [JSON.stringify(payload), daysAgo(SEEN_DAYS_KEPT)])
    const inserted = written.filter(row => row.inserted)

    if (inserted.length) await this.autoLink({ ids: inserted.map(row => row.id) })
  }

  async discover(hits: IDirectoryHit[]): Promise<number> {
    const payload = hits.map(hit => ({
      operator: hit.operator,
      code: hit.code,
      name: hit.name,
      stars: hit.stars,
      kind: hit.kind,
      country: hit.country,
      resort: hit.resort,
      raw_resort: hit.rawResort,
    }))

    const inserted = await this.dataSource.query<Array<{ id: string }>>(`
      insert into supplier_hotels (operator, code, name, stars, kind, country, resort, raw_resort, sample)
      select distinct on (x.operator, x.code) x.operator, x.code, x.name, x.stars, x.kind, x.country, x.resort, x.raw_resort, '{"directory": true}'::jsonb
      from jsonb_to_recordset($1::jsonb) as x(operator text, code text, name text, stars int, kind text, country text, resort text, raw_resort text)
      on conflict (operator, code) do nothing
      returning id
    `, [JSON.stringify(payload)])

    if (inserted.length) await this.autoLink({ ids: inserted.map(row => row.id) })

    return inserted.length
  }

  async autoLink(scope: { ids?: string[], country?: string }): Promise<number> {
    const where = scope.ids?.length
      ? { id: In(scope.ids), state: 'pending' as const, hotelId: IsNull() }
      : { country: scope.country ?? '', state: 'pending' as const, hotelId: IsNull() }

    const pending = await this.rows.find({ where })

    if (!pending.length) return 0

    const countries = [...new Set(pending.map(row => row.country).filter(Boolean))]

    if (!countries.length) return 0

    const hotels = await this.hotels.find({
      where: { country: In(countries), archivedAt: IsNull() },
      select: { id: true, name: true, altNames: true, stars: true, resort: true, lat: true, lng: true, country: true },
    })

    const byCountry = new Map<string, IMatchCandidate[]>()

    for (const hotel of hotels) {
      const list = byCountry.get(hotel.country) ?? []

      list.push({ id: hotel.id, name: hotel.name, altNames: hotel.altNames, stars: hotel.stars, resort: hotel.resort, lat: hotel.lat, lng: hotel.lng })
      byCountry.set(hotel.country, list)
    }

    let linked = 0

    for (const row of pending) {
      const candidates = (byCountry.get(row.country) ?? []).filter(hotel => !row.rejectedHotelIds.includes(hotel.id))
      const target = autoTarget(row, candidates)

      if (!target) continue

      await this.rows.update({ id: row.id, state: 'pending' }, {
        hotelId: target.id,
        state: 'auto',
        score: target.score,
        matchedAt: new Date(),
        matchedBy: null,
      })
      linked++
    }

    if (linked) void this.directory.refresh()

    return linked
  }
}
