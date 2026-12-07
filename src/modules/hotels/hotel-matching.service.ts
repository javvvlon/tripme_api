import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { In, IsNull, Repository } from 'typeorm'
import { hotelKey, matchesHotel } from '~/modules/search/hotel-key'
import { COUNTRY_LABELS } from '~/modules/suppliers/dictionary/dictionary.seed'
import { MATCH_STATES } from './hotel.contracts'
import type { MatchState } from './hotel.contracts'
import { HotelEntity, SupplierHotelEntity } from './hotel.entities'
import { HotelDirectoryService } from './hotel-directory.service'
import { rankCandidates, scoreMatch } from './hotel-match'
import type { IMatchCandidate } from './hotel-match'
import { DEMAND_DAYS, daysAgo, demandOf, suggestedName } from './hotel-seen'
import { HotelsService, countryLabelOf } from './hotels.service'
import { SupplierHotelsService } from './supplier-hotels.service'
import { HotelHistoryService, supplierOf } from './hotel-history.service'
import { diffOf } from './hotel.rules'
import { HotelLookupService } from './hotel-lookup.service'
import { canLookUp } from './hotel-lookup'
import type { IHotelLookup } from './hotel-lookup'
import type { HotelChanges } from './hotel.contracts'

export interface IMatchingQuery {
  state?: string
  q?: string
  country?: string
  page?: string
  per_page?: string
}

const PAGE_SIZE = 30

const SKIP_MS = 24 * 60 * 60 * 1000

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Injectable()
export class HotelMatchingService {
  constructor(
    @InjectRepository(HotelEntity) private readonly hotels: Repository<HotelEntity>,
    @InjectRepository(SupplierHotelEntity) private readonly rows: Repository<SupplierHotelEntity>,
    private readonly directory: HotelDirectoryService,
    private readonly hotelsService: HotelsService,
    private readonly supplierHotels: SupplierHotelsService,
    private readonly history: HotelHistoryService,
    private readonly lookup: HotelLookupService,
  ) {}

  private async candidatesIn(country: string): Promise<Array<IMatchCandidate & { hotel: HotelEntity }>> {
    const hotels = await this.hotels.find({ where: { country, archivedAt: IsNull() } })

    return hotels.map(hotel => ({
      id: hotel.id,
      name: hotel.name,
      altNames: hotel.altNames,
      stars: hotel.stars,
      resort: hotel.resort,
      lat: hotel.lat,
      lng: hotel.lng,
      hotel,
    }))
  }

  private row(row: SupplierHotelEntity, since: string) {
    return {
      id: row.id,
      operator: row.operator,
      code: row.code,
      name: row.name,
      suggested_name: suggestedName(row.name),
      stars: row.stars,
      kind: row.kind,
      country: row.country,
      country_label: countryLabelOf(row.country),
      resort: row.resort,
      lat: row.lat,
      lng: row.lng,
      sample: row.sample,
      catalog_only: Boolean(row.sample?.directory),
      state: row.state,
      score: row.score,
      hotel_id: row.hotelId,
      demand: demandOf(row.seenDays, since),
      first_seen_at: row.firstSeenAt,
      last_seen_at: row.lastSeenAt,
      skipped_until: row.skippedUntil,
    }
  }

