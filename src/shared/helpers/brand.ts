/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const SEPARATORS = ',/·|:–—-'

export interface IOperatorNaming {
  name?: string | null
  slug?: string | null
  tin?: string | null
}

export function operatorTermsOf(rows: IOperatorNaming[]): string[] {
  return [...new Set(rows
    .flatMap(row => [row.name ?? '', (row.name ?? '').replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2'), row.slug ?? '', row.tin ?? ''])
    .map(value => value.trim())
    .filter(value => value.length >= 3))]
}

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const edges = new RegExp(`^[\\s${escapeRegExp(SEPARATORS)}]+|[\\s${escapeRegExp(SEPARATORS)}]+$`, 'g')

const repeated = new RegExp(`([${escapeRegExp(SEPARATORS)}])(\\s*[${escapeRegExp(SEPARATORS)}])+`, 'g')

const LODGING_AFTER = /^[\s\-–—,.]*(hotel|resort|suites?|otel|spa|beach|club|отель|отеля|отеле|отелю|резорт)(?![\p{L}\p{N}])/iu
const LODGING_BEFORE = /(hotel|otel|отель|отеля|отеле|отелю)[\s\-–—,.]*$/iu

const phrase = (name: string): RegExp => {
  const words = name.trim().split(/[\s\-_.&]+/).filter(Boolean).map(escapeRegExp)

  return new RegExp(`(^|[^\\p{L}\\p{N}])(${words.join('[\\s\\-_.&]*')})(?=$|[^\\p{L}\\p{N}])`, 'giu')
}

export function findSupplierMention(text: string, names: Array<string | null | undefined>): string | null {
  for (const raw of names) {
    const name = (raw ?? '').trim()

    if (name.length < 3) continue

    if (/^\d+$/.test(name)) {
      if (name.length >= 9 && new RegExp(`(^|\\D)${name}(?=\\D|$)`).test(text)) return name

      continue
    }

    for (const match of text.matchAll(phrase(name))) {
      const start = (match.index ?? 0) + match[1]!.length
      const end = start + match[2]!.length

      if (LODGING_AFTER.test(text.slice(end)) || LODGING_BEFORE.test(text.slice(0, start))) continue

      return match[2]!
    }
  }

  return null
}

export function withoutSupplier(text: string, names: Array<string | null | undefined>): string {
  let out = text

  for (const raw of names) {
    const name = (raw ?? '').trim()

    if (name.length < 3) continue

    out = out.replace(new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(name)}(?=$|[^\\p{L}\\p{N}])`, 'giu'), '$1')
  }

  if (out === text) return text

  return out
    .replace(/\(\s*\)|\[\s*\]|«\s*»|"\s*"/g, '')
    .replace(repeated, '$1')
    .replace(edges, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([,:])/g, '$1')
    .trim()
}

export interface ISupplierScrubber {
  find(text: string): string | null
  strip(text: string): string
}

const tidy = (text: string): string => text
  .replace(/\(\s*\)|\[\s*\]|«\s*»|"\s*"/g, '')
  .replace(repeated, '$1')
  .replace(edges, '')
  .replace(/\s{2,}/g, ' ')
  .replace(/\s+([,:])/g, '$1')
  .trim()

export function supplierScrubber(names: Array<string | null | undefined>): ISupplierScrubber {
  const clean = [...new Set(names.map(name => (name ?? '').trim()).filter(name => name.length >= 3))]
  const digits = clean.filter(name => /^\d+$/.test(name) && name.length >= 9)
  const words = clean.filter(name => !/^\d+$/.test(name))
    .map(name => name.split(/[\s\-_.&]+/).filter(Boolean).map(escapeRegExp).join('[\\s\\-_.&]*'))
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)

  const wordRule = words.length ? new RegExp(`(^|[^\\p{L}\\p{N}])(${words.join('|')})(?=$|[^\\p{L}\\p{N}])`, 'giu') : null
  const digitRule = digits.length ? new RegExp(`(^|\\D)(${digits.join('|')})(?=\\D|$)`, 'g') : null

  const lodging = (text: string, start: number, end: number): boolean =>
    LODGING_AFTER.test(text.slice(end)) || LODGING_BEFORE.test(text.slice(0, start))

  const find = (text: string): string | null => {
    if (!text) return null

    for (const match of wordRule ? text.matchAll(wordRule) : []) {
      const start = (match.index ?? 0) + match[1]!.length
      const end = start + match[2]!.length

      if (!lodging(text, start, end)) return match[2]!
    }

    return digitRule ? (text.match(new RegExp(digitRule.source))?.[2] ?? null) : null
  }

  const strip = (text: string): string => {
    if (!find(text)) return text

    let out = wordRule
      ? text.replace(wordRule, (whole, lead: string, name: string, offset: number, source: string) => {
          const start = offset + lead.length

          return lodging(source, start, start + name.length) ? whole : lead
        })
      : text

    if (digitRule) out = out.replace(digitRule, '$1')

    return tidy(out)
  }

  return { find, strip }
}
