import type { IStoredObject } from '~/shared/storage/storage.service'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export interface IDocumentRow {
  id: string
  path: string
  url: string
}

export interface ICopyPlan {
  copy: IStoredObject[]
  rewrite: IDocumentRow[]
  missing: IDocumentRow[]
  alreadyPrivate: number
}

export interface IKeptObject extends IStoredObject {
  reason: 'row-still-public' | 'no-private-copy'
}

export interface IRemovalPlan {
  remove: IStoredObject[]
  keep: IKeptObject[]
}

const sizes = (objects: IStoredObject[]): Map<string, number> => new Map(objects.map(object => [object.path, object.size]))

export const inFolder = (objects: IStoredObject[], folder: string): IStoredObject[] =>
  objects.filter(object => object.path.startsWith(`${folder}/`))

export function planCopy(rows: IDocumentRow[], publicObjects: IStoredObject[], privateObjects: IStoredObject[]): ICopyPlan {
  const privateSizes = sizes(privateObjects)
  const publicSizes = sizes(publicObjects)
  const legacy = rows.filter(row => Boolean(row.url))

  const copy = publicObjects.filter(object => privateSizes.get(object.path) !== object.size)
  const rewrite = legacy.filter(row => publicSizes.has(row.path) || privateSizes.has(row.path))
  const missing = legacy.filter(row => !publicSizes.has(row.path) && !privateSizes.has(row.path))

  return { copy, rewrite, missing, alreadyPrivate: rows.length - legacy.length }
}

export function confirmedRewrites(rows: IDocumentRow[], publicObjects: IStoredObject[], privateObjects: IStoredObject[]): IDocumentRow[] {
  const privateSizes = sizes(privateObjects)
  const publicSizes = sizes(publicObjects)

  return rows.filter((row) => {
    if (!row.url || !privateSizes.has(row.path)) return false

    const original = publicSizes.get(row.path)

    return original === undefined || original === privateSizes.get(row.path)
  })
}

export function planRemoval(rows: IDocumentRow[], publicObjects: IStoredObject[], privateObjects: IStoredObject[]): IRemovalPlan {
  const privateSizes = sizes(privateObjects)
  const stillPublic = new Set(rows.filter(row => Boolean(row.url)).map(row => row.path))
  const remove: IStoredObject[] = []
  const keep: IKeptObject[] = []

  for (const object of publicObjects) {
    if (stillPublic.has(object.path)) keep.push({ ...object, reason: 'row-still-public' })
    else if (privateSizes.get(object.path) === object.size) remove.push(object)
    else keep.push({ ...object, reason: 'no-private-copy' })
  }

  return { remove, keep }
}
