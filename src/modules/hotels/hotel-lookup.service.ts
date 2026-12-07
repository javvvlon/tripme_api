import { Inject, Injectable, Logger } from '@nestjs/common'
import { OperatorsService } from '~/modules/operators/operators.service'
import { SUPPLIERS } from '~/modules/suppliers/base/tokens'
import type { ISupplier, ISupplierHotel } from '~/modules/suppliers/base/contracts'
import { SupplierHotelsService } from './supplier-hotels.service'
import { LOOKUP_MAX_ROWS, directoryHits } from './hotel-lookup'
import type { IHotelLookup } from './hotel-lookup'

const LOOKUP_DEPARTURE = 'tashkent'

const LOOKUP_TIMEOUT_MS = 6_000

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T | null> {
  let timer: NodeJS.Timeout | undefined

  return Promise.race([
    work,
    new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), ms)
    }),
  ]).finally(() => clearTimeout(timer))
}

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Injectable()
export class HotelLookupService {
  private readonly logger = new Logger(HotelLookupService.name)

  constructor(
    @Inject(SUPPLIERS) private readonly suppliers: ISupplier[],
    private readonly operators: OperatorsService,
    private readonly supplierHotels: SupplierHotelsService,
  ) {}

  async run(country: string, query: string): Promise<IHotelLookup> {
    const enabled = new Set(await this.operators.enabledSlugs())
    const able = this.suppliers.filter(supplier => supplier.hotels && enabled.has(supplier.ref.id))

    const lists = await Promise.all(able.map(async (supplier) => {
      try {
        const hotels: ISupplierHotel[] | null = await withTimeout(supplier.hotels!(LOOKUP_DEPARTURE, country), LOOKUP_TIMEOUT_MS)

        return hotels ? directoryHits(supplier.ref.id, country, hotels, query) : null
      }
      catch (error) {
        this.logger.warn(`hotel lookup in ${supplier.ref.id} for ${country} failed: ${String(error)}`)

        return null
      }
    }))

    const answered = lists.filter(list => list !== null)
    const hits = answered.flat().slice(0, LOOKUP_MAX_ROWS)
    const added = hits.length ? await this.supplierHotels.discover(hits) : 0

    return { operators: able.length, answered: answered.length, found: hits.length, added }
  }
}
