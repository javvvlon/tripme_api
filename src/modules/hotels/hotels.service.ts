import { BadRequestException, ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common'
import { publishForbidden } from '~/modules/auth/rules/access.errors'
import { InjectRepository } from '@nestjs/typeorm'
import { DataSource, In, IsNull, Not, Repository } from 'typeorm'
import { COUNTRY_LABELS } from '~/modules/suppliers/dictionary/dictionary.seed'
import { assertArchived } from '~/shared/helpers/archive'
import { MAX_IMAGE_BYTES, StorageService } from '~/shared/storage/storage.service'
import type { IUploadedFile } from '~/shared/storage/storage.service'
import { MediaService } from '~/shared/storage/media.service'
import { HotelEntity, SupplierHotelEntity } from './hotel.entities'
import { HotelDirectoryService } from './hotel-directory.service'
import { SupplierHotelsService } from './supplier-hotels.service'
import { HotelHistoryService, supplierOf } from './hotel-history.service'
import { COMPLETENESS_CHECKS, briefOf, cleanPatch, completenessOf, conflictsOf, diffOf, publishProblems } from './hotel.rules'
import type { HotelPatch } from './hotel.rules'
import { DEMAND_DAYS, daysAgo, demandOf, hotelDemand } from './hotel-seen'

export interface IHotelListQuery {
  q?: string
  country?: string
  page?: string
  per_page?: string
}

const PAGE_SIZE = 30

const MATCH_FIELDS: Array<keyof HotelPatch> = ['name', 'altNames', 'stars', 'resort', 'lat', 'lng', 'country']

export const countryLabelOf = (slug: string): string => COUNTRY_LABELS[slug]?.[0] ?? slug

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Injectable()
export class HotelsService {
  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(HotelEntity) private readonly hotels: Repository<HotelEntity>,
    @InjectRepository(SupplierHotelEntity) private readonly rows: Repository<SupplierHotelEntity>,
    private readonly directory: HotelDirectoryService,
    private readonly supplierHotels: SupplierHotelsService,
    private readonly storage: StorageService,
    private readonly media: MediaService,
    private readonly history: HotelHistoryService,
  ) {}

  private async demandByHotel(ids?: string[]): Promise<Map<string, { demand: number, operators: number }>> {
    const rows = await this.rows.find({
      where: { hotelId: ids ? In(ids) : Not(IsNull()) },
      select: { hotelId: true, seenDays: true, state: true },
    })
    const since = daysAgo(DEMAND_DAYS)
    const grouped = new Map<string, Array<SupplierHotelEntity>>()

    for (const row of rows) {
      if (!row.hotelId || row.state === 'not_hotel') continue

      grouped.set(row.hotelId, [...(grouped.get(row.hotelId) ?? []), row])
    }

    return new Map([...grouped].map(([id, linked]) => [id, {
      demand: hotelDemand(linked.map(row => row.seenDays), since),
      operators: new Set(linked.map(row => row.operator)).size,
    }]))
  }

  private completeness(hotel: HotelEntity) {
    const { score, missing } = completenessOf(hotel)

    return { score, total: COMPLETENESS_CHECKS.length, missing }
  }

  async list(query: IHotelListQuery) {
    const page = Math.max(1, Number(query.page) || 1)
    const perPage = Math.min(100, Math.max(10, Number(query.per_page) || PAGE_SIZE))
    const needle = (query.q ?? '').trim().toLowerCase()

    const all = await this.hotels.find({ order: { updatedAt: 'DESC' } })
    const demand = await this.demandByHotel()

    let codes = new Set<string>()

    if (needle) {
      const matched = await this.rows.find({ where: { hotelId: Not(IsNull()) }, select: { hotelId: true, code: true, name: true } })

      codes = new Set(matched
        .filter(row => row.code.toLowerCase() === needle || row.name.toLowerCase().includes(needle))
        .map(row => row.hotelId!))
    }

    const filtered = all.filter((hotel) => {
      if (query.country && hotel.country !== query.country) return false

      if (needle) {
        const names = [hotel.name, ...hotel.altNames].map(name => name.toLowerCase())

        if (!names.some(name => name.includes(needle)) && !codes.has(hotel.id)) return false
      }

      return true
    })

    const demandOfHotel = (id: string) => demand.get(id)?.demand ?? 0

    filtered.sort((a, b) => Number(Boolean(a.archivedAt)) - Number(Boolean(b.archivedAt))
      || demandOfHotel(b.id) - demandOfHotel(a.id)
      || a.name.localeCompare(b.name, 'ru'))

    const slice = filtered.slice((page - 1) * perPage, page * perPage)
    const names = await this.history.names(slice.map(hotel => hotel.updatedBy))

    const countries = [...new Set(all.filter(hotel => !hotel.archivedAt && hotel.country).map(hotel => hotel.country))]
      .map(slug => ({ slug, label: all.find(hotel => hotel.country === slug)?.countryLabel || countryLabelOf(slug) }))
      .sort((a, b) => a.label.localeCompare(b.label, 'ru'))

    return {
      items: slice.map(hotel => ({
        id: hotel.id,
        name: hotel.name,
        stars: hotel.stars,
        kind: hotel.kind,
        country: hotel.country,
        country_label: hotel.countryLabel || countryLabelOf(hotel.country),
        resort: hotel.resort,
        status: hotel.status,
        archived_at: hotel.archivedAt,
        cover: hotel.photos[0]?.url ?? null,
        photos: hotel.photos.length,
        completeness: this.completeness(hotel),
        demand: demandOfHotel(hotel.id),
        operators: demand.get(hotel.id)?.operators ?? 0,
        updated_by: hotel.updatedBy ? { id: hotel.updatedBy, name: names.get(hotel.updatedBy) ?? '' } : null,
        updated_at: hotel.updatedAt,
      })),
      total: filtered.length,
      page,
      per_page: perPage,
      pages: Math.max(1, Math.ceil(filtered.length / perPage)),
      countries,
    }
  }

  async stats() {
    const since = daysAgo(DEMAND_DAYS)
    const [hotels, rows] = await Promise.all([
      this.hotels.find({ where: { archivedAt: IsNull() }, select: { id: true, status: true, photos: true } }),
      this.rows.find({ select: { id: true, hotelId: true, state: true, seenDays: true, skippedUntil: true } }),
    ])

    const covered = new Set(hotels.filter(hotel => hotel.status === 'published' && hotel.photos.length).map(hotel => hotel.id))
    const now = Date.now()

    let seen = 0
    let shown = 0
    let pending = 0

    for (const row of rows) {
      if (row.state === 'not_hotel') continue

      const demand = demandOf(row.seenDays, since)

      seen += demand
      if (row.hotelId && covered.has(row.hotelId) && row.state !== 'pending') shown += demand
      if (row.state === 'pending' && (!row.skippedUntil || row.skippedUntil.getTime() < now)) pending++
    }

    return {
      total: hotels.length,
      published: hotels.filter(hotel => hotel.status === 'published').length,
      no_photos: hotels.filter(hotel => !hotel.photos.length).length,
      pending,
      auto: rows.filter(row => row.state === 'auto').length,
      coverage: { seen, shown, percent: seen ? Math.round(shown / seen * 100) : 0 },
    }
  }

  async find(id: string): Promise<HotelEntity> {
    const hotel = await this.hotels.findOne({ where: { id } })

    if (!hotel) throw new NotFoundException('Hotel not found')

    return hotel
  }

  async detail(id: string) {
    const hotel = await this.find(id)
    const names = await this.history.names([hotel.updatedBy])
    const linked = await this.rows.find({ where: { hotelId: id }, order: { lastSeenAt: 'DESC' } })
    const since = daysAgo(DEMAND_DAYS)

    return {
      ...this.toAdmin(hotel),
      updated_by: hotel.updatedBy ? { id: hotel.updatedBy, name: names.get(hotel.updatedBy) ?? '' } : null,
      completeness: this.completeness(hotel),
      problems: publishProblems(hotel),
      demand: hotelDemand(linked.map(row => row.seenDays), since),
      suppliers: linked.map(row => ({
        id: row.id,
        operator: row.operator,
        code: row.code,
        name: row.name,
        stars: row.stars,
        resort: row.resort,
        state: row.state,
        score: row.score,
        demand: demandOf(row.seenDays, since),
        last_seen_at: row.lastSeenAt,
      })),
    }
  }

  toAdmin(hotel: HotelEntity) {
    return {
      id: hotel.id,
      name: hotel.name,
      alt_names: hotel.altNames,
      kind: hotel.kind,
      stars: hotel.stars,
      country: hotel.country,
      country_label: hotel.countryLabel || countryLabelOf(hotel.country),
      resort: hotel.resort,
      address: hotel.address,
      lat: hotel.lat,
      lng: hotel.lng,
      airport: hotel.airport,
      airport_km: hotel.airportKm,
      transfer_min: hotel.transferMin,
      check_in: hotel.checkIn,
      check_out: hotel.checkOut,
      opened_year: hotel.openedYear,
      renovated_year: hotel.renovatedYear,
      suits_for: hotel.suitsFor,
      amenities: hotel.amenities,
      top_amenities: hotel.topAmenities,
      beach_line: hotel.beachLine,
      beach_type: hotel.beachType,
      beach_m: hotel.beachM,
      territory_ha: hotel.territoryHa,
      photos: hotel.photos,
      texts: hotel.texts,
      status: hotel.status,
      published_at: hotel.publishedAt,
      archived_at: hotel.archivedAt,
      created_at: hotel.createdAt,
      updated_at: hotel.updatedAt,
    }
  }

  toPublic(hotel: HotelEntity) {
    return {
      id: hotel.id,
      name: hotel.name,
      kind: hotel.kind,
      stars: hotel.stars,
      country: hotel.country,
      country_label: hotel.countryLabel || countryLabelOf(hotel.country),
      resort: hotel.resort,
      address: hotel.address,
      lat: hotel.lat,
      lng: hotel.lng,
      airport: hotel.airport,
      airport_km: hotel.airportKm,
      transfer_min: hotel.transferMin,
      check_in: hotel.checkIn,
      check_out: hotel.checkOut,
      opened_year: hotel.openedYear,
      renovated_year: hotel.renovatedYear,
      suits_for: hotel.suitsFor,
      amenities: hotel.amenities,
      top_amenities: hotel.topAmenities,
      beach_line: hotel.beachLine,
      beach_type: hotel.beachType,
      beach_m: hotel.beachM,
      territory_ha: hotel.territoryHa,
      photos: hotel.photos,
      texts: hotel.texts,
    }
  }

  async published(id: string) {
    const hotel = await this.hotels.findOne({ where: { id, status: 'published', archivedAt: IsNull() } })

    if (!hotel) throw new NotFoundException('Hotel not found')

    return this.toPublic(hotel)
  }

  async create(body: Record<string, unknown>, userId: string): Promise<HotelEntity> {
    const patch = cleanPatch(body)

    if (!patch.name) throw new BadRequestException('Name is required')

    const hotel = await this.hotels.save(this.hotels.create({
      ...patch,
      countryLabel: patch.countryLabel || (patch.country ? countryLabelOf(patch.country) : ''),
      createdBy: userId,
      updatedBy: userId,
    }))

    await this.history.log(hotel.id, 'created', userId)

    if (hotel.country) await this.supplierHotels.autoLink({ country: hotel.country })

    return hotel
  }

  async update(id: string, body: Record<string, unknown>, userId: string, publisher: boolean) {
    const hotel = await this.find(id)

    if (!publisher && hotel.status === 'published') throw publishForbidden()

    const patch = cleanPatch(body)
    const base = body.base && typeof body.base === 'object' ? cleanPatch(body.base as Record<string, unknown>) : null

    if (base && body.force !== true) {
      const fields = conflictsOf(hotel, base, patch)

      if (fields.length) {
        const names = await this.history.names([hotel.updatedBy])

        throw new ConflictException({
          statusCode: 409,
          code: 'conflict',
          message: 'Someone else changed these fields after you opened the card',
          fields,
          updated_by: hotel.updatedBy ? { id: hotel.updatedBy, name: names.get(hotel.updatedBy) ?? '' } : null,
          updated_at: hotel.updatedAt,
          card: await this.detail(id),
        })
      }
    }

    if (patch.name === '') delete patch.name
    if (patch.country && patch.country !== hotel.country && !patch.countryLabel) patch.countryLabel = countryLabelOf(patch.country)

    const changes = diffOf(hotel, patch)

    if (!Object.keys(changes).length) return this.detail(id)

    Object.assign(hotel, patch, { updatedBy: userId, updatedAt: new Date() })

    const saved = await this.hotels.save(hotel)

    await this.history.log(id, 'updated', userId, { changes })

    if (saved.country && MATCH_FIELDS.some(field => field in patch)) await this.supplierHotels.autoLink({ country: saved.country })
    if (saved.status === 'published') void this.directory.refresh()

    return this.detail(id)
  }

  async publish(id: string, userId: string) {
    const hotel = await this.find(id)
    const problems = publishProblems(hotel)

    if (problems.length) {
      throw new UnprocessableEntityException({ statusCode: 422, code: 'not_ready', problems, message: 'The hotel card is not ready to publish' })
    }

    if (hotel.status === 'published') return this.detail(id)

    await this.hotels.update({ id }, { status: 'published', publishedAt: hotel.publishedAt ?? new Date(), updatedBy: userId, updatedAt: new Date() })
    await this.history.log(id, 'published', userId)
    await this.directory.refresh()

    return this.detail(id)
  }

  async unpublish(id: string, userId: string) {
    const hotel = await this.find(id)

    if (hotel.status !== 'published') return this.detail(id)

    await this.hotels.update({ id }, { status: 'draft', updatedBy: userId, updatedAt: new Date() })
    await this.history.log(id, 'unpublished', userId)
    await this.directory.refresh()

    return this.detail(id)
  }

  async archive(id: string, userId: string) {
    const hotel = await this.find(id)

    if (hotel.archivedAt) return this.detail(id)

    await this.hotels.update({ id }, { archivedAt: new Date(), updatedBy: userId, updatedAt: new Date() })
    await this.history.log(id, 'archived', userId)
    await this.directory.refresh()

    return this.detail(id)
  }

  async restore(id: string, userId: string) {
    const hotel = await this.find(id)

    if (!hotel.archivedAt) return this.detail(id)

    await this.hotels.update({ id }, { archivedAt: null, updatedBy: userId, updatedAt: new Date() })
    await this.history.log(id, 'restored', userId)
    await this.directory.refresh()

    return this.detail(id)
  }

  async remove(id: string): Promise<void> {
    const hotel = await this.find(id)

    assertArchived(hotel.archivedAt)

    await this.dataSource.transaction(async (manager) => {
      await manager.query(`
        update supplier_hotels
        set hotel_id = null, state = 'pending', score = null, matched_by = null, matched_at = null
        where hotel_id = $1
      `, [id])
      await manager.query(`update supplier_hotels set rejected_hotel_ids = array_remove(rejected_hotel_ids, $1::uuid) where $1::uuid = any(rejected_hotel_ids)`, [id])
      await manager.query(`delete from hotel_events where hotel_id = $1`, [id])
      await manager.query(`delete from hotels where id = $1`, [id])
    })

    await this.directory.refresh()
  }

  events(id: string) {
    return this.history.list(id)
  }

  async upload(id: string, file: IUploadedFile | undefined): Promise<{ url: string, path: string }> {
    if (!file) throw new BadRequestException('No file')

    const hotel = await this.find(id)
    const stored = await this.storage.upload(file, 'hotels', { maxBytes: MAX_IMAGE_BYTES })

    const root = await this.media.createFolder('Отели', null)
    const country = await this.media.createFolder(hotel.countryLabel || countryLabelOf(hotel.country) || 'Без страны', root.id)
    const own = await this.media.createFolder(hotel.name || 'Без названия', country.id)

    await this.media.describe(stored.url, { title: hotel.name, folder: own.id })

    return stored
  }

  async unlink(id: string, supplierHotelId: string, userId: string) {
    const row = await this.rows.findOne({ where: { id: supplierHotelId, hotelId: id } })

    if (!row) throw new NotFoundException('Link not found')

    await this.rows.update({ id: row.id }, {
      hotelId: null,
      state: 'pending',
      score: null,
      matchedBy: userId,
      matchedAt: new Date(),
      rejectedHotelIds: [...new Set([...row.rejectedHotelIds, id])],
    })
    await this.history.log(id, 'unlinked', userId, { supplier: supplierOf(row) })
    await this.directory.refresh()

    return this.detail(id)
  }

  brief(hotel: HotelEntity) {
    return briefOf(hotel)
  }
}
