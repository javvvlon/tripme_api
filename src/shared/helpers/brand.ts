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
