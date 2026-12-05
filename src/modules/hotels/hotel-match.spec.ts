import { describe, expect, it } from 'vitest'
import { autoTarget, metersBetween, nameSimilarity, rankCandidates, scoreMatch } from './hotel-match'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const side = (changes: Partial<{ name: string, stars: number | null, resort: string, lat: number | null, lng: number | null }> = {}) => ({
  name: 'Rixos Premium Belek 5*',
  stars: 5,
  resort: 'Белек',
  lat: null,
  lng: null,
  ...changes,
})

const hotel = (id: string, changes: Parameters<typeof side>[0] & { altNames?: string[] } = {}) => ({ id, ...side(changes) })

describe('nameSimilarity', () => {
  it('treats spelling noise as the same name', () => {
    expect(nameSimilarity('RIXOS PREMIUM BELEK 5*', 'Rixos Premium Belek Hotel')).toBe(1)
  })

  it('scores a near name high and a different one low', () => {
    expect(nameSimilarity('Rixos Premium Belek', 'Rixos Premium Bellek')).toBeGreaterThan(0.85)
    expect(nameSimilarity('Rixos Premium Belek', 'Titanic Deluxe Golf')).toBeLessThan(0.3)
  })
})

describe('metersBetween', () => {
  it('measures short distances on the ground', () => {
    expect(metersBetween({ lat: 36.8569, lng: 31.0566 }, { lat: 36.8578, lng: 31.0566 })).toBeGreaterThan(90)
    expect(metersBetween({ lat: 36.8569, lng: 31.0566 }, { lat: 36.8578, lng: 31.0566 })).toBeLessThan(110)
  })
})

describe('scoreMatch', () => {
  it('calls an exact name in the same resort an exact match', () => {
    const result = scoreMatch(side(), hotel('a'))

    expect(result.exact).toBe(true)
    expect(result.score).toBe(1)
  })

  it('lets operators disagree by one star, not by two', () => {
    expect(scoreMatch(side({ stars: 4 }), hotel('a')).exact).toBe(true)
    expect(scoreMatch(side({ stars: 3 }), hotel('a')).exact).toBe(false)
  })

  it('keeps a same-name hotel in another resort exact but not strong', () => {
    const result = scoreMatch(side({ resort: 'Кемер' }), hotel('a'))

    expect(result.exact).toBe(true)
    expect(result.strong).toBe(false)
    expect(result.reasons.find(reason => reason.kind === 'resort')?.ok).toBe(false)
  })

  it('reads a district inside a city as the same resort', () => {
    expect(scoreMatch(side({ resort: 'Дубай-Дейра' }), hotel('a', { resort: 'Deira' })).strong).toBe(true)
  })

  it('accepts a missing resort when both pins are within 300 m', () => {
    const result = scoreMatch(side({ resort: '', lat: 36.8569, lng: 31.0566 }), hotel('a', { lat: 36.8578, lng: 31.0566 }))

    expect(result.exact).toBe(true)
    expect(result.reasons.find(reason => reason.kind === 'distance')?.meters).toBeLessThan(300)
  })

  it('refuses a same-name hotel far away', () => {
    expect(scoreMatch(side({ lat: 36.85, lng: 31.05 }), hotel('a', { lat: 36.6, lng: 30.5 })).exact).toBe(false)
  })

  it('matches on an alternative name', () => {
    expect(scoreMatch(side({ name: 'Rixos Belek' }), hotel('a', { name: 'Rixos Premium Belek', altNames: ['Rixos Belek'] })).exact).toBe(true)
  })
})

describe('rankCandidates', () => {
  it('puts the exact match first and drops weak ones', () => {
    const ranked = rankCandidates(side(), [
      hotel('weak', { name: 'Titanic Deluxe Golf', resort: 'Кемер', stars: 4 }),
      hotel('near', { name: 'Rixos Premium Bellek' }),
      hotel('exact'),
    ])

    expect(ranked.map(item => item.id)).toEqual(['exact', 'near'])
  })
})

describe('autoTarget', () => {
  it('links only when exactly one card matches', () => {
    expect(autoTarget(side(), [hotel('a'), hotel('b', { name: 'Other Place' })])?.id).toBe('a')
    expect(autoTarget(side(), [hotel('a'), hotel('b')])).toBeNull()
    expect(autoTarget(side(), [])).toBeNull()
  })

  it('links a lone same-name card even when operators name the resort differently', () => {
    expect(autoTarget(side({ resort: 'Хадаба', name: 'Sharm Resort 4*' }), [hotel('a', { name: 'Sharm Resort', resort: 'Шарм-эль-Шейх', stars: 4 })])?.id).toBe('a')
  })

  it('needs the resort or a pin for a short generic name', () => {
    expect(autoTarget(side({ name: 'Grand 4*', stars: 4, resort: 'Аланья' }), [hotel('a', { name: 'Grand', stars: 4, resort: 'Кемер' })])).toBeNull()
    expect(autoTarget(side({ name: 'Grand 4*', stars: 4, resort: 'Кемер' }), [hotel('a', { name: 'Grand', stars: 4, resort: 'Кемер' })])?.id).toBe('a')
  })

  it('uses the resort to choose between two cards with one name', () => {
    const cards = [hotel('kemer', { name: 'Sea View Hotel', resort: 'Кемер' }), hotel('alanya', { name: 'Sea View Hotel', resort: 'Аланья' })]

    expect(autoTarget(side({ name: 'SEA VIEW HOTEL 4*', stars: null, resort: 'Аланья' }), cards)?.id).toBe('alanya')
    expect(autoTarget(side({ name: 'SEA VIEW HOTEL 4*', stars: null, resort: '' }), cards)).toBeNull()
  })
})
