import { createHash, createHmac } from 'node:crypto'
import { supplierScrubber } from '~/shared/helpers/brand'
import type { ISupplierScrubber } from '~/shared/helpers/brand'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export const HIDDEN_KEYS: ReadonlySet<string> = new Set([
  'bookingUrl', 'hotelUrl', 'supplierKey', 'supplierName',
  'booking_url', 'hotel_url', 'supplier_key', 'supplier_name',
])

const OFFER_ID_KEYS = new Set(['id', 'offerId', 'offer_id'])
const OWN_TEXT_KEYS = new Set(['hotel', 'hotelName', 'hotel_name', 'hotelKey', 'hotelSlug', 'hotel_slug'])
const SUPPLIER_ID_KEYS = new Set(['supplierId', 'supplier_id'])
const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567'
const ALIAS_PREFIX = 'p'
const ALIAS_LENGTH = 7
const OFFER_TAIL = '(?=:[\\w.-]{0,40}:\\d{8}:\\d{1,2}:)'
const GENERIC_HOST_LABELS = new Set(['www', 'api', 'b2b', 'online', 'tours', 'tour', 'search', 'agent', 'agency', 'booking', 'com', 'net', 'org', 'travel', 'asia'])

export function aliasKey(env: NodeJS.ProcessEnv = process.env): Buffer {
  if (env.SUPPLIER_ALIAS_KEY) return createHash('sha256').update(env.SUPPLIER_ALIAS_KEY).digest()
  if (env.JWT_SECRET) return createHmac('sha256', env.JWT_SECRET).update('tripme-supplier-alias').digest()

  throw new Error('SUPPLIER_ALIAS_KEY is not set')
}

export function hostTerms(urls: Array<string | null | undefined>): string[] {
  return urls.flatMap((raw) => {
    try {
      const host = new URL(String(raw ?? '').trim()).hostname.toLowerCase()
      const labels = host.split('.').filter(label => label.length >= 4 && !GENERIC_HOST_LABELS.has(label))

      return [host, ...labels.slice(-1)]
    }
    catch {
      return []
    }
  })
}

function base32(bytes: Buffer, length: number): string {
  let out = ''
  let value = 0
  let bits = 0

  for (const byte of bytes) {
    value = ((value << 8) | byte) & 0xffff
    bits += 8

    while (bits >= 5 && out.length < length) {
      out += BASE32[(value >>> (bits - 5)) & 31]
      bits -= 5
    }

    if (out.length >= length) break
  }

  return out
}

const isPlain = (value: unknown): value is Record<string, unknown> =>
  Object.prototype.toString.call(value) === '[object Object]'

const escape = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export class SupplierPrivacy {
  private readonly toAlias = new Map<string, string>()
  private readonly toId = new Map<string, string>()
  private readonly offerPrefix: RegExp | null
  readonly scrubber: ISupplierScrubber

  constructor(ids: string[], terms: string[], key: Buffer) {
    for (const id of new Set(ids.filter(Boolean))) {
      const alias = ALIAS_PREFIX + base32(createHmac('sha256', key).update(`supplier:${id}`).digest(), ALIAS_LENGTH)

      this.toAlias.set(id, alias)
      this.toId.set(alias, id)
    }

    const known = [...this.toAlias.keys()].sort((a, b) => b.length - a.length).map(escape)

    this.offerPrefix = known.length ? new RegExp(`(^|[^a-z0-9_-])(${known.join('|')})${OFFER_TAIL}`, 'g') : null
    this.scrubber = supplierScrubber([...terms, ...this.toAlias.keys()])
  }

  publicId(id: string): string {
    return this.toAlias.get(id) ?? id
  }

  realId(code: string | null | undefined): string | null {
    if (!code) return null
    if (this.toAlias.has(code)) return code

    return this.toId.get(code) ?? null
  }

  publicOfferId(value: string): string {
    const cut = value.indexOf(':')

    if (cut < 0) return this.toAlias.get(value) ?? value

    const alias = this.toAlias.get(value.slice(0, cut))

    return alias ? alias + value.slice(cut) : value
  }

  realOfferId<T>(value: T): T {
    if (typeof value !== 'string') return value

    const cut = value.indexOf(':')
    const id = cut > 0 ? this.toId.get(value.slice(0, cut)) : undefined

    return (id ? id + value.slice(cut) : value) as T
  }

  realSupplierList(value: string | undefined): string | undefined {
    if (!value) return value

    return value.split(',').map(code => this.realId(code.trim())).filter(Boolean).join(',') || undefined
  }

  text(value: string): string {
    const aliased = this.offerPrefix
      ? value.replace(this.offerPrefix, (_whole, lead: string, id: string) => lead + this.publicId(id))
      : value

    return this.scrubber.strip(aliased)
  }

  scrub<T>(value: T): T {
    return this.any(value) as T
  }

  scrubField<T>(value: T, field: string): T {
    const walk = (node: unknown): unknown => {
      if (Array.isArray(node)) return node.map(walk)
      if (!isPlain(node)) return node

      return Object.fromEntries(Object.entries(node).map(([key, item]) => [key, key === field ? this.any(item) : walk(item)]))
    }

    return walk(value) as T
  }

  leaksIn(value: unknown): string[] {
    const found: string[] = []

    const walk = (node: unknown, path: string): void => {
      if (Array.isArray(node)) return node.forEach((item, index) => walk(item, `${path}[${index}]`))

      if (isPlain(node)) {
        for (const [key, item] of Object.entries(node)) {
          if (HIDDEN_KEYS.has(key) && item !== null && item !== undefined && item !== '') found.push(`${path}.${key}`)

          if (!OWN_TEXT_KEYS.has(key)) walk(item, `${path}.${key}`)
        }

        return
      }

      if (typeof node !== 'string') return

      const name = this.scrubber.find(node)

      if (name) found.push(`${path}: «${name}»`)
      else if (this.offerPrefix && new RegExp(this.offerPrefix.source).test(node)) found.push(`${path}: operator id in an offer id`)
    }

    walk(value, '$')

    return found
  }

  private any(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(item => this.any(item))
    if (isPlain(value)) return this.object(value)
    if (typeof value === 'string') return this.text(value)

    return value
  }

  private object(node: Record<string, unknown>): Record<string, unknown> {
    const status = 'supplier' in node && 'state' in node
    const out: Record<string, unknown> = {}

    for (const [key, value] of Object.entries(node)) {
      if (HIDDEN_KEYS.has(key)) continue
      if (status && key === 'reason') continue
      if (OWN_TEXT_KEYS.has(key)) {
        out[key] = value
        continue
      }

      if (key === 'supplier') out[key] = this.supplier(value)
      else if (SUPPLIER_ID_KEYS.has(key) && typeof value === 'string') out[key] = this.publicId(value)
      else if (OFFER_ID_KEYS.has(key) && typeof value === 'string') out[key] = this.text(this.publicOfferId(value))
      else if (key === 'suppliers' && Array.isArray(value)) out[key] = value.every(item => typeof item === 'string') ? value.map(item => this.publicId(item as string)) : []
      else out[key] = this.any(value)
    }

    return out
  }

  private supplier(value: unknown): unknown {
    if (typeof value === 'string') return this.publicId(value)
    if (isPlain(value) && typeof value.id === 'string') return { id: this.publicId(value.id), name: '' }

    return null
  }
}
