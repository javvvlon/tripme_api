import { beforeEach, describe, expect, it } from 'vitest'
import { NotFoundException } from '@nestjs/common'
import { UserRole } from '~/modules/auth/contracts/auth'
import type { IAccessTokenClaims } from '~/modules/auth/contracts/auth'
import { AccountService } from '~/modules/account/account.service'
import { OrdersController } from '../orders.controller'
import { OrdersService } from '../orders.service'
import { DocumentKind } from '../order-document.entity'
import { DOCUMENTS_FOLDER, DocumentsService } from './documents.service'
import { DocumentAccessService } from './document-access.service'
import type { ISignedUrl, IUploadedFile, IUploadLimits, StorageBucket } from '~/shared/storage/storage.service'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
type Row = Record<string, unknown>

class Table<T extends Row> {
  constructor(public rows: T[] = []) {}

  async findOne({ where }: { where: Partial<T> }): Promise<T | null> {
    return this.rows.find(row => Object.entries(where).every(([key, value]) => row[key] === value)) ?? null
  }

  create(input: Partial<T>): T {
    return { ...input } as T
  }

  async save(row: T): Promise<T> {
    const saved = { id: `doc-${this.rows.length + 1}`, createdAt: new Date(), ...row }

    this.rows.push(saved)

    return saved
  }

  async update(where: Partial<T>, changes: Partial<T>): Promise<void> {
    this.rows.filter(row => Object.entries(where).every(([key, value]) => row[key] === value)).forEach(row => Object.assign(row, changes))
  }

  async delete({ id }: { id: string }): Promise<void> {
    this.rows = this.rows.filter(row => row.id !== id)
  }
}

class FakeStorage {
  signed: Array<{ path: string, bucket: StorageBucket }> = []
  removed: Array<{ path: string, bucket: StorageBucket }> = []
  publicUploads = 0

  async signedUrl(path: string, bucket: StorageBucket = 'private'): Promise<ISignedUrl> {
    this.signed.push({ path, bucket })

    return { url: `https://signed.test/${bucket}/${path}?X-Amz-Expires=300`, expires_at: '2026-11-29T10:05:00.000Z' }
  }

  async uploadPrivate(file: IUploadedFile, folder: string, _limits?: IUploadLimits): Promise<{ path: string }> {
    return { path: `${folder}/stored-${file.originalname}` }
  }

  async upload(): Promise<never> {
    this.publicUploads += 1
    throw new Error('order documents must never reach the public bucket')
  }

  async removeObject(path: string, bucket: StorageBucket): Promise<void> {
    this.removed.push({ path, bucket })
  }
}

const claims = (sub: string, role: UserRole): IAccessTokenClaims => ({ sub, role } as IAccessTokenClaims)

const AGENT = claims('agent-1', UserRole.Agent)
const OTHER_AGENT = claims('agent-2', UserRole.Agent)
const MANAGER = claims('manager-1', UserRole.Manager)
const ADMIN = claims('admin-1', UserRole.Admin)
const FINANCE = claims('finance-1', UserRole.Finance)
const OPERATIONS = claims('ops-1', UserRole.Operations)

let storage: FakeStorage
let orders: Table<Row>
let leads: Table<Row>
let documents: Table<Row>
let documentsService: DocumentsService
let controller: OrdersController
let account: AccountService
let views: Row[]

const file = (name: string): IUploadedFile => ({ buffer: Buffer.from('%PDF'), mimetype: 'application/pdf', originalname: name, size: 4 })