  async queue(query: IMatchingQuery) {
    const state: MatchState = (MATCH_STATES as readonly string[]).includes(query.state ?? '') ? query.state as MatchState : 'pending'
    const page = Math.max(1, Number(query.page) || 1)
    const perPage = Math.min(100, Math.max(10, Number(query.per_page) || PAGE_SIZE))
    const needle = (query.q ?? '').trim().toLowerCase()
    const since = daysAgo(DEMAND_DAYS)
    const now = Date.now()
    const lookup: IHotelLookup | null = page === 1 && canLookUp(query.country, needle)
      ? await this.lookup.run(query.country!, needle).catch(() => null)
      : null

    const all = await this.rows.find({ where: { state } })

    const filtered = all.filter((row) => {
      if (state === 'pending' && row.skippedUntil && row.skippedUntil.getTime() > now) return false
      if (query.country && row.country !== query.country) return false
      if (needle && !row.name.toLowerCase().includes(needle) && !matchesHotel(row.name, needle) && row.code.toLowerCase() !== needle) return false

      return true
    })

    filtered.sort((a, b) => (state === 'auto' ? (a.score ?? 0) - (b.score ?? 0) : 0)
      || demandOf(b.seenDays, since) - demandOf(a.seenDays, since)
      || b.lastSeenAt.getTime() - a.lastSeenAt.getTime())

    const slice = filtered.slice((page - 1) * perPage, page * perPage)
    const countries = [...new Set(slice.map(row => row.country).filter(Boolean))]
    const pools = new Map(await Promise.all(countries.map(async country => [country, await this.candidatesIn(country)] as const)))
    const linkedIds = [...new Set(slice.map(row => row.hotelId).filter((id): id is string => Boolean(id)))]
    const linked = linkedIds.length ? await this.hotels.find({ where: { id: In(linkedIds) } }) : []

    const countryList = [...new Set([...Object.keys(COUNTRY_LABELS), ...all.map(row => row.country)].filter(Boolean))]
      .map(slug => ({ slug, label: countryLabelOf(slug) }))
      .sort((a, b) => a.label.localeCompare(b.label, 'ru'))

    return {
      items: slice.map((row) => {
        const pool = (pools.get(row.country) ?? []).filter(item => !row.rejectedHotelIds.includes(item.id))
        const best = row.hotelId ? null : rankCandidates(row, pool, 1)[0] ?? null
        const bestHotel = best ? pool.find(item => item.id === best.id)?.hotel : null
        const linkedHotel = row.hotelId ? linked.find(hotel => hotel.id === row.hotelId) : null

        return {
          ...this.row(row, since),
          best: best && bestHotel ? { ...this.hotelsService.brief(bestHotel), score: best.score, exact: best.exact } : null,
          hotel: linkedHotel ? this.hotelsService.brief(linkedHotel) : null,
        }
      }),
      total: filtered.length,
      page,
      per_page: perPage,
      pages: Math.max(1, Math.ceil(filtered.length / perPage)),
      countries: countryList,
      lookup,
    }
  }

  private async findRow(id: string): Promise<SupplierHotelEntity> {
    const row = await this.rows.findOne({ where: { id } })

    if (!row) throw new NotFoundException('Supplier hotel not found')

    return row
  }

  async detail(id: string) {
    const row = await this.findRow(id)
    const since = daysAgo(DEMAND_DAYS)
    const pool = (await this.candidatesIn(row.country)).filter(item => !row.rejectedHotelIds.includes(item.id))
    const ranked = rankCandidates(row, pool, 3)
    const linked = row.hotelId ? await this.hotels.findOne({ where: { id: row.hotelId } }) : null

    const key = hotelKey(row.name)
    const siblings = key
      ? (await this.rows.find({ where: { country: row.country } }))
          .filter(other => other.id !== row.id && hotelKey(other.name) === key)
          .map(other => ({ id: other.id, operator: other.operator, code: other.code, name: other.name, state: other.state, hotel_id: other.hotelId }))
      : []

    return {
      ...this.row(row, since),
      hotel: linked ? { ...this.hotelsService.brief(linked), lat: linked.lat, lng: linked.lng, ...scoreMatch(row, { ...linked, id: linked.id }) } : null,
      candidates: ranked.map((result) => {
        const hotel = pool.find(item => item.id === result.id)!.hotel

        return {
          ...this.hotelsService.brief(hotel),
          lat: hotel.lat,
          lng: hotel.lng,
          status: hotel.status,
          score: result.score,
          exact: result.exact,
          reasons: result.reasons,
        }
      }),
      siblings,
    }
  }

  private async learnName(hotel: HotelEntity, row: SupplierHotelEntity, userId: string): Promise<HotelChanges> {
    const label = suggestedName(row.name)
    const known = [hotel.name, ...hotel.altNames].map(name => hotelKey(name))
    const changes: Partial<HotelEntity> = {}

    if (label && hotelKey(label) && !known.includes(hotelKey(label))) changes.altNames = [...hotel.altNames, label].slice(0, 12)
    if (hotel.lat === null && hotel.lng === null && row.lat !== null && row.lng !== null) Object.assign(changes, { lat: row.lat, lng: row.lng })
    if (hotel.stars === null && row.stars !== null) changes.stars = row.stars
    if (!hotel.resort && row.resort) changes.resort = row.resort

    if (Object.keys(changes).length) await this.hotels.update({ id: hotel.id }, { ...changes, updatedBy: userId, updatedAt: new Date() })

    return diffOf(hotel, changes)
  }

