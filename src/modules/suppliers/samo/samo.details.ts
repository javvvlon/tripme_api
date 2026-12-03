import { unescapeJs } from './samo.parser'
import type { IExtraService, IFlightSegment, IIncludedLine, IncludedKind, SeatState } from '~/modules/search/contracts/details'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const ENTITIES: Record<string, string> = { '&nbsp;': ' ', '&amp;': '&', '&quot;': '"', '&#39;': '\'', '&lt;': '<', '&gt;': '>' }

const text = (html: string): string =>
  html.replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&amp;|&quot;|&#39;|&lt;|&gt;/g, entity => ENTITIES[entity] ?? ' ').replace(/\s+/g, ' ').trim()

const KINDS: Record<string, IncludedKind> = { freight: 'flight', hotel: 'hotel', insure: 'insurance' }

const DATE = /(\d{2})\.(\d{2})\.(\d{4})/

const isoDate = (value: string): string | null => {
  const match = DATE.exec(value)

  return match ? `${match[3]}-${match[2]}-${match[1]}` : null
}

const decoded = (payload: string): string => (payload.includes('\\"') || payload.includes('\\u') ? unescapeJs(payload) : payload)

function serviceKind(line: string): IncludedKind {
  return /^трансфер|transfer/i.test(line) ? 'transfer' : 'service'
}

export function parseIncluded(payload: string): IIncludedLine[] {
  const html = decoded(payload)
  const start = html.indexOf('resultset')

  if (start === -1) return []

  const end = html.indexOf('</fieldset>', start)
  const block = html.slice(start, end === -1 ? undefined : end)
  const lines: IIncludedLine[] = []

  for (const match of block.matchAll(/<tr[^>]*class="[^"]*\b(freight|hotel|insure|service)_\d+[^"]*"[^>]*>([\s\S]*?)<\/tr>/g)) {
    const cells = [...match[2]!.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(cell => cell[1]!)
    const dates = text(cells[0] ?? '')
    const line = text(cells[1] ?? '')

    if (!line) continue

    const [from, to] = dates.split(/\s+-\s+/)
    const kind = KINDS[match[1]!] ?? serviceKind(line)

    lines.push({ kind, text: line, from: isoDate(from ?? ''), to: isoDate(to ?? from ?? '') })
  }

  return lines
}

export function parseExtras(payload: string): IExtraService[] {
  const html = decoded(payload)
  const start = html.indexOf('id="ADDITIONAL_SERVICES"')

  if (start === -1) return []

  const end = html.indexOf('</fieldset>', start)
  const block = html.slice(start, end === -1 ? undefined : end)
  const extras: IExtraService[] = []
  let group = ''

  for (const match of block.matchAll(/<th[^>]*>([\s\S]*?)<\/th>|<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
    if (match[1] !== undefined) {
      group = text(match[1])
      continue
    }

    const row = match[2]!
    const price = /<td[^>]*class="[^"]*\bprice\b[^"]*"[^>]*>([\s\S]*?)<\/td>/.exec(row)

    if (!price) continue

    const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(cell => text(cell[1]!))
    const amount = /([\d\s.,]+)\s*([A-ZА-Я$€]{1,4})/u.exec(text(price[1]!))
    const title = cells[1] ?? ''

    if (!amount || !title) continue

    const value = Number(amount[1]!.replace(/\s/g, '').replace(',', '.'))

    if (!Number.isFinite(value) || value <= 0) continue

    extras.push({ group, title, date: isoDate(cells[0] ?? ''), amount: value, currency: amount[2]!.toUpperCase() })
  }

  return extras
}

const SEATS: Record<string, SeatState> = { yesplace: 'yes', yesnoplace: 'few', noplace: 'no', requestplace: 'request' }

const kilograms = (label: RegExp, source: string): number | null => {
  const match = label.exec(source)

  return match ? Number(match[1]) : null
}

function flightOf(chunk: string, date: string | null, route: string): IFlightSegment | null {
  const airlineCell = /^[^>]*>([\s\S]*?)<\/td>/.exec(chunk)
  const titled = airlineCell ? /title="([^"]+)"/.exec(airlineCell[1]!) : null
  const airline = titled ? titled[1]!.trim() : text(airlineCell?.[1] ?? '')
  const numberCell = /class="[^"]*width100p[^"]*"[^>]*>([\s\S]*?)<\/td>/.exec(chunk)
  const numberText = text(numberCell?.[1] ?? '')
  const number = /^([A-Z0-9]{2}[\s-]?\d{1,5}[A-Z]?)\s*(?:\(([^)]*)\))?/i.exec(numberText)

  if (!number) return null

  const gap = '(?:\\s|&nbsp;)*'
  const times = new RegExp(`<b>${gap}(\\d{1,2}:\\d{2})${gap}<\\/b>${gap}([A-Z]{3})?${gap}-${gap}<b>${gap}(\\d{1,2}:\\d{2})${gap}(\\+${gap}1)?${gap}<\\/b>${gap}([A-Z]{3})?([^<]{0,12})`).exec(chunk)
  const seat = /class="name (\w+)"\s+title="([^"]*)"/.exec(chunk)
  const luggage = /class="icon-replace"\s+title="([^"]*)"/.exec(chunk)?.[1] ?? ''
  const aircraft = (number[2] ?? '').trim()

  return {
    date,
    route,
    airline,
    number: number[1]!.replace(/\s+/g, ' ').trim(),
    aircraft: aircraft && !/^самол[её]т$/i.test(aircraft) ? aircraft : null,
    departTime: times?.[1] ?? null,
    departAirport: times?.[2] ?? null,
    arriveTime: times?.[3] ?? null,
    arriveAirport: times?.[5] ?? null,
    nextDay: Boolean(times?.[4]) || /\+\s*1/.test(times?.[6] ?? ''),
    seats: seat ? SEATS[seat[1]!] ?? null : null,
    cabin: seat ? seat[2]!.split(':')[0]!.trim() || null : null,
    baggageKg: kilograms(/Багаж[^:\n]*:\s*(\d+)\s*кг/i, luggage),
    handLuggageKg: kilograms(/(?:Ручная кладь|HAND_LUGGAGE)[^:\n]*:\s*(\d+)\s*кг/i, luggage),
  }
}

export function parseFlights(payload: string): IFlightSegment[] {
  const html = decoded(payload)
  const start = html.indexOf('id="freights"')

  if (start === -1) return []

  const end = html.indexOf('</table>', start)
  const block = html.slice(start, end === -1 ? undefined : end)
  const flights: IFlightSegment[] = []

  for (const section of block.split('<thead>').slice(1)) {
    const heading = /data-date="(\d{2}\.\d{2}\.\d{4})"[^>]*>[^<]*<\/span>\s*([^<]+)/.exec(section)
    const date = heading ? isoDate(heading[1]!) : null
    const route = heading ? text(heading[2]!).replace(/\s*->\s*/g, ' → ') : ''

    for (const chunk of section.split('transportCompanyLogo').slice(1)) {
      const flight = flightOf(chunk, date, route)

      if (flight) flights.push(flight)
    }
  }

  return flights
}