beforeEach(() => {
  storage = new FakeStorage()
  leads = new Table([
    { id: 'lead-own', managerId: 'agent-1', userId: 'client-1', status: 'won', archivedAt: null },
    { id: 'lead-queue', managerId: 'agent-1', userId: 'client-1', status: 'won', archivedAt: null },
    { id: 'lead-archived', managerId: 'agent-1', userId: 'client-1', status: 'won', archivedAt: new Date() },
  ])
  orders = new Table([
    { id: 'order-own', leadId: 'lead-own', managerId: 'agent-1', archivedAt: null },
    { id: 'order-unassigned', leadId: 'lead-queue', managerId: null, archivedAt: null },
    { id: 'order-archived', leadId: 'lead-own', managerId: 'agent-1', archivedAt: new Date() },
    { id: 'order-old-lead', leadId: 'lead-archived', managerId: 'agent-1', archivedAt: null },
  ])
  documents = new Table([
    { id: 'passport', orderId: 'order-own', kind: DocumentKind.ClientUpload, name: 'passport.jpg', path: 'documents/p.jpg', url: '', createdBy: 'client-1' },
    { id: 'legacy', orderId: 'order-own', kind: DocumentKind.Contract, name: 'contract.pdf', path: 'documents/c.pdf', url: 'https://x.supabase.co/storage/v1/object/public/tripme_content/documents/c.pdf', createdBy: 'agent-1' },
    { id: 'queue-doc', orderId: 'order-unassigned', kind: DocumentKind.Voucher, name: 'voucher.pdf', path: 'documents/v.pdf', url: '', createdBy: 'agent-1' },
    { id: 'archived-order-doc', orderId: 'order-archived', kind: DocumentKind.Invoice, name: 'inv.pdf', path: 'documents/i.pdf', url: '', createdBy: 'agent-1' },
    { id: 'archived-lead-doc', orderId: 'order-old-lead', kind: DocumentKind.Offer, name: 'offer.pdf', path: 'documents/o.pdf', url: '', createdBy: 'agent-1' },
  ])

  documentsService = new DocumentsService(storage as never, documents as never, orders as never, leads as never, {} as never)

  const ordersService = new OrdersService(
    orders as never, {} as never, leads as never, {} as never, {} as never, documentsService, {} as never, { forgetDocument: async () => undefined } as never,
  )

  views = []
  controller = new OrdersController(ordersService, documentsService, new DocumentAccessService(
    { insert: async (row: Record<string, unknown>) => { views.push(row) }, find: async () => [] } as never,
    documentsService, ordersService, { namesOf: async () => new Map() } as never,
  ))
  account = new AccountService(
    leads as never, orders as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never,
    documentsService, ordersService, { postAsClient: async () => undefined } as never,
  )
})

describe('staff document links', () => {
  it('signs a private document for the agent who runs the order', async () => {
    const link = await controller.documentUrl('passport', AGENT)

    expect(link.url).toContain('/private/documents/p.jpg')
    expect(storage.signed).toEqual([{ path: 'documents/p.jpg', bucket: 'private' }])
  })

  it('opens passport scans for administrators and operations on any order', async () => {
    await expect(controller.documentUrl('passport', ADMIN)).resolves.toHaveProperty('url')
    await expect(controller.documentUrl('passport', OPERATIONS)).resolves.toHaveProperty('url')
  })

  it('keeps passport scans from everyone else who sees the order', async () => {
    for (const viewer of [MANAGER, FINANCE]) {
      await expect(controller.documentUrl('passport', viewer)).rejects.toMatchObject({ response: { code: 'scan_forbidden' } })
      await expect(controller.documentUrl('legacy', viewer)).resolves.toHaveProperty('url')
    }

    expect(storage.signed).toHaveLength(2)
    expect(views.filter(row => row.documentId === 'passport')).toEqual([])
  })

  it('writes down who opened a client file or a signed contract, but not papers we generate', async () => {
    documents.rows.push({ id: 'invoice', orderId: 'order-own', kind: DocumentKind.Invoice, name: 'inv.pdf', path: 'documents/i2.pdf', url: '', createdBy: 'agent-1' })

    await controller.documentUrl('passport', AGENT)
    await controller.documentUrl('legacy', AGENT)
    await controller.documentUrl('invoice', AGENT)

    expect(views).toEqual([
      { documentId: 'passport', orderId: 'order-own', kind: DocumentKind.ClientUpload, viewerId: 'agent-1', viewerRole: UserRole.Agent },
      { documentId: 'legacy', orderId: 'order-own', kind: DocumentKind.Contract, viewerId: 'agent-1', viewerRole: UserRole.Agent },
    ])
  })

  it('writes nothing down when the link could not be made', async () => {
    storage.signedUrl = async () => { throw new Error('storage is down') }

    await expect(controller.documentUrl('passport', AGENT)).rejects.toThrow('storage is down')
    expect(views).toEqual([])
  })

  it('lets nobody delete a passport scan they may not open', async () => {
    for (const viewer of [MANAGER, FINANCE]) {
      await expect(controller.removeDocument('passport', viewer)).rejects.toMatchObject({ response: { code: 'scan_forbidden' } })
    }

    await expect(controller.removeDocument('passport', OTHER_AGENT)).rejects.toBeInstanceOf(NotFoundException)
    expect(storage.removed).toEqual([])

    await controller.removeDocument('passport', AGENT)

    expect(await documents.findOne({ where: { id: 'passport' } })).toBeNull()
  })

  it('follows the lead when the order has no manager of its own', async () => {
    await expect(controller.documentUrl('queue-doc', AGENT)).resolves.toHaveProperty('url')
    await expect(controller.documentUrl('queue-doc', OTHER_AGENT)).rejects.toBeInstanceOf(NotFoundException)
  })

  it('refuses another agent and signs nothing', async () => {
    await expect(controller.documentUrl('passport', OTHER_AGENT)).rejects.toBeInstanceOf(NotFoundException)
    expect(storage.signed).toEqual([])
  })

  it('answers 404 for a document that does not exist', async () => {
    await expect(controller.documentUrl('nope', MANAGER)).rejects.toThrow('Document not found')
  })

  it('signs a not-yet-migrated document from the public bucket by its key', async () => {
    await controller.documentUrl('legacy', AGENT)

    expect(storage.signed).toEqual([{ path: 'documents/c.pdf', bucket: 'public' }])
  })
})

