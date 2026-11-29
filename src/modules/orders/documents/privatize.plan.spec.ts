import { describe, expect, it } from 'vitest'
import { confirmedRewrites, inFolder, planCopy, planRemoval } from './privatize.plan'
import type { IDocumentRow } from './privatize.plan'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const PUBLIC = 'https://ref.supabase.co/storage/v1/object/public/tripme_content/'

const legacy = (id: string, path: string): IDocumentRow => ({ id, path, url: `${PUBLIC}${path}` })
const moved = (id: string, path: string): IDocumentRow => ({ id, path, url: '' })
const object = (path: string, size = 100) => ({ path, size })

describe('copy plan', () => {
  it('copies every public document, the ones no row knows included', () => {
    const plan = planCopy(
      [legacy('a', 'documents/a.pdf')],
      [object('documents/a.pdf'), object('documents/orphan.jpg')],
      [],
    )

    expect(plan.copy.map(item => item.path)).toEqual(['documents/a.pdf', 'documents/orphan.jpg'])
    expect(plan.rewrite.map(row => row.id)).toEqual(['a'])
  })

  it('skips objects already copied whole and recopies a short one', () => {
    const plan = planCopy(
      [legacy('a', 'documents/a.pdf'), legacy('b', 'documents/b.pdf')],
      [object('documents/a.pdf', 100), object('documents/b.pdf', 100)],
      [object('documents/a.pdf', 100), object('documents/b.pdf', 40)],
    )

    expect(plan.copy.map(item => item.path)).toEqual(['documents/b.pdf'])
  })

  it('leaves private rows alone and reports rows whose file is gone', () => {
    const plan = planCopy(
      [moved('a', 'documents/a.pdf'), legacy('gone', 'documents/gone.pdf')],
      [],
      [object('documents/a.pdf')],
    )

    expect(plan.alreadyPrivate).toBe(1)
    expect(plan.rewrite).toEqual([])
    expect(plan.missing.map(row => row.id)).toEqual(['gone'])
  })

  it('looks only inside the documents folder of the public bucket', () => {
    expect(inFolder([object('content/hero.webp'), object('documents/a.pdf'), object('documentsX/b.pdf')], 'documents'))
      .toEqual([object('documents/a.pdf')])
  })
})

describe('row rewrites', () => {
  it('moves a row only once its private copy matches the public size', () => {
    const rows = [legacy('ok', 'documents/ok.pdf'), legacy('short', 'documents/short.pdf'), legacy('none', 'documents/none.pdf')]

    const rewrites = confirmedRewrites(
      rows,
      [object('documents/ok.pdf', 100), object('documents/short.pdf', 100), object('documents/none.pdf', 100)],
      [object('documents/ok.pdf', 100), object('documents/short.pdf', 10)],
    )

    expect(rewrites.map(row => row.id)).toEqual(['ok'])
  })

  it('moves a row whose public copy is already gone but whose private copy exists', () => {
    expect(confirmedRewrites([legacy('a', 'documents/a.pdf')], [], [object('documents/a.pdf')]).map(row => row.id)).toEqual(['a'])
  })

  it('never touches a row that is already private', () => {
    expect(confirmedRewrites([moved('a', 'documents/a.pdf')], [], [object('documents/a.pdf')])).toEqual([])
  })
})

describe('removal plan', () => {
  it('deletes a public copy only when a whole private copy exists and no row still uses it', () => {
    const plan = planRemoval(
      [moved('a', 'documents/a.pdf'), legacy('b', 'documents/b.pdf'), moved('c', 'documents/c.pdf')],
      [object('documents/a.pdf'), object('documents/b.pdf'), object('documents/c.pdf', 100), object('documents/d.pdf')],
      [object('documents/a.pdf'), object('documents/b.pdf'), object('documents/c.pdf', 50)],
    )

    expect(plan.remove.map(item => item.path)).toEqual(['documents/a.pdf'])
    expect(plan.keep).toEqual([
      { path: 'documents/b.pdf', size: 100, reason: 'row-still-public' },
      { path: 'documents/c.pdf', size: 100, reason: 'no-private-copy' },
      { path: 'documents/d.pdf', size: 100, reason: 'no-private-copy' },
    ])
  })

  it('deletes a copied orphan that no row points at', () => {
    const plan = planRemoval([], [object('documents/orphan.jpg')], [object('documents/orphan.jpg')])

    expect(plan.remove.map(item => item.path)).toEqual(['documents/orphan.jpg'])
  })
})
