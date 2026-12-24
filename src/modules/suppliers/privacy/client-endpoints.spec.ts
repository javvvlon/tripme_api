import 'reflect-metadata'
import { firstValueFrom, lastValueFrom, of, toArray } from 'rxjs'
import { filter } from 'rxjs/operators'
import { beforeAll, describe, expect, it } from 'vitest'
import { GUARDS_METADATA } from '@nestjs/common/constants'
import { Offer } from '~/modules/search/models/Offer'
import { Availability } from '~/modules/search/contracts/search'
import type { SupplierStatus } from '~/modules/search/contracts/search'
import { judgeOffer, parseOfferId } from '~/modules/search/offer-check'
import { SearchController } from '~/modules/search/search.controller'
import { ClientMessagesController } from '~/modules/messages/messages.controller'
import { MessagesStreamController } from '~/modules/messages/messages-stream.controller'
import { AccessHub } from '~/modules/auth/services/access.hub'
import { MessagesHub } from '~/modules/messages/messages.hub'
import { MarketingController } from '~/modules/marketing/marketing.controller'
import { PostsController } from '~/modules/posts/posts.controller'
import { ContentController } from '~/modules/content/content.controller'
import { AccountController } from '~/modules/account/account.controller'
import { ReferencesController } from '~/modules/references/references.controller'
import { AuthGuard } from '~/modules/auth/guards/auth.guard'
import { RolesGuard } from '~/modules/auth/guards/roles.guard'
import { ACCESS_KEY } from '~/modules/auth/decorators'
import { can } from '~/modules/auth/rules/access.rules'
import type { Access } from '~/modules/auth/rules/access.rules'
import { UserRole } from '~/modules/auth/contracts/auth'
import { SupplierPrivacyService } from './supplier-privacy.service'
import { registeredSuppliers } from './registry.fixture'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
process.env.SUPPLIER_ALIAS_KEY = 'client-endpoints-spec'

const suppliers = registeredSuppliers()
const OPERATOR_ROWS = [
  { slug: 'kompastour', name: 'Kompas Tour', tin: '305123456', siteUrl: 'https://www.kompastour.uz', apiBaseUrl: 'https://online.uz.kompastour.com' },
  { slug: 'pegas', name: 'Pegas Touristik', tin: '301234567', siteUrl: 'https://pegast.uz', apiBaseUrl: '' },
]

const offerOf = (supplierIndex: number, hotelName: string, programme: string): Offer => {
  const supplier = suppliers[supplierIndex]!
  const id = `${supplier.ref.id}:2093:20261224:7:4:1683:1177`

  return new Offer({
    id,
    supplier: supplier.ref,
    hotelName,
    hotelStars: 4,
    hotelSupplierCode: '2093',
    hotelSlug: null,
    hotelUrl: `${(supplier as unknown as { baseUrl: string }).baseUrl}?HOTEL=2093`,
    bookingUrl: `${(supplier as unknown as { baseUrl: string }).baseUrl}?HOTELS=2093&CHECKIN_BEG=24.12.2026`,
    district: 'Шарджа',
    checkIn: '2026-12-24',
    nights: 7,
    mealCode: '4',
    mealName: 'BB',
    roomName: 'Standard / 2Adl',
    adults: 2,
    children: 0,
    price: { source: { amount: 1005.06, currency: 'USD' } },
    availability: Availability.OnRequest,
    availabilityNote: 'по запросу',
    flightNote: 'есть места',
    refundable: true,
    programme,
    fare: 'bt_4584_dxb/1603570',
    supplierKey: { claim: '1' } as never,
  })
}

const OFFERS = suppliers.map((supplier, index) =>
  offerOf(index, index % 2 ? 'Prestige Suites' : 'Citymax Sharjah 3*', `Отдых в ОАЭ (${supplier.ref.name}) Promo, ${OPERATOR_ROWS[0]!.tin}`))

const STATUSES: SupplierStatus[] = suppliers.map(supplier => ({
  supplier: supplier.ref,
  state: 'done',
  offers: 1,
  tookMs: 120,
  checkedAt: '2026-12-17T06:35:48.198Z',
  reason: `${supplier.ref.name} answered slowly`,
} as SupplierStatus))

