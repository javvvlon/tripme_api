import { beforeEach, describe, expect, it } from 'vitest'
import { PostsAdminService } from './posts.admin.service'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
let removed: string[]
let service: PostsAdminService

const posts = [{ id: 'draft', slug: 'draft', isPublished: false }, { id: 'live', slug: 'live', isPublished: true }]

beforeEach(() => {
  removed = []
  service = new PostsAdminService(
    {
      findOne: async ({ where }: { where: { id: string } }) => posts.find(post => post.id === where.id) ?? null,
      exists: async ({ where }: { where: { id: string, isPublished: boolean } }) => posts.some(post => post.id === where.id && post.isPublished === where.isPublished),
      delete: async ({ id }: { id: string }) => {
        removed.push(id)

        return { affected: 1 }
      },
    } as never,
    {} as never,
    {} as never,
  )
})

const refused = { response: { code: 'publish_forbidden' }, status: 403 }

describe('publishing a post', () => {
  it('is refused without the publishing permission', async () => {
    await expect(service.update('draft', { is_published: true }, false)).rejects.toMatchObject(refused)
  })

  it('covers changing, unpublishing and deleting what is already live', async () => {
    await expect(service.update('live', { image_url: null }, false)).rejects.toMatchObject(refused)
    await expect(service.update('live', { is_published: false }, false)).rejects.toMatchObject(refused)
    await expect(service.remove('live', false)).rejects.toMatchObject(refused)
    expect(removed).toEqual([])
  })

  it('leaves drafts to their authors', async () => {
    await service.remove('draft', false)
    expect(removed).toEqual(['draft'])
  })
})
