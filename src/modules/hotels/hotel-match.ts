import { hotelKey } from '~/modules/search/hotel-key'
import { resortKey } from '~/modules/search/resorts'
import type { IMatchReason } from './hotel.contracts'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export interface IMatchSide {
  name: string
  altNames?: string[]
  stars: number | null
  resort: string
  lat: number | null
  lng: number | null
}

export interface IMatchCandidate extends IMatchSide {
  id: string
}

export interface IMatchResult {
  id: string
  score: number
  reasons: IMatchReason[]
  exact: boolean
  strong: boolean
}

export const NEAR_METERS = 300

export const FAR_METERS = 1500

export const MIN_CANDIDATE_SCORE = 0.35

export const MIN_LONE_KEY = 6

export function sameResort(a: string, b: string): boolean {
  const left = resortKey(a)
  const right = resortKey(b)

  if (!left || !right) return false

  return left === right || (Math.min(left.length, right.length) >= 4 && (left.includes(right) || right.includes(left)))
}

export function metersBetween(a: { lat: number, lng: number }, b: { lat: number, lng: number }): number {
  const rad = (deg: number) => deg * Math.PI / 180
  const dLat = rad(b.lat - a.lat)
  const dLng = rad(b.lng - a.lng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2

  return Math.round(2 * 6_371_000 * Math.asin(Math.sqrt(h)))
}

function bigrams(value: string): string[] {
  const grams: string[] = []

  for (let i = 0; i < value.length - 1; i++) grams.push(value.slice(i, i + 2))

  return grams
}

export function nameSimilarity(a: string, b: string): number {
  const left = hotelKey(a)
  const right = hotelKey(b)

  if (!left || !right) return 0
  if (left === right) return 1

  const gramsA = bigrams(left)
  const gramsB = bigrams(right)

  if (!gramsA.length || !gramsB.length) return 0

  const pool = new Map<string, number>()

  for (const gram of gramsB) pool.set(gram, (pool.get(gram) ?? 0) + 1)

  let shared = 0

  for (const gram of gramsA) {
    const count = pool.get(gram) ?? 0

    if (count > 0) {
      shared++
      pool.set(gram, count - 1)
    }
  }

  return (2 * shared) / (gramsA.length + gramsB.length)
}

const hasPoint = (side: IMatchSide): side is IMatchSide & { lat: number, lng: number } =>
  typeof side.lat === 'number' && typeof side.lng === 'number'

export function scoreMatch(source: IMatchSide, candidate: IMatchCandidate): IMatchResult {
  const names = [candidate.name, ...(candidate.altNames ?? [])].filter(Boolean)
  const nameScore = Math.max(0, ...names.map(name => nameSimilarity(source.name, name)))
  const exactName = names.some(name => hotelKey(name) && hotelKey(name) === hotelKey(source.name))

  const resortKnown = Boolean(source.resort && candidate.resort)
  const resortMatch = resortKnown && sameResort(source.resort, candidate.resort)

  const starsKnown = source.stars !== null && candidate.stars !== null
  const sameStars = starsKnown && source.stars === candidate.stars
  const closeStars = starsKnown && Math.abs(source.stars! - candidate.stars!) <= 1

  const meters = hasPoint(source) && hasPoint(candidate) ? metersBetween(source, candidate) : null

  const parts: Array<[number, number]> = [
    [0.55, nameScore],
    [0.2, resortKnown ? (resortMatch ? 1 : 0) : 0.5],
    [0.1, starsKnown ? (sameStars ? 1 : closeStars ? 0.5 : 0) : 0.5],
  ]

  if (meters !== null) parts.push([0.15, meters <= NEAR_METERS ? 1 : meters <= FAR_METERS ? 0.5 : 0])

  const weight = parts.reduce((sum, [w]) => sum + w, 0)
  const score = parts.reduce((sum, [w, value]) => sum + w * value, 0) / weight

  const reasons: IMatchReason[] = [
    { kind: 'name', ok: exactName || nameScore >= 0.85 },
    { kind: 'resort', ok: resortMatch },
    { kind: 'stars', ok: starsKnown ? sameStars : true },
  ]

  if (meters !== null) reasons.push({ kind: 'distance', ok: meters <= FAR_METERS, meters })

  const exact = exactName
    && (!starsKnown || closeStars)
    && (meters === null || meters <= FAR_METERS)

  const strong = exact && (resortMatch || (meters !== null && meters <= NEAR_METERS))

  return { id: candidate.id, score: Math.round(score * 100) / 100, reasons, exact, strong }
}

export function rankCandidates(source: IMatchSide, candidates: IMatchCandidate[], limit = 3): IMatchResult[] {
  return candidates
    .map(candidate => scoreMatch(source, candidate))
    .filter(result => result.exact || result.score >= MIN_CANDIDATE_SCORE)
    .sort((a, b) => Number(b.exact) - Number(a.exact) || b.score - a.score)
    .slice(0, limit)
}

export function autoTarget(source: IMatchSide, candidates: IMatchCandidate[]): IMatchResult | null {
  const exact = candidates.map(candidate => scoreMatch(source, candidate)).filter(result => result.exact)

  if (exact.length === 1 && (exact[0]!.strong || hotelKey(source.name).length >= MIN_LONE_KEY)) return exact[0]!

  const strong = exact.filter(result => result.strong)

  return strong.length === 1 ? strong[0]! : null
}