  async link(id: string, hotelId: string | undefined, userId: string) {
    if (!hotelId) throw new BadRequestException('hotel_id is required')

    const row = await this.findRow(id)
    const hotel = await this.hotelsService.find(hotelId)

    if (hotel.archivedAt) throw new BadRequestException('The hotel is archived')

    await this.rows.update({ id }, {
      hotelId,
      state: 'confirmed',
      score: scoreMatch(row, { ...hotel, id: hotel.id }).score,
      matchedBy: userId,
      matchedAt: new Date(),
      skippedUntil: null,
      rejectedHotelIds: row.rejectedHotelIds.filter(rejected => rejected !== hotelId),
    })

    if (row.hotelId && row.hotelId !== hotelId) await this.history.log(row.hotelId, 'unlinked', userId, { supplier: supplierOf(row) })

    const learned = await this.learnName(hotel, row, userId)

    if (row.hotelId !== hotelId || row.state !== 'confirmed') await this.history.log(hotelId, 'linked', userId, { supplier: supplierOf(row), changes: learned })

    if (hotel.country) await this.supplierHotels.autoLink({ country: hotel.country })

    await this.directory.refresh()

    return this.detail(id)
  }

  async create(id: string, userId: string) {
    const row = await this.findRow(id)

    if (row.hotelId) throw new BadRequestException('Already linked')

    const hotel = await this.hotelsService.create({
      name: suggestedName(row.name),
      stars: row.stars,
      kind: row.kind ?? 'hotel',
      country: row.country,
      resort: row.resort,
      lat: row.lat,
      lng: row.lng,
    }, userId)

    await this.rows.update({ id }, {
      hotelId: hotel.id,
      state: 'confirmed',
      score: 1,
      matchedBy: userId,
      matchedAt: new Date(),
      skippedUntil: null,
    })
    await this.history.log(hotel.id, 'linked', userId, { supplier: supplierOf(row) })

    if (hotel.country) await this.supplierHotels.autoLink({ country: hotel.country })

    return { hotel_id: hotel.id }
  }

  async confirm(id: string, userId: string) {
    const row = await this.findRow(id)

    if (row.state !== 'auto' || !row.hotelId) throw new BadRequestException('Only an automatic match can be confirmed')

    await this.rows.update({ id }, { state: 'confirmed', matchedBy: userId, matchedAt: new Date() })
    await this.history.log(row.hotelId, 'confirmed', userId, { supplier: supplierOf(row) })

    return this.detail(id)
  }

  async reject(id: string, userId: string) {
    const row = await this.findRow(id)

    if (!row.hotelId) throw new BadRequestException('Not linked')

    await this.rows.update({ id }, {
      hotelId: null,
      state: 'pending',
      score: null,
      matchedBy: userId,
      matchedAt: new Date(),
      rejectedHotelIds: [...new Set([...row.rejectedHotelIds, row.hotelId])],
    })
    await this.history.log(row.hotelId, 'unlinked', userId, { supplier: supplierOf(row) })
    await this.directory.refresh()

    return this.detail(id)
  }

  async notHotel(id: string, userId: string) {
    const row = await this.findRow(id)

    await this.rows.update({ id }, { hotelId: null, state: 'not_hotel', score: null, matchedBy: userId, matchedAt: new Date() })

    if (row.hotelId) await this.history.log(row.hotelId, 'unlinked', userId, { supplier: supplierOf(row) })
    await this.directory.refresh()

    return this.detail(id)
  }

  async restore(id: string, userId: string) {
    const row = await this.findRow(id)

    if (row.state !== 'not_hotel') throw new BadRequestException('Only a row marked «not a hotel» can be restored')

    await this.rows.update({ id }, { state: 'pending', matchedBy: userId, matchedAt: new Date() })

    return this.detail(id)
  }

  async skip(id: string) {
    await this.findRow(id)
    await this.rows.update({ id }, { skippedUntil: new Date(Date.now() + SKIP_MS) })

    return { ok: true }
  }
}
