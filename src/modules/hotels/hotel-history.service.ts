import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { DataSource, Repository } from 'typeorm'
import { HotelEventEntity } from './hotel.entities'
import type { SupplierHotelEntity } from './hotel.entities'
import type { HotelChanges, HotelEventKind, IHotelEventSupplier } from './hotel.contracts'

const HISTORY_LIMIT = 200

export const supplierOf = (row: Pick<SupplierHotelEntity, 'id' | 'operator' | 'code' | 'name'>): IHotelEventSupplier => ({
  id: row.id,
  operator: row.operator,
  code: row.code,
  name: row.name,
})

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Injectable()
export class HotelHistoryService {
  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(HotelEventEntity) private readonly events: Repository<HotelEventEntity>,
  ) {}

  async log(hotelId: string, kind: HotelEventKind, actorId: string | null, extra: { changes?: HotelChanges, supplier?: IHotelEventSupplier | null } = {}): Promise<void> {
    await this.events.save(this.events.create({
      hotelId,
      kind,
      actorId,
      changes: extra.changes ?? {},
      supplier: extra.supplier ?? null,
    }))
  }

  async names(ids: Array<string | null>): Promise<Map<string, string>> {
    const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))]

    if (!wanted.length) return new Map()

    const users = await this.dataSource.query<Array<{ id: string, first_name: string, last_name: string }>>(
      `select id, first_name, last_name from users where id = any($1::uuid[])`,
      [wanted],
    )

    return new Map(users.map(user => [user.id, `${user.first_name} ${user.last_name}`.trim()]))
  }

  async list(hotelId: string) {
    const events = await this.events.find({ where: { hotelId }, order: { createdAt: 'DESC' }, take: HISTORY_LIMIT })
    const names = await this.names(events.map(event => event.actorId))

    return events.map(event => ({
      id: event.id,
      kind: event.kind,
      at: event.createdAt,
      actor: event.actorId ? { id: event.actorId, name: names.get(event.actorId) ?? '' } : null,
      changes: event.changes,
      supplier: event.supplier,
    }))
  }
}
