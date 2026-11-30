import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import { DataSource } from 'typeorm'
import { InjectRepository } from '@nestjs/typeorm'
import { In, IsNull, Not, Repository } from 'typeorm'
import { MediaFileEntity } from './media-file.entity'
import { MediaFolderEntity } from './media-folder.entity'
import { StorageService } from './storage.service'
import { MAX_FOLDER_DEPTH, depthOf, moveProblem } from './media.rules'
import type { IStoredFile } from './storage.service'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export const MAX_TITLE_LENGTH = 120

export const MAX_FOLDER_NAME = 60

export const UNFILED = 'none'

export interface IMediaFolder {
  id: string
  name: string
  count: number
  parent_id: string | null
}

export interface IFolderChanges {
  name?: string
  parent?: string | null
}

@Injectable()
export class MediaService {
  constructor(
    private readonly storage: StorageService,
    @InjectRepository(MediaFileEntity)
    private readonly files: Repository<MediaFileEntity>,
    @InjectRepository(MediaFolderEntity)
    private readonly folders: Repository<MediaFolderEntity>,
    private readonly dataSource: DataSource,
  ) {}

  async folderList(): Promise<IMediaFolder[]> {
    const folders = await this.folders.find({ order: { name: 'ASC' } })

    if (!folders.length) return []

    const counts = await this.files
      .createQueryBuilder('file')
      .select('file.folder_id', 'id')
      .addSelect('count(*)', 'count')
      .where('file.folder_id is not null')
      .groupBy('file.folder_id')
      .getRawMany<{ id: string, count: string }>()

    const byId = new Map(counts.map(row => [row.id, Number(row.count)]))

    return folders.map(folder => ({
      id: folder.id,
      name: folder.name,
      count: byId.get(folder.id) ?? 0,
      parent_id: folder.parentId ?? null,
    }))
  }

  async createFolder(name: string, parent: string | null = null): Promise<IMediaFolder> {
    const trimmed = this.folderName(name)
    const parentId = await this.folderOrNull(parent)

    const existing = await this.folders.findOne({ where: { name: trimmed, parentId: parentId ?? IsNull() } })

    if (existing) return { id: existing.id, name: existing.name, count: 0, parent_id: existing.parentId ?? null }

    if (parentId && depthOf(await this.nodes(), parentId) >= MAX_FOLDER_DEPTH) {
      throw new BadRequestException(`Folders go at most ${MAX_FOLDER_DEPTH} levels deep`)
    }

    const saved = await this.folders.save(this.folders.create({ name: trimmed, parentId }))

    return { id: saved.id, name: saved.name, count: 0, parent_id: saved.parentId ?? null }
  }

  async renameFolder(id: string, name: string): Promise<IMediaFolder> {
    return this.updateFolder(id, { name })
  }

  async updateFolder(id: string, changes: IFolderChanges): Promise<IMediaFolder> {
    const folder = await this.folders.findOne({ where: { id } })

    if (!folder) throw new NotFoundException('Folder not found')

    if (changes.name !== undefined) folder.name = this.folderName(changes.name)

    if (changes.parent !== undefined) {
      const parentId = changes.parent || null
      const problem = moveProblem(await this.nodes(), id, parentId)

      if (problem) throw new BadRequestException(problem)

      folder.parentId = parentId
    }

    await this.folders.save(folder)

    return { id: folder.id, name: folder.name, count: 0, parent_id: folder.parentId ?? null }
  }

  async removeFolder(id: string): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const folder = await manager.findOne(MediaFolderEntity, { where: { id } })

      if (!folder) throw new NotFoundException('Folder not found')

      const up = folder.parentId ?? null

      await manager.update(MediaFolderEntity, { parentId: id }, { parentId: up })
      await manager.update(MediaFileEntity, { folderId: id }, { folderId: up })
      await manager.delete(MediaFolderEntity, { id })
      await manager.delete(MediaFileEntity, { title: '', folderId: IsNull() })
    })
  }

  private async nodes(): Promise<Array<{ id: string, parentId: string | null }>> {
    const rows = await this.folders.find({ select: { id: true, parentId: true } })

    return rows.map(row => ({ id: row.id, parentId: row.parentId ?? null }))
  }

  async library(query = '', folder = ''): Promise<IStoredFile[]> {
    const files = await this.storage.list()

    if (!files.length) return files

    const rows = await this.files.find({ where: { path: In(files.map(file => file.path)) } })
    const byPath = new Map(rows.map(row => [row.path, row]))

    let named = files.map(file => ({
      ...file,
      title: byPath.get(file.path)?.title ?? '',
      folder_id: byPath.get(file.path)?.folderId ?? null,
    }))

    if (folder === UNFILED) named = named.filter(file => !file.folder_id)
    else if (folder) named = named.filter(file => file.folder_id === folder)

    const needle = query.trim().toLowerCase()

    if (!needle) return named

    return named.filter(file =>
      file.title.toLowerCase().includes(needle) || file.path.toLowerCase().includes(needle))
  }

  async describe(
    url: string,
    changes: { title?: string, folder?: string | null },
  ): Promise<{ path: string, title: string, folder_id: string | null }> {
    const path = this.storage.keyOf(url)

    if (!path) throw new BadRequestException('That URL is not a stored file')

    const held = await this.files.findOne({ where: { path } })

    const title = changes.title === undefined
      ? held?.title ?? ''
      : changes.title.trim().slice(0, MAX_TITLE_LENGTH)

    const folderId = changes.folder === undefined
      ? held?.folderId ?? null
      : await this.folderOrNull(changes.folder)

    if (!title && !folderId) {
      await this.files.delete({ path })

      return { path, title: '', folder_id: null }
    }

    await this.files.save({ path, title, folderId, updatedAt: new Date() })

    return { path, title, folder_id: folderId }
  }

  async duplicate(url: string): Promise<IStoredFile> {
    const source = this.storage.keyOf(url)

    if (!source) throw new BadRequestException('That URL is not a stored file')

    const held = await this.files.findOne({ where: { path: source } })
    const copy = await this.storage.copy(url)

    if (held?.title || held?.folderId) {
      await this.files.save({ path: copy.path, title: held.title, folderId: held.folderId, updatedAt: new Date() })
    }

    return {
      url: copy.url,
      path: copy.path,
      title: held?.title ?? '',
      folder_id: held?.folderId ?? null,
      size: 0,
      uploaded_at: new Date().toISOString(),
    }
  }

  async remove(url: string): Promise<void> {
    const path = this.storage.keyOf(url)

    await this.storage.remove(url)

    if (path) await this.files.delete({ path })
  }

  async unfiledCount(): Promise<number> {
    const files = await this.storage.list()

    if (!files.length) return 0

    const filed = await this.files.count({
      where: { path: In(files.map(file => file.path)), folderId: Not(IsNull()) },
    })

    return files.length - filed
  }

  private folderName(name: string): string {
    const trimmed = name.trim().replace(/\s+/g, ' ').slice(0, MAX_FOLDER_NAME)

    if (!trimmed) throw new BadRequestException('A folder needs a name')

    return trimmed
  }

  private async folderOrNull(id: string | null): Promise<string | null> {
    if (!id) return null

    const folder = await this.folders.findOne({ where: { id } })

    if (!folder) throw new NotFoundException('Folder not found')

    return folder.id
  }
}