describe('client document links', () => {
  it('signs a document of the client\'s own order', async () => {
    const link = await account.documentLink('client-1', 'passport')

    expect(link).toEqual({ url: 'https://signed.test/private/documents/p.jpg?X-Amz-Expires=300', expires_at: '2026-11-29T10:05:00.000Z' })
  })

  it('opens staff-made documents of that order too, as the order page lists them', async () => {
    await expect(account.documentLink('client-1', 'legacy')).resolves.toHaveProperty('url')
  })

  it('hides another client\'s documents behind a 404 and signs nothing', async () => {
    await expect(account.documentLink('client-2', 'passport')).rejects.toThrow('Document not found')
    expect(storage.signed).toEqual([])
  })

  it('closes documents of an archived order or an archived request', async () => {
    await expect(account.documentLink('client-1', 'archived-order-doc')).rejects.toBeInstanceOf(NotFoundException)
    await expect(account.documentLink('client-1', 'archived-lead-doc')).rejects.toBeInstanceOf(NotFoundException)
    expect(storage.signed).toEqual([])
  })

  it('answers the same 404 for a document that does not exist', async () => {
    await expect(account.documentLink('client-1', 'nope')).rejects.toThrow('Document not found')
  })
})

describe('storing documents', () => {
  it('puts uploads in the private bucket and keeps no URL', async () => {
    const made = await documentsService.attach('order-own', file('passport.pdf'), 'client-1', DocumentKind.ClientUpload)
    const row = await documents.findOne({ where: { id: made.id } })

    expect(row).toMatchObject({ path: `${DOCUMENTS_FOLDER}/stored-passport.pdf`, url: '' })
    expect(made.url).toBe('')
    expect(storage.publicUploads).toBe(0)
  })

  it('removes a private document and any public twin left from before the move', async () => {
    await documentsService.remove('passport')

    expect(storage.removed).toEqual([
      { path: 'documents/p.jpg', bucket: 'private' },
      { path: 'documents/p.jpg', bucket: 'public' },
    ])
  })

  it('removes a not-yet-migrated document from the public bucket only', async () => {
    await documentsService.remove('legacy')

    expect(storage.removed).toEqual([{ path: 'documents/c.pdf', bucket: 'public' }])
  })
})
