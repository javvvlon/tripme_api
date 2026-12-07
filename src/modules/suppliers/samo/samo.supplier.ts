import { createHash } from 'node:crypto'
import { Inject, Optional } from '@nestjs/common'
import { BaseSupplier } from '~/modules/suppliers/base/supplier'
import { CacheService } from '~/shared/cache/cache.service'
import { RoutesService } from '~/modules/suppliers/dictionary/routes.service'
import { Unsupported, isUnsupported } from '~/modules/suppliers/base/contracts'
import { SamoSearchIntention } from './samo.intention'
import { asksForCaptcha, parseSamoRows } from './samo.parser'
import { mapSamoRow } from './samo.map'
import { catalogHotelCodes, parseHotelCatalog, parseTowns } from './samo.catalog'
import type { ISamoHotelPlace, ISamoTown } from './samo.catalog'
import { CURRENCY_CODES } from '~/modules/suppliers/dictionary/dictionary.seed'
import { SupplierDictionary } from '~/modules/suppliers/dictionary/supplier-dictionary'
import type { ISupplierTransport, SupplierCapabilities } from '~/modules/suppliers/base/contracts'
import { isProductMode } from '~/modules/search/contracts/search'
import type { ProductMode, SearchCriteria } from '~/modules/search/contracts/search'
import { isLandOnly, isModulePage, isTransferOnly, moduleUrl, parseModuleForm, pickCurrency, pickDeparture } from './samo.modules'
import type { ISamoModuleForm } from './samo.modules'
import type { ReferenceItem } from '~/modules/suppliers/dictionary/dictionary.contracts'
import { Offer } from '~/modules/search/models/Offer'
import type { SamoQuery, SamoRow } from './samo.contracts'
import { uzsByOperator } from '~/modules/search/uzs'
import type { ISupplierHotel, ISupplierTown } from '~/modules/suppliers/base/contracts'
import { townsIn } from '~/modules/search/areas'
import { parseExtras, parseFlights, parseIncluded } from './samo.details'
import type { IOffer } from '~/modules/search/models/Offer'
import type { ISupplierOfferDetails } from '~/modules/search/contracts/details'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const SAMO_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 '
  + '(KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'

const CATALOG_TTL_MS = 12 * 60 * 60 * 1000
const CATALOG_RETRY_MS = 10 * 60 * 1000
const DETAILS_TIMEOUT_MS = 20_000

const DETAILS_TTL_MS = 30 * 60 * 1000

const DETAIL_MARKERS: Record<string, RegExp> = { CONTENT: /resultset|ADDITIONAL_SERVICES/, STATS: /search_stat|freights|chart-info/ }

const FORM_PAGE_TTL_MS = 60 * 60 * 1000

const looksLikeForm = (html: string): boolean => html.includes('TOWNFROMINC')
const looksLikeCatalog = (html: string): boolean => html.includes('samo.hotelDynamic')

interface ISamoCatalog {
  hotels: Map<string, ISamoHotelPlace>
  towns: Map<string, ISamoTown>
}

const emptyCatalog = (): ISamoCatalog => ({ hotels: new Map(), towns: new Map() })

const isLandOnlyDeparture = (departures: ReferenceItem[], code: string): boolean =>
  isLandOnly(departures.find(item => item.code === code)?.label ?? '')

export const SAMO_CAPABILITIES: SupplierCapabilities = {
    nativeFilters: ['hotels', 'areas', 'priceMin', 'priceMax'],
    pageSize: 100,
    maxPages: 20,
    priceCursor: false,
    maxAdults: 4,
    maxChildren: 3,
  currencies: ['USD', 'EUR', 'UZS'],
}

export abstract class SamoSupplier extends BaseSupplier<SamoQuery, SamoRow> {
  protected abstract readonly baseUrl: string
  protected readonly linkUrl?: string
  protected abstract readonly constants: Record<string, string>

