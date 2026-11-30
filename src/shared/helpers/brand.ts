/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const SEPARATORS = ',/·|:–—-'

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const edges = new RegExp(`^[\\s${escapeRegExp(SEPARATORS)}]+|[\\s${escapeRegExp(SEPARATORS)}]+$`, 'g')

const repeated = new RegExp(`([${escapeRegExp(SEPARATORS)}])(\\s*[${escapeRegExp(SEPARATORS)}])+`, 'g')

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
