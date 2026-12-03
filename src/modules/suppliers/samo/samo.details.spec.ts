import { describe, expect, it } from 'vitest'
import { parseExtras, parseFlights, parseIncluded } from './samo.details'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const CONTENT = `samo.jQuery.modal("<div id=\\"basicModalContent\\"><fieldset class=\\"panel resultset\\"><table class=\\"std panel\\"><tbody>
<tr class=\\"even freight_6782\\"><td class=\\"caption\\">10.12.2026 - 10.12.2026</td><td><img src=\\"/freight.gif\\" alt=\\"\\">&nbsp;Ташкент -> Дубай, ECONOM</td></tr>
<tr class=\\"odd hotel_75344\\"><td class=\\"caption\\">10.12.2026 - 16.12.2026</td><td>&nbsp;<a href=\\"https://op/hotel/75344\\">Citymax Hotel Sharjah 3*, Standard/2adult, Breakfast</a></td></tr>
<tr class=\\"even insure_1043\\"><td class=\\"caption\\">10.12.2026 - 16.12.2026</td><td>&nbsp;ОАЭ, NEO Insurance - UAE</td></tr>
<tr class=\\"odd service_1041814\\"><td class=\\"caption\\">10.12.2026 - 16.12.2026</td><td>&nbsp;Трансфер: (Grp) Dubai arpt. (Airport - Hotel - Airport), Special Price.</td></tr>
<tr class=\\"odd service_27878\\"><td class=\\"caption\\">10.12.2026 - 16.12.2026</td><td>&nbsp;Экскурсия: Discount voucher 5% (summer promo 5)</td></tr>
</tbody></table></fieldset>
<fieldset class=\\"panel\\"><div id=\\"ADDITIONAL_SERVICES\\"><table class=\\"res\\">
<thead><tr><th colspan=\\"3\\">Доплата</th></tr></thead><tbody>
<tr class=\\"odd \\"><td class=\\"caption\\"> 13.12.2026 </td><td>&nbsp;Fast Track по прилёте</td><td class=\\"price\\"> 110&nbsp;USD </td></tr>
<tr class=\\"eraser\\"><td colspan=\\"3\\">&nbsp;</td></tr></tbody>
<thead><tr><th colspan=\\"3\\">eSIM</th></tr></thead><tbody>
<tr class=\\"odd \\"><td class=\\"caption\\"> 13.12.2026 - 20.12.2026 </td><td>&nbsp;AIRALO eSIM 3GB</td><td class=\\"price\\"> 1 250,50&nbsp;USD </td></tr>
</tbody></table></div></fieldset></div>")`

const STATS = `<div id="freights"><table class="res">
<thead><tr><th colspan="3"><div><span class="samo_format_date" data-date="10.12.2026" data-lang="ru">10.12.2026</span> Ташкент -> Дубай<div></th></tr></thead>
<tbody><tr><td rowspan="2" class="c transportCompanyLogo">
  Flydubai  </td><td class="width100p"><span class="icon transp_icon_1"> </span>
  FZ 1942(BOEING 737-800)  </td><td rowspan="2" class="nw transport"><div class="transport">
<span class="name yesnoplace" title="Эконом: мало мест">Эконом</span><span class="icon-replace" title="Багаж: 20кг
Ручная кладь: 7кг
">&nbsp;</span></div></td></tr>
<tr><td> <b>04:05</b> TAS - <b>06:50</b> DXB </td></tr><tbody>
<thead><tr><th colspan="3"><div><span class="samo_format_date" data-date="16.12.2026" data-lang="ru">16.12.2026</span> Дубай -> Ташкент<div></th></tr></thead>
<tbody><tr><td rowspan="2" class="c transportCompanyLogo"><img src="/logo.png" title="FlyKhiva Airways"><br/></td>
<td class="width100p">2U-5502(Boeing 757)  &nbsp;</td><td rowspan="2" class="nw transport"><div class="transport">
<span class="name yesplace" title="Эконом: есть места">Эконом</span><span class="icon-replace" title="Багаж: 23кг
FREIGHT_MONITOR_HAND_LUGGAGE: 8кг
">&nbsp;</span></div></td></tr>
<tr><td> <b>21:20</b> DXB - <b>02:45+1</b> TAS </td></tr>
<tr><td rowspan="2" class="c transportCompanyLogo">Malaysia Airlines</td><td class="width100p">MH-8461(Самолет)</td>
<td><div class="transport"><span class="name requestplace" title="Эконом: по запросу">Эконом</span></div></td></tr>
<tr><td> <b>16:00</b>&nbsp;LGK - <b>20:10</b>&nbsp;TAS </td></tr>
</table></div>`

describe('package contents', () => {
  it('reads every included line with its dates and kind', () => {
    expect(parseIncluded(CONTENT)).toEqual([
      { kind: 'flight', text: 'Ташкент -> Дубай, ECONOM', from: '2026-12-10', to: '2026-12-10' },
      { kind: 'hotel', text: 'Citymax Hotel Sharjah 3*, Standard/2adult, Breakfast', from: '2026-12-10', to: '2026-12-16' },
      { kind: 'insurance', text: 'ОАЭ, NEO Insurance - UAE', from: '2026-12-10', to: '2026-12-16' },
      { kind: 'transfer', text: 'Трансфер: (Grp) Dubai arpt. (Airport - Hotel - Airport), Special Price.', from: '2026-12-10', to: '2026-12-16' },
      { kind: 'service', text: 'Экскурсия: Discount voucher 5% (summer promo 5)', from: '2026-12-10', to: '2026-12-16' },
    ])
  })

  it('reads paid extras with their group, date and price', () => {
    expect(parseExtras(CONTENT)).toEqual([
      { group: 'Доплата', title: 'Fast Track по прилёте', date: '2026-12-13', amount: 110, currency: 'USD' },
      { group: 'eSIM', title: 'AIRALO eSIM 3GB', date: '2026-12-13', amount: 1250.5, currency: 'USD' },
    ])
  })

  it('returns nothing for a response without the blocks', () => {
    expect(parseIncluded('samo.jQuery.modal("<div>Нет данных</div>")')).toEqual([])
    expect(parseExtras('')).toEqual([])
    expect(parseFlights('')).toEqual([])
  })
})

describe('flights', () => {
  it('reads airline, flight number, aircraft, times, seats and baggage for each leg', () => {
    const [there, back, other] = parseFlights(STATS)

    expect(there).toEqual({
      date: '2026-12-10', route: 'Ташкент → Дубай', airline: 'Flydubai', number: 'FZ 1942', aircraft: 'BOEING 737-800',
      departTime: '04:05', departAirport: 'TAS', arriveTime: '06:50', arriveAirport: 'DXB', nextDay: false,
      seats: 'few', cabin: 'Эконом', baggageKg: 20, handLuggageKg: 7,
    })
    expect(back).toMatchObject({ date: '2026-12-16', airline: 'FlyKhiva Airways', number: '2U-5502', departTime: '21:20', arriveTime: '02:45', arriveAirport: 'TAS', nextDay: true, seats: 'yes', baggageKg: 23, handLuggageKg: 8 })
    expect(other).toMatchObject({ number: 'MH-8461', aircraft: null, departAirport: 'LGK', arriveAirport: 'TAS', nextDay: false, seats: 'request', baggageKg: null, handLuggageKg: null })
  })
})