  readonly capabilities: SupplierCapabilities = SAMO_CAPABILITIES

  private cachedDictionary: SupplierDictionary | null = null

  private readonly catalogs = new Map<string, { at: number, ttl: number, catalog: Promise<ISamoCatalog> }>()

  private readonly modules = new Map<ProductMode, { at: number, ttl: number, form: Promise<ISamoModuleForm | null> }>()

  @Optional() @Inject(CacheService) protected readonly cache?: CacheService

  private async page(url: string, ttlMs: number, valid: (html: string) => boolean): Promise<string> {
    const key = `samo:page:v1:${url}`
    const stored = await this.cache?.getText(key)

    if (stored) return stored

    const html = await this.transport.fetch(url, { headers: this.pageHeaders })

    if (valid(html)) void this.cache?.setText(key, html, ttlMs)

    return html
  }

  protected get dictionary(): SupplierDictionary {
    return (this.cachedDictionary ??= new SupplierDictionary(
      this.ref.id,
      () => this.page(this.baseUrl, FORM_PAGE_TTL_MS, looksLikeForm),
      this.seedPath,
    ))
  }

  constructor(
    transport: ISupplierTransport,
    protected readonly routes: RoutesService,
    private readonly seedPath?: string,
  ) {
    super(transport)
  }

  uzsRates(): Promise<Record<string, number>> {
    return this.dictionary.uzsRates(CURRENCY_CODES)
  }

  async departures() {
    return this.dictionary.departures()
  }

  routeConstraints() {
    return this.dictionary.routeConstraints()
  }

  async destinationsFrom(departureSlug: string) {
    const departureCode = await this.dictionary.departureCode(departureSlug)

    if (!departureCode) return []

    const items = await this.routes.forDeparture(
      this.ref.id,
      departureCode,
      this.baseUrl,
      (url: string) => this.page(url, FORM_PAGE_TTL_MS, looksLikeForm),
    )

    this.dictionary.rememberCountries(items)

    return items
  }

  private moduleForm(mode: ProductMode): Promise<ISamoModuleForm | null> {
    const cached = this.modules.get(mode)

    if (cached && Date.now() - cached.at < cached.ttl) return cached.form

    const entry = { at: Date.now(), ttl: FORM_PAGE_TTL_MS, form: Promise.resolve<ISamoModuleForm | null>(null) }

    entry.form = this.page(moduleUrl(this.baseUrl, mode), FORM_PAGE_TTL_MS, html => isModulePage(html, mode))
      .then(html => (isModulePage(html, mode) ? parseModuleForm(html) : null))
      .catch((error: unknown) => {
        this.logger.warn(`${mode} form unavailable: ${String(error)}`)

        return null
      })
      .then((form) => {
        if (!form?.countries.length) entry.ttl = CATALOG_RETRY_MS

        return form
      })

    this.modules.set(mode, entry)

    return entry.form
  }

  async productCountries(mode: ProductMode): Promise<ReferenceItem[]> {
    return (await this.moduleForm(mode))?.countries ?? []
  }

  private partyProblem(criteria: SearchCriteria): Unsupported | null {
    const limits = this.dictionary.routeConstraints()
    const maxAdults = limits.maxAdults > 1 ? limits.maxAdults : this.capabilities.maxAdults
    const maxChildren = limits.maxChildren > 0 ? limits.maxChildren : this.capabilities.maxChildren

    if (criteria.adults > maxAdults) return new Unsupported(`at most ${maxAdults} adults`)
    if (criteria.childrenAges.length > maxChildren) return new Unsupported(`at most ${maxChildren} children`)

    return null
  }

