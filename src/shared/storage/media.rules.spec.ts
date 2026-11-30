import { describe, expect, it } from 'vitest'
import { MAX_FOLDER_DEPTH, depthOf, descendantsOf, moveProblem } from './media.rules'
import type { IFolderNode } from './media.rules'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const tree: IFolderNode[] = [
  { id: 'hotels', parentId: null },
  { id: 'turkey', parentId: 'hotels' },
  { id: 'antalya', parentId: 'turkey' },
  { id: 'egypt', parentId: 'hotels' },
  { id: 'blog', parentId: null },
]

describe('media folders', () => {
  it('finds every folder under a folder', () => {
    expect([...descendantsOf(tree, 'hotels')].sort()).toEqual(['antalya', 'egypt', 'turkey'])
    expect([...descendantsOf(tree, 'antalya')]).toEqual([])
  })

  it('counts levels from the top', () => {
    expect(depthOf(tree, null)).toBe(0)
    expect(depthOf(tree, 'hotels')).toBe(1)
    expect(depthOf(tree, 'antalya')).toBe(3)
  })

  it('lets a folder move to the top or into an unrelated folder', () => {
    expect(moveProblem(tree, 'turkey', null)).toBeNull()
    expect(moveProblem(tree, 'turkey', 'blog')).toBeNull()
  })

  it('never puts a folder inside itself or its own subfolder', () => {
    expect(moveProblem(tree, 'hotels', 'hotels')).toMatch(/itself/)
    expect(moveProblem(tree, 'hotels', 'antalya')).toMatch(/own subfolder/)
    expect(moveProblem(tree, 'hotels', 'missing')).toMatch(/not found/)
  })

  it('keeps the tree within the depth limit, counting the folders that move along', () => {
    const chain: IFolderNode[] = Array.from({ length: MAX_FOLDER_DEPTH }, (_, i) => ({ id: `f${i}`, parentId: i ? `f${i - 1}` : null }))

    expect(moveProblem([...chain, { id: 'new', parentId: null }], 'new', `f${MAX_FOLDER_DEPTH - 1}`)).toMatch(/levels deep/)
    expect(moveProblem([...chain, { id: 'new', parentId: null }], 'new', `f${MAX_FOLDER_DEPTH - 2}`)).toBeNull()
    expect(moveProblem([...tree, ...chain.slice(0, 4)], 'hotels', 'f3')).toMatch(/levels deep/)
  })
})