const tripOf = (index: number) => {
  const supplier = suppliers[index]!

  return {
    offer_id: OFFERS[index]!.get('id'),
    supplier_id: supplier.ref.id,
    supplier_name: supplier.ref.name,
    booking_url: OFFERS[index]!.get('bookingUrl'),
    hotel_url: OFFERS[index]!.get('hotelUrl'),
    hotel_code: '2093',
    hotel_name: 'Prestige Suites',
    check_in: '2026-12-24',
    nights: 7,
    price_amount: 1005,
  }
}

const QUERY = { from: 'tashkent', to: 'uae', date: '2026-12-24', nights: '7', adults: '2' }

const STAFF = { sub: 'staff-1', email: 'agent@example.com', role: UserRole.Agent }
const CLIENT = { sub: 'client-1', email: 'client@example.com', role: UserRole.Client }

let privacy: SupplierPrivacyService
let aliasOf: (id: string) => string

const expectClean = (payload: unknown) => {
  expect(privacy.privacy().leaksIn(payload)).toEqual([])
}

const expectRaw = (payload: unknown) => {
  expect(privacy.privacy().leaksIn(payload).length).toBeGreaterThan(0)
}

beforeAll(async () => {
  privacy = new SupplierPrivacyService(suppliers, { find: async () => OPERATOR_ROWS } as never)
  await privacy.onModuleInit()
  aliasOf = id => privacy.privacy().publicId(id)
})

describe('the fixtures', () => {
  it('cover every connected operator and carry their names, links and ids', () => {
    expect(suppliers.length).toBeGreaterThanOrEqual(11)
    expectRaw(OFFERS.map(offer => offer.toObject()))

    for (const offer of OFFERS) expectRaw(offer.toObject())
  })
})