  private async withCatalogFilters(
    criteria: SearchCriteria,
    catalog: () => Promise<ISamoCatalog>,
  ): Promise<SearchCriteria | Unsupported> {
    const known = criteria.filters.hotelCodes ?? []

    if (known.length || criteria.filters.hotels.length) {
      const codes = known.length ? [...known] : catalogHotelCodes(criteria.filters.hotels, (await catalog()).hotels)

      if (!codes.length) return new Unsupported('does not sell the chosen hotels')

      criteria = { ...criteria, filters: { ...criteria.filters, hotels: codes } }
    }

    if (criteria.filters.areas?.length) {
      const { towns } = await catalog()
      const codes = townsIn([...towns].map(([code, town]) => ({ ...town, code })), criteria.filters.areas).map(town => town.code)

      if (!codes.length) return new Unsupported('does not sell the chosen resort')

      criteria = { ...criteria, filters: { ...criteria.filters, areas: codes } }
    }

    return criteria
  }

  private async buildProductQuery(mode: ProductMode, asked: SearchCriteria, page: number): Promise<SamoQuery | Unsupported> {
    const form = await this.moduleForm(mode)
    if (!form) return new Unsupported(`does not sell ${mode}`)

    const party = this.partyProblem(asked)
    if (party) return party

    const state = form.countries.find(item => item.slug === asked.to)?.code
    if (!state) return new Unsupported(`does not sell ${mode} in "${asked.to}"`)

    const departure = mode === 'excursions' ? pickDeparture(form.departures, asked.from) : null
    if (mode === 'excursions' && !departure) return new Unsupported('has no excursion departures')

    const townFrom = departure?.code ?? ''
    const base = moduleUrl(this.baseUrl, mode)
    const criteria = await this.withCatalogFilters(asked, () => this.catalogOf(townFrom, state, '', base))

    if (isUnsupported(criteria)) return criteria

    const currency = pickCurrency(form.currencies, this.constants.CURRENCY ?? CURRENCY_CODES[criteria.currency])
    const constants: Record<string, string> = currency ? { CURRENCY: currency } : {}
    const rate = await this.priceRate(criteria, currency ?? CURRENCY_CODES[criteria.currency])
    const params = new SamoSearchIntention({ townFrom, state }, page, constants, rate).toRequest(criteria)

    if (isUnsupported(params)) return params

    if (mode === 'hotels') {
      delete params.TOWNFROMINC
      delete params.STATEFROM
    }

    return { params, baseUrl: base }
  }

  private async priceRate(criteria: SearchCriteria, code: string | undefined): Promise<number | null> {
    const { priceMin, priceMax } = criteria.filters

    if ((priceMin === undefined && priceMax === undefined) || !code) return null

    await this.dictionary.hydrate()

    return this.dictionary.uzsRateOf(code)
  }

  protected async buildQuery(criteria: SearchCriteria, page: number): Promise<SamoQuery | Unsupported> {
    if (isProductMode(criteria.mode)) return this.buildProductQuery(criteria.mode, criteria, page)

    const townFrom = await this.dictionary.departureCode(criteria.from)
    if (!townFrom) return new Unsupported(`does not fly from "${criteria.from}"`)

    const party = this.partyProblem(criteria)
    if (party) return party

    await this.destinationsFrom(criteria.from)

    const state = await this.dictionary.countryCode(criteria.to)
    if (!state) return new Unsupported(`does not sell "${criteria.to}" from "${criteria.from}"`)

    const filtered = await this.withCatalogFilters(criteria, () => this.catalogOf(townFrom, state, this.constants.STATEFROM ?? ''))

    if (isUnsupported(filtered)) return filtered

    const rate = await this.priceRate(filtered, this.constants.CURRENCY ?? CURRENCY_CODES[filtered.currency])
    const params = new SamoSearchIntention({ townFrom, state }, page, this.constants, rate).toRequest(filtered)

    if (isUnsupported(params)) return params

    return { params, baseUrl: this.baseUrl }
  }

  protected override get requestHeaders(): Record<string, string> {
    return {
      'User-Agent': SAMO_USER_AGENT,
      'Accept': '*/*',
      'Accept-Language': 'ru-RU,ru;q=0.9',
      'X-Requested-With': 'XMLHttpRequest',
      'Referer': this.baseUrl,
    }
  }

