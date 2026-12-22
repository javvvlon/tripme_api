import { supplierScrubber } from '~/shared/helpers/brand'
import type { SupplierPrivacy } from '~/modules/suppliers/privacy/supplier-privacy'
import type { IDocumentData } from './pdf.builder'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export function clientDocument(data: IDocumentData, supplierName: string, privacy: Pick<SupplierPrivacy, 'text'>): IDocumentData {
  const own = supplierScrubber([supplierName])
  const clean = (value: string | null | undefined): string => own.strip(privacy.text(value ?? ''))

  return {
    ...data,
    trip: {
      ...data.trip,
      hotel: own.strip(data.trip.hotel ?? ''),
      room: clean(data.trip.room),
      meal: clean(data.trip.meal),
    },
    note: (data.note ?? '').split('\n').map(clean).join('\n').trim(),
    supplierOrderId: clean(data.supplierOrderId),
    ...(data.money
      ? { money: { ...data.money, lines: data.money.lines.map(line => ({ ...line, title: clean(line.title) || line.kind })) } }
      : {}),
  }
}