describe('search endpoints', () => {
  const asked: Array<Record<string, unknown>> = []

  const controller = () => {
    asked.length = 0

    const search = {
      fetchPage: async (criteria: Record<string, unknown>) => {
        asked.push(criteria)

        return { page: 1, hasMore: false, appliedLocally: false, statuses: STATUSES, offers: OFFERS }
      },
      stream: (criteria: Record<string, unknown>) => {
        asked.push(criteria)

        return of(
          { type: 'start', statuses: STATUSES },
          { type: 'offers', statuses: STATUSES, items: OFFERS.map(offer => offer.toObject()), facets: { suppliers: STATUSES.map(s => ({ value: s.supplier.id, label: s.supplier.name, count: 1 })) } },
          { type: 'done', statuses: STATUSES, hasMore: false, appliedLocally: false, total: OFFERS.length },
        )
      },
      offer: async (query: Record<string, unknown>) => {
        asked.push(query)
        const ref = parseOfferId(query.id)!

        return judgeOffer(ref, OFFERS.map(offer => offer.payload()), STATUSES.find(s => s.supplier.id === ref.supplier), null, null)
      },
      offerDetails: async (query: Record<string, unknown>) => {
        asked.push(query)

        return { included: ['Перелёт', `Трансфер ${suppliers[0]!.ref.name}`], extras: [], flights: [{ carrier: 'Fly Dubai', note: `по данным ${suppliers[1]!.ref.name}` }] }
      },
      hotels: async () => [{ key: 'prestigesuites', name: 'Prestige Suites', stars: 4, suppliers: 3 }],
    }

    const soonestCache = { through: async (_criteria: unknown, run: () => Promise<unknown>) => run() }
    Object.assign(search, { soonest: async () => ({ date: '2026-12-24', offer: OFFERS[0]!.toObject(), statuses: STATUSES }) })

    const showcase = {
      routeList: async () => ({ items: [{ from: 'tashkent', to: 'uae', offer: OFFERS[2]!.toObject() }] }),
      routePage: async () => ({ route: { from: 'tashkent', to: 'uae' }, offers: OFFERS.map(offer => offer.toObject()), statuses: STATUSES }),
      stream: () => of({ type: 'card', card: { country: { slug: 'uae', label: 'ОАЭ' }, offer: OFFERS[3]!.toObject(), offers: 4 } }),
    }

    const tokens = { verifyStreamTicket: async (ticket: string) => (ticket === 'staff' ? STAFF : ticket === 'client' ? CLIENT : ticket === 'former' ? STAFF : null) }
    const users = { standing: async (id: string) => (id === STAFF.sub ? { role: UserRole.Agent } : { role: UserRole.Client }) }

    return new SearchController(search as never, soonestCache as never, showcase as never, privacy, tokens as never, users as never)
  }

  const visitor = { user: undefined } as never
  const agent = { user: STAFF } as never
  const client = { user: CLIENT } as never

  it('GET search/offers hides operators from visitors and clients', async () => {
    for (const viewer of [visitor, client]) {
      const page = await controller().offers({ ...QUERY } as never, viewer) as { items: unknown[], facets: { suppliers: unknown[] } }

      expectClean(page)
      expect(page.items).toHaveLength(OFFERS.length)
      expect(page.facets.suppliers).toEqual([])
    }
  })

  it('GET search/offers keeps everything for staff', async () => {
    const page = await controller().offers({ ...QUERY } as never, agent) as { items: Array<{ bookingUrl: string, supplier: { name: string } }> }

    expect(page.items[0]!.bookingUrl).toContain('HOTELS=2093')
    expect(page.items[0]!.supplier.name).toBe(suppliers[0]!.ref.name)
  })

  it('ignores a supplier filter from visitors and reads codes from staff', async () => {
    const search = controller()

    await search.offers({ ...QUERY, suppliers: 'kompastour' } as never, visitor)
    expect((asked[0]!.filters as { suppliers: string[] }).suppliers).toEqual([])

    await search.offers({ ...QUERY, suppliers: `${aliasOf('kompastour')},prestige` } as never, agent)
    expect((asked[1]!.filters as { suppliers: string[] }).suppliers).toEqual(['kompastour', 'prestige'])
  })

  it('SSE search/offers/stream hides operators unless the ticket belongs to current staff', async () => {
    for (const ticket of [undefined, 'client', 'forged']) {
      const events = await lastValueFrom((await controller().stream({ ...QUERY } as never, ticket)).pipe(toArray()))

      expect(events).toHaveLength(3)
      expectClean(events)
    }

    const staff = await lastValueFrom((await controller().stream({ ...QUERY } as never, 'staff')).pipe(toArray()))

    expectRaw(staff)
  })

  it('SSE stream treats a staff ticket of someone no longer staff as a visitor', async () => {
    const users = { standing: async () => ({ role: UserRole.Client }) }
    const base = controller() as unknown as { users: unknown }

    base.users = users
    const events = await lastValueFrom((await (base as unknown as SearchController).stream({ ...QUERY } as never, 'former')).pipe(toArray()))

    expectClean(events)
  })

  it('GET search/offer opens tour links by code and by the old operator id', async () => {
    const real = OFFERS[1]!.get('id')
    const coded = privacy.privacy().publicOfferId(real)

    for (const id of [coded, real]) {
      const search = controller()
      const check = await search.offer({ id } as never, visitor) as { offer: { id: string } | null }

      expect(asked[0]!.id).toBe(real)
      expect(check.offer?.id).toBe(coded)
      expectClean(check)
    }

    expectRaw(await controller().offer({ id: real } as never, agent))
  })

  it('GET search/offer/details cleans operator names out of the package text', async () => {
    const details = await controller().offerDetails({ id: privacy.privacy().publicOfferId(OFFERS[0]!.get('id')) } as never, visitor)

    expect(asked).toHaveLength(1)
    expectClean(details)
  })

  it('GET search/soonest, routes, routes/:from/:to and the showcase stream are clean', async () => {
    const search = controller()

    expectClean(await search.soonest({ ...QUERY } as never, visitor))
    expectClean(await search.routes())
    expectClean(await search.route('tashkent', 'uae'))
    expectClean(await lastValueFrom(search.showcaseStream({} as never).pipe(toArray())))
  })

  it('GET search/hotels returns hotel names as they are', async () => {
    expect(await controller().hotels('tashkent', 'uae', 'prest')).toEqual([{ key: 'prestigesuites', name: 'Prestige Suites', stars: 4, suppliers: 3 }])
  })
})