  async hotels(departureSlug: string, countrySlug: string): Promise<ISupplierHotel[]> {
    const townFrom = await this.dictionary.departureCode(departureSlug)
    if (!townFrom) return []

    await this.destinationsFrom(departureSlug)

    const state = await this.dictionary.countryCode(countrySlug)
    if (!state) return []

    const { hotels, towns } = await this.catalogOf(townFrom, state, this.constants.STATEFROM ?? '')

    return [...hotels].filter(([, hotel]) => hotel.name).map(([code, hotel]) => ({
      code,
      name: hotel.name,
      stars: hotel.starCount,
      kind: hotel.kind ?? null,
      town: towns.get(hotel.town)?.name ?? '',
    }))
  }

  async offerDetails(offer: IOffer): Promise<ISupplierOfferDetails | null> {
    const key = offer.supplierKey

    if (!key?.claim || offer.product === 'excursion') return null

    const base = offer.product === 'hotel' ? moduleUrl(this.baseUrl, 'hotels') : this.baseUrl
    const ask = async (action: string): Promise<string> => {
      const cacheKey = `samo-detail:v1:${this.ref.id}:${action}:${createHash('sha1').update(key.claim).digest('hex')}`
      const stored = await this.cache?.getText(cacheKey)

      if (stored) return stored

      const params = new URLSearchParams({
        samo_action: action,
        TOWNFROMINC: key.townFrom,
        STATEINC: key.state,
        STATEFROM: key.stateFrom,
        CATCLAIM: key.claim,
        CURRENCY: key.currency,
      })

      try {
        const html = await this.transport.fetch(`${base}?${params.toString()}`, { headers: this.requestHeaders, signal: AbortSignal.timeout(DETAILS_TIMEOUT_MS) })

        if (DETAIL_MARKERS[action]!.test(html)) void this.cache?.setText(cacheKey, html, DETAILS_TTL_MS)

        return html
      }
      catch {
        return ''
      }
    }

    const [content, stats] = await Promise.all([ask('CONTENT'), offer.product ? Promise.resolve('') : ask('STATS')])

    if (!content && !stats) return null

    return { included: parseIncluded(content), extras: parseExtras(content), flights: parseFlights(stats) }
  }

  async towns(departureSlug: string, countrySlug: string): Promise<ISupplierTown[]> {
    const townFrom = await this.dictionary.departureCode(departureSlug)
    if (!townFrom) return []

    await this.destinationsFrom(departureSlug)

    const state = await this.dictionary.countryCode(countrySlug)
    if (!state) return []

    const { towns } = await this.catalogOf(townFrom, state, this.constants.STATEFROM ?? '')

    return [...towns.values()]
  }

  async routeFacts(departureSlug: string, countrySlug: string) {
    const departureCode = await this.dictionary.departureCode(departureSlug)
    if (!departureCode) return null

    await this.destinationsFrom(departureSlug)

    const countryCode = await this.dictionary.countryCode(countrySlug)
    if (!countryCode) return null

    return this.routes.calendarFor(
      this.ref.id,
      departureCode,
      countryCode,
      this.baseUrl,
      (url: string) => this.page(url, FORM_PAGE_TTL_MS, looksLikeForm),
    )
  }

  protected get pageHeaders(): Record<string, string> {
    return {
      'User-Agent': SAMO_USER_AGENT,
      'Accept': 'text/html,application/xhtml+xml',
      'Accept-Language': 'ru-RU,ru;q=0.9',
    }
  }

