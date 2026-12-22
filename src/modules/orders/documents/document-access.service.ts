import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { scanForbidden } from '~/modules/auth/rules/access.errors'
import { LeadsService } from '~/modules/leads/leads.service'
import type { IViewer } from '~/modules/leads/lead.access'
import { OrdersService } from '../orders.service'
import type { OrderDocumentEntity } from '../order-document.entity'
import { DocumentsService } from './documents.service'
import { DocumentViewEntity } from './document-view.entity'
import { canOpenPassports, isLogged, mayHoldPassport } from './document-access.rules'
import type { ISignedUrl } from '~/shared/storage/storage.service'
import type { IDocumentPayload } from './documents.service'

export interface IStaffDocument extends IDocumentPayload {
  locked: boolean
}

export interface IDocumentView {
  uuid: string
  document_id: string
  name: string | null
  kind: string
  viewer_id: string
  viewer_name: string
  viewer_role: string
  viewed_at: string
}

const VIEW_LIMIT = 200

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Injectable()
export class DocumentAccessService {
  constructor(
    @InjectRepository(DocumentViewEntity) private readonly views: Repository<DocumentViewEntity>,
    private readonly documents: DocumentsService,
    private readonly orders: OrdersService,
    private readonly leads: LeadsService,
  ) {}

  async list(orderId: string, viewer: IViewer): Promise<IStaffDocument[]> {
    const [documents, receipts, allowed] = await Promise.all([
      this.documents.list(orderId),
      this.orders.receiptsOf(orderId),
      this.allowed(orderId, viewer),
    ])

    return documents.map(document => ({ ...document, locked: !allowed && mayHoldPassport(document, receipts) }))
  }

  async assertAllowed(document: OrderDocumentEntity, viewer: IViewer): Promise<void> {
    if (mayHoldPassport(document, await this.orders.receiptsOf(document.orderId)) && !await this.allowed(document.orderId, viewer)) {
      throw scanForbidden()
    }
  }

  async open(document: OrderDocumentEntity, viewer: IViewer): Promise<ISignedUrl> {
    await this.assertAllowed(document, viewer)

    const link = await this.documents.link(document)

    if (isLogged(document.kind)) await this.record(document, viewer)

    return link
  }

  private async record(document: OrderDocumentEntity, viewer: IViewer): Promise<void> {
    await this.views.insert({
      documentId: document.id,
      orderId: document.orderId,
      kind: document.kind,
      viewerId: viewer.id,
      viewerRole: viewer.role,
    })
  }

  async log(orderId: string): Promise<IDocumentView[]> {
    const rows = await this.views.find({ where: { orderId }, order: { viewedAt: 'DESC' }, take: VIEW_LIMIT })
    const [names, documents] = await Promise.all([
      this.leads.namesOf(rows.map(row => row.viewerId)),
      this.documents.list(orderId),
    ])
    const titles = new Map(documents.map(document => [document.id, document.name]))

    return rows.map(row => ({
      uuid: row.id,
      document_id: row.documentId,
      name: titles.get(row.documentId) ?? null,
      kind: row.kind,
      viewer_id: row.viewerId,
      viewer_name: names.get(row.viewerId) ?? '',
      viewer_role: row.viewerRole,
      viewed_at: row.viewedAt.toISOString(),
    }))
  }

  private async allowed(orderId: string, viewer: IViewer): Promise<boolean> {
    return canOpenPassports(viewer, await this.orders.responsibleFor(orderId))
  }
}