describe('client chat', () => {
  const quote = () => ({
    id: 'm1',
    author: 'staff',
    author_name: 'Дилноза',
    body: 'Подобрала два варианта',
    kind: 'quote',
    order_id: null,
    quote: {
      lead_id: 'l1',
      lead_ref: 'TM-1001',
      locale: 'ru',
      variants: [0, 1].map(index => ({ n: index + 1, title: `Вариант ${index + 1}`, summary: `Отель от ${suppliers[index]!.ref.name}`, trip: tripOf(index) })),
    },
    created_at: '2026-12-17T07:00:00.000Z',
  })

  const messages = {
    clientThread: async () => ({ client: { id: CLIENT.sub, name: 'Азиз', email: '', phone: '' }, messages: [quote()], unread: 0 }),
    answerQuote: async () => quote(),
  }

  it('GET account/messages and the variant answer carry no operator data', async () => {
    const controller = new ClientMessagesController(messages as never, privacy)

    expectRaw(await messages.clientThread())
    expectClean(await controller.thread(CLIENT))
    expectClean(await controller.answer(CLIENT, 'm1', 1, { decision: 'accepted' } as never))
  })

  it('the live chat stream cleans quotes for clients and keeps them for staff', async () => {
    const hub = new MessagesHub()
    const tokens = { verifyStreamTicket: async (ticket: string) => (ticket === 'client' ? CLIENT : STAFF) }
    const service = { canStaffSee: async () => true }
    const users = { standing: async (id: string) => ({ role: id === CLIENT.sub ? CLIENT.role : STAFF.role }) }
    const controller = new MessagesStreamController(tokens as never, hub, service as never, privacy, users as never, new AccessHub())

    const listen = async (ticket: string) => firstValueFrom((await controller.stream(ticket)).pipe(
      filter(event => (event.data as { type: string }).type === 'message'),
    ))

    const forClient = listen('client')
    const forStaff = listen('staff')

    await new Promise(resolve => setTimeout(resolve, 0))
    hub.emit({ type: 'message', clientId: CLIENT.sub, message: quote() } as never)

    expectClean((await forClient).data)
    expectRaw((await forStaff).data)
  })
})

describe('public pages', () => {
  it('GET marketing/p/:code shows the tours without operators', async () => {
    const marketing = { publicView: async () => ({ code: 'abc123', title: 'ОАЭ на Новый год', tours: [tripOf(0), tripOf(1)], copy: 'Горящие туры', background_url: null, checked_at: null }) }
    const view = await new MarketingController(marketing as never, privacy).selection('abc123') as { tours: Array<Record<string, unknown>> }

    expectClean(view)
    expect(view.tours[0]!.hotel_name).toBe('Prestige Suites')
  })

  it('GET posts and posts/:slug clean the attached tour', async () => {
    const post = { uuid: 'p1', slug: 'dubai', tour: tripOf(2), translations: [{ locale: 'ru', title: 'Дубай зимой', body: 'Текст' }] }
    const controller = new PostsController({ published: async () => [post], bySlug: async () => post } as never, privacy)

    expectClean(await controller.list())
    expectClean(await controller.one('dubai'))
  })

  it('GET cms/home/sections and cms/pages/:page clean pinned post tours', async () => {
    const page = { banner: null, posts: [{ uuid: 'p1', tour: tripOf(3) }], sections: [], layouts: [], lists: [] }
    const controller = new ContentController({ forPage: async () => page } as never, privacy)

    expectClean(await controller.home())
    expectClean(await controller.page('blog'))
  })

  it('GET references/suppliers is for staff only', () => {
    const handler = ReferencesController.prototype.suppliers_
    const guards = Reflect.getMetadata(GUARDS_METADATA, handler) as unknown[]
    const access = Reflect.getMetadata(ACCESS_KEY, handler) as Access

    expect(guards).toEqual([AuthGuard, RolesGuard])
    expect(can({ role: UserRole.Client }, access)).toBe(false)
    expect(can({ role: UserRole.Agent }, access)).toBe(true)
  })
})

describe('client account', () => {
  it('GET account/orders/:id cleans service lines and document names', async () => {
    const order = {
      uuid: 'o1',
      hotel_name: 'Prestige Suites',
      supplier_name: '',
      services: [{ title: `Тур от ${suppliers[4]!.ref.name}`, amount_uzs: 12324000 }],
      documents: [{ uuid: 'd1', name: `Ваучер ${suppliers[5]!.ref.name}.pdf` }],
    }
    const controller = new AccountController({ one: async () => order } as never, privacy)

    expectRaw(order)
    expectClean(await controller.order(CLIENT, 'o1'))
  })
})