  protected override async prepare(rows: SamoRow[], criteria: SearchCriteria): Promise<void> {
    const first = rows[0]
    if (!first?.state) return

    const mode = isProductMode(criteria.mode) ? criteria.mode : null

    if (!mode && !first.townfrom) return

    const townFrom = mode === 'hotels' ? '' : first.townfrom
    const base = mode ? moduleUrl(this.baseUrl, mode) : this.baseUrl
    const { hotels } = await this.catalogOf(townFrom, first.state, mode ? '' : first.statefrom, base)
    const departures = mode === 'excursions' ? (await this.moduleForm(mode))?.departures ?? [] : []

    for (const row of rows) {
      const place = hotels.get(row.hotel)

      row.townKey = place?.town ?? ''
      row.starKey = place?.stars ?? ''
      row.catalogStars = place?.starCount ?? null
      row.hotelKind = place?.kind ?? null

      if (mode) row.landOnly = mode === 'hotels' || isLandOnlyDeparture(departures, row.townfrom)
    }
  }

  private catalogOf(townFrom: string, state: string, stateFrom: string, base = this.baseUrl): Promise<ISamoCatalog> {
    const key = `${base}:${townFrom}:${state}:${stateFrom}`
    const cached = this.catalogs.get(key)

    if (cached && Date.now() - cached.at < cached.ttl) return cached.catalog

    const params = new URLSearchParams(townFrom ? { TOWNFROMINC: townFrom, STATEINC: state } : { STATEINC: state })
    if (stateFrom) params.set('STATEFROM', stateFrom)

    const entry = { at: Date.now(), ttl: CATALOG_TTL_MS, catalog: Promise.resolve(emptyCatalog()) }

    entry.catalog = this.page(`${base}?${params.toString()}`, CATALOG_TTL_MS, looksLikeCatalog)
      .then(html => ({ hotels: parseHotelCatalog(html), towns: parseTowns(html) }))
      .then((catalog) => {
        if (!catalog.hotels.size) entry.ttl = CATALOG_RETRY_MS

        return catalog
      })
      .catch((error: unknown) => {
        this.logger.warn(`hotel catalog for ${key} unavailable: ${String(error)}`)
        entry.ttl = CATALOG_RETRY_MS

        return emptyCatalog()
      })

    this.catalogs.set(key, entry)

    return entry.catalog
  }

  protected buildUrl(query: SamoQuery): string {
    const qs = new URLSearchParams(query.params).toString()
    return `${query.baseUrl}?${qs}`
  }

  protected parse(payload: string): SamoRow[] {
    if (asksForCaptcha(payload)) throw new Error('supplier asked for a captcha')

    return parseSamoRows(payload)
  }

  protected map(row: SamoRow, criteria: SearchCriteria): Offer | null {
    if (criteria.mode === 'hotels' && isTransferOnly(row.hotelName)) return null

    const link = this.linkUrl ?? this.baseUrl
    const base = isProductMode(criteria.mode) ? moduleUrl(link, criteria.mode) : link
    const offer = mapSamoRow(row, criteria, this.ref, base)

    return offer ? this.withUzs(this.withConvertedPrice(offer, criteria)) : null
  }

  private withUzs(offer: Offer): Offer {
    const price = offer.get('price')
    const currency = price.source.currency
    const uzs = uzsByOperator(price.source.amount, this.dictionary.uzsRate(currency, CURRENCY_CODES[currency]))

    return uzs ? new Offer({ ...offer.payload(), price: { ...price, uzs } }) : offer
  }

  private withConvertedPrice(offer: Offer, criteria: SearchCriteria): Offer {
    const price = offer.get('price')
    const target = criteria.currency

    if (price.source.currency === target) return offer

    const from = CURRENCY_CODES[price.source.currency]
    const to = CURRENCY_CODES[target]
    const rate = from && to ? this.dictionary.rate(from, to) : null

    if (!rate) return offer

    return new Offer({
      ...offer.toObject(),
      price: {
        ...price,
        converted: {
          amount: Math.round(price.source.amount * rate * 100) / 100,
          currency: target,
        },
      },
    })
  }
}
