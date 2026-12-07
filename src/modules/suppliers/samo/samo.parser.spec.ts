import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { asksForCaptcha, parseSamoRows, unescapeJs } from './samo.parser'

const FIXTURES = join(__dirname, '../fixtures')
const payload = readFileSync(join(FIXTURES, 'kompastour-tashkent-turkey-p1.txt'), 'utf8')
const golden = JSON.parse(
  readFileSync(join(FIXTURES, 'kompastour-tashkent-turkey-p1.expected.json'), 'utf8'),
) as Array<Record<string, string>>

describe('unescapeJs', () => {
  it('decodes \\uXXXX in one pass', () => {
    expect(unescapeJs('\\u041e\\u0441\\u0442')).toBe('Ост')
  })

  it('does not let \\\\ fake an escape', () => {
    expect(unescapeJs('a\\\\u0041b')).toBe('a\\u0041b')
  })
})

describe('parseSamoRows', () => {
  const rows = parseSamoRows(payload)

  it('finds every row on the page', () => {
    expect(rows).toHaveLength(100)
    expect(rows).toHaveLength(golden.length)
  })

  it('reads the structured data-* payload', () => {
    expect(rows[0]).toMatchObject({
      townfrom: '26',
      state: '17',
      checkin: '20260822',
      nights: '7',
      hotel: '20086',
      statefrom: '14',
    })
  })

  it('separates the operator price from SAMO’s own conversion', () => {
    expect(rows[0]).toMatchObject({
      priceSource: '1340.13',
      currencySource: '3',
      priceShown: '1568',
      currencyShown: 'USD',
    })
  })

  it('recognises a stop-sale', () => {
    expect(rows[0].flags).toContain('red_row')
    expect(rows[0].saleState).toBe('stop')
    expect(rows[0].stopReason).toMatch(/^Остановка продаж/)
  })

  it('decodes Cyrillic everywhere, not only in the reason', () => {
    expect(rows[0].district).toBe('Султанахмет')
    expect(rows[0].availabilityText).toBe('нет')
    expect(rows[0].tourName).toMatch(/Стамбул/)
  })

  it('keeps hotel identity: code, name, stars, slug', () => {
    expect(rows[0]).toMatchObject({
      hotelName: 'SANTA SOPHIA HOTEL 3*',
      stars: '3',
      hotelSlug: '/turkey/istanbul/santa_sophia_hotel/',
    })
  })

  it('agrees with the golden file on every row’s identity and price', () => {
    rows.forEach((row, i) => {
      expect(row.hotel, `row ${i} hotel`).toBe(golden[i].hotel)
      expect(row.priceSource, `row ${i} price`).toBe(golden[i].price_src)
      expect(row.checkin, `row ${i} checkin`).toBe(golden[i].checkin)
      expect(row.nights, `row ${i} nights`).toBe(golden[i].nights)
    })
  })

  it('returns nothing for an empty payload rather than throwing', () => {
    expect(parseSamoRows('')).toEqual([])
    expect(parseSamoRows('not a samo response')).toEqual([])
  })

  it('keeps the programme and fare as plain text when the operator sends markup in them', () => {
    const row = '<tr class="price_info" data-checkin="20261101" data-nights="7" data-hotel="1">'
      + '<td class="tour">Отдых в Стамбуле из Ташкента(GDS) &lt;p&gt;&lt;span class="prgt pt prt_20"&gt;&lt;img src="/data/search_tour/prt_20.jpg" alt=""&gt; &lt;/span&gt; Promo&lt;/p&gt;</td>'
      + '<td class="type_price">BASE_635_promo+ &lt;b&gt;GDS&lt;/b&gt;</td>'
      + '<td class="td_price"><span data-cat-price="900" data-cat-currency="2" class="price"></span></td></tr>'
    const [parsed] = parseSamoRows(`samo.jQuery(x).ehtml("${row.replace(/"/g, '\\"')}")`)

    expect(parsed).toMatchObject({ tourName: 'Отдых в Стамбуле из Ташкента(GDS) Promo', fare: 'BASE_635_promo+ GDS' })
  })

  it('reads instant confirmation, the best-price mark and an old price', () => {
    const row = '<tr class="price_info green_row" data-checkin="20261101" data-nights="7" data-hotel="1"><td class="attributes"><span class="icon best_price_img"></span></td>'
      + '<td class="td_price"><span data-cat-price="900" data-cat-price_old="1000" data-cat-currency="2" class="price bron"></span></td></tr>'
    const [parsed] = parseSamoRows(`samo.jQuery(x).ehtml("${row.replace(/"/g, '\\"')}")`)

    expect(parsed).toMatchObject({ instantConfirm: true, bestPrice: true, priceOld: '1000', priceSource: '900' })
    expect(rows[0]).toMatchObject({ instantConfirm: false, bestPrice: false, priceOld: '' })
  })
})


describe('asksForCaptcha', () => {
  it('spots the captcha dialog SAMO sends in place of results', () => {
    const captcha = 'samo.jQuery.modal("<div id=\\"basicModalContent\\" class=\\"samo_container\\"><form method=\\"post\\" id=\\"captchaForm\\" class=\\"captcha-form gregwar\\">")'

    expect(asksForCaptcha(captcha)).toBe(true)
    expect(parseSamoRows(captcha)).toEqual([])
  })

  it('leaves a real result page alone', () => {
    expect(asksForCaptcha(payload)).toBe(false)
  })
})
