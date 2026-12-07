import { randomUUID } from 'node:crypto'
import { BadRequestException, GoneException, Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { hotelKey } from '~/modules/search/hotel-key'
import { HotelEntity } from './hotel.entities'
import { HotelDirectoryService } from './hotel-directory.service'
import { HotelHistoryService } from './hotel-history.service'
import { SupplierHotelsService } from './supplier-hotels.service'
import { countryLabelOf } from './hotels.service'
import { diffOf } from './hotel.rules'
import { MAX_IMPORT_ROWS, applicable, bestMatch, entryConflicts, importItemsOf, patchOf, planImport } from './hotel-import'
import type { IImportEntry, IImportPlan } from './hotel-import'

const PREVIEW_TTL_MS = 30 * 60 * 1000

const MAX_PREVIEWS = 50

interface IStoredPreview {
  userId: string
  expiresAt: number
  plans: Array<IImportPlan<HotelEntity>>
}

export interface IImportPick {
  index?: unknown
  as?: unknown
}

export interface IImportCommitBody {
  token?: unknown
  rows?: unknown
  overwrite?: unknown
}

type ResultStatus = 'created' | 'updated' | 'unchanged' | 'failed'

export interface IImportResult {
  index: number
  status: ResultStatus
  hotel_id: string | null
  name: string
  code?: string
  fields?: string[]
}

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Injectable()
export class HotelImportService {
  private readonly previews = new Map<string, IStoredPreview>()

  constructor(
    @InjectRepository(HotelEntity) private readonly hotels: Repository<HotelEntity>,
    private readonly directory: HotelDirectoryService,
    private readonly history: HotelHistoryService,
    private readonly supplierHotels: SupplierHotelsService,
  ) {}

  private prune(): void {
    const now = Date.now()

    for (const [token, preview] of this.previews) {
      if (preview.expiresAt < now) this.previews.delete(token)
    }

    while (this.previews.size >= MAX_PREVIEWS) {
      const oldest = this.previews.keys().next().value

      if (!oldest) break

      this.previews.delete(oldest)
    }
  }

  private summary(hotel: HotelEntity) {
    return {
      id: hotel.id,
      name: hotel.name,
      stars: hotel.stars,
      resort: hotel.resort,
      country_label: hotel.countryLabel || countryLabelOf(hotel.country),
      status: hotel.status,
      archived: Boolean(hotel.archivedAt),
    }
  }

  private changes(entries: IImportEntry[]) {
    return entries.map(entry => ({ field: entry.field, from: entry.from, to: entry.to, overwrite: entry.overwrite }))
  }

  async preview(buffer: Buffer | undefined, userId: string) {
    if (!buffer?.length) throw new BadRequestException({ statusCode: 400, code: 'no_file', message: 'No file' })

    let items: unknown[]

    try {
      items = importItemsOf(buffer.toString('utf8'))
    }
    catch {
      throw new BadRequestException({ statusCode: 400, code: 'bad_json', message: 'The file is not valid hotel JSON' })
    }

    if (!items.length) throw new BadRequestException({ statusCode: 400, code: 'empty', message: 'No hotels in the file' })

    if (items.length > MAX_IMPORT_ROWS) {
      throw new BadRequestException({ statusCode: 400, code: 'too_many', max: MAX_IMPORT_ROWS, message: `At most ${MAX_IMPORT_ROWS} hotels per import` })
    }

    const plans = planImport(items, await this.hotels.find())

    this.prune()

    const token = randomUUID()
    const expiresAt = Date.now() + PREVIEW_TTL_MS

    this.previews.set(token, { userId, expiresAt, plans })

    return {
      token,
      expires_at: new Date(expiresAt).toISOString(),
      rows: plans.map(plan => ({
        index: plan.index,
        name: plan.patch.name ?? plan.target?.name ?? '',
        stars: plan.patch.stars ?? plan.target?.stars ?? null,
        kind: plan.patch.kind ?? plan.target?.kind ?? null,
        resort: plan.patch.resort ?? plan.target?.resort ?? '',
        country: plan.patch.country ?? plan.target?.country ?? '',
        country_label: countryLabelOf(plan.patch.country ?? plan.target?.country ?? ''),
        action: plan.action,
        target: plan.target ? this.summary(plan.target) : null,
        similar: plan.similar ? { ...this.summary(plan.similar.hotel), score: plan.similar.score, changes: this.changes(plan.similar.entries) } : null,
        changes: this.changes(plan.entries),
        locales: Object.keys(plan.patch.texts ?? {}),
        warnings: plan.warnings,
        errors: plan.errors,
      })),
    }
  }

  async commit(body: IImportCommitBody, userId: string) {
    const token = typeof body.token === 'string' ? body.token : ''
    const stored = this.previews.get(token)

    if (!stored || stored.userId !== userId || stored.expiresAt < Date.now()) {
      throw new GoneException({ statusCode: 410, code: 'expired', message: 'The preview expired, upload the file again' })
    }

    const overwrite = body.overwrite === true
    const picks = (Array.isArray(body.rows) ? body.rows : []) as IImportPick[]
    const seen = new Set<number>()
    const results: IImportResult[] = []
    const countries = new Set<string>()

    let refresh = false

    for (const pick of picks) {
      const index = Number(pick?.index)
      const plan = Number.isInteger(index) ? stored.plans[index] : undefined

      if (!plan || seen.has(index)) continue

      seen.add(index)

      const name = plan.patch.name ?? plan.target?.name ?? ''

      try {
        if (plan.action === 'invalid') {
          results.push({ index, status: 'failed', hotel_id: null, name, code: 'invalid' })
          continue
        }

        const similar = pick.as === 'similar' && plan.similar ? plan.similar : null

        if (plan.action === 'create' && !similar) {
          const result = await this.create(plan, userId)

          results.push({ ...result, index, name })
          if (result.status === 'created') countries.add(plan.patch.country!)
          continue
        }

        const targetId = similar ? similar.hotel.id : plan.target!.id
        const entries = similar ? similar.entries : plan.entries
        const result = await this.update(targetId, applicable(entries, overwrite), userId)

        results.push({ ...result, index, name })

        if (result.status === 'updated') {
          countries.add(result.country)
          if (result.published) refresh = true
        }
      }
      catch {
        results.push({ index, status: 'failed', hotel_id: null, name, code: 'error' })
      }
    }

    this.previews.delete(token)

    for (const country of countries) await this.supplierHotels.autoLink({ country })

    if (refresh) await this.directory.refresh()

    const count = (status: ResultStatus) => results.filter(result => result.status === status).length

    return {
      results,
      created: count('created'),
      updated: count('updated'),
      unchanged: count('unchanged'),
      failed: count('failed'),
    }
  }

  private async create(plan: IImportPlan<HotelEntity>, userId: string): Promise<Omit<IImportResult, 'index' | 'name'>> {
    const country = plan.patch.country!
    const current = await this.hotels.find({ where: { country } })
    const key = hotelKey(plan.patch.name)
    const twin = current.find(hotel => [hotel.name, ...hotel.altNames].some(name => hotelKey(name) === key)) ?? bestMatch(plan.patch, current).exact

    if (twin) return { status: 'failed', hotel_id: twin.id, code: 'exists' }

    const patch = patchOf(null, plan.entries)
    const hotel = await this.hotels.save(this.hotels.create({
      ...patch,
      countryLabel: countryLabelOf(country),
      createdBy: userId,
      updatedBy: userId,
    }))

    await this.history.log(hotel.id, 'created', userId, { changes: diffOf({}, patch) })

    return { status: 'created', hotel_id: hotel.id }
  }

  private async update(id: string, entries: IImportEntry[], userId: string): Promise<Omit<IImportResult, 'index' | 'name'> & { country: string, published: boolean }> {
    const hotel = await this.hotels.findOne({ where: { id } })

    if (!hotel) return { status: 'failed', hotel_id: id, code: 'gone', country: '', published: false }

    const base = { hotel_id: id, country: hotel.country, published: hotel.status === 'published' }

    if (!entries.length) return { ...base, status: 'unchanged' }

    const conflicts = entryConflicts(hotel, entries)

    if (conflicts.length) return { ...base, status: 'failed', code: 'conflict', fields: conflicts }

    const patch = patchOf(hotel, entries)
    const changes = diffOf(hotel, patch)

    if (!Object.keys(changes).length) return { ...base, status: 'unchanged' }

    Object.assign(hotel, patch, { updatedBy: userId, updatedAt: new Date() })

    await this.hotels.save(hotel)
    await this.history.log(id, 'updated', userId, { changes })

    return { ...base, status: 'updated' }
  }
}
