import { can } from '~/modules/auth/rules/access.rules'
import type { IViewer } from '~/modules/leads/lead.access'
import { DocumentKind, GENERATED_KINDS } from '../order-document.entity'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export const isLogged = (kind: string): boolean => !GENERATED_KINDS.includes(kind as DocumentKind)

export const mayHoldPassport = (document: { id: string, kind: string }, receipts: Set<string>): boolean =>
  document.kind === DocumentKind.ClientUpload
  || (document.kind === DocumentKind.Attachment && !receipts.has(document.id))

export const canOpenPassports = (viewer: IViewer, responsible: string | null): boolean =>
  can(viewer.role, 'passports.all') || (responsible !== null && responsible === viewer.id)
