import {
  CONTENT, LEGAL_LINE, LOGO_MM, MARGIN, MM, MUTED, NAVY, SLATE, WIDTH, FOOTER_TOP,
  day, ensure, facts, hairline, heading, logo, openDocument,
} from '~/modules/orders/documents/pdf.builder'
import type { IFact, IOpenDocument } from '~/modules/orders/documents/pdf.builder'
import { groupSums, tashkentStamp, travellerName } from './signing.rules'
import type { ISigningSnapshot } from './signing.rules'

/**
 * @author Javlon Khalimjonov
 */
export interface ILegalStamp {
  version: number
  sha256: string
}

export interface IAcceptanceSheet {
  snapshot: ISigningSnapshot
  version: number
  totalUzs: number | null
  depositUzs: number | null
  signedAt: Date
  phone: string
  email: string
  channel: string
  otpSessionId: string
  eventId: string
  snapshotHash: string
  offer: ILegalStamp
  privacy: ILegalStamp
}

export const SHEET_TITLE = 'Лист подтверждения и акцепт договора-оферты'

const CHANNELS: Record<string, string> = { sms: 'SMS', email: 'Email', test: 'Тестовый номер' }

const sums = (value: number | null): string => (value === null ? '—' : `${groupSums(value)} сум`)

const dates = (from: string | null, to: string | null): string =>
  [day(from), day(to)].filter(value => value !== '—').filter((value, index, all) => all.indexOf(value) === index).join(' — ')

function header(doc: PDFKit.PDFDocument, sheet: IAcceptanceSheet): void {
  const height = logo(doc, MARGIN, MARGIN, LOGO_MM * MM)
  const legalTop = MARGIN + height + 6
  const ref = sheet.snapshot.order.ref

  doc.fillColor(MUTED).font('body').fontSize(8.5).text(LEGAL_LINE, MARGIN, legalTop, { lineBreak: false })

  const refWidth = doc.font('mono').fontSize(10).widthOfString(ref)
  const signWidth = doc.font('body').fontSize(10).widthOfString('№ ')

  doc.fillColor(MUTED).font('body').fontSize(10).text('№ ', WIDTH - MARGIN - refWidth - signWidth, MARGIN, { lineBreak: false })
  doc.fillColor(NAVY).font('mono').fontSize(10).text(ref, WIDTH - MARGIN - refWidth, MARGIN + 1, { lineBreak: false })
  doc.fillColor(MUTED).font('body').fontSize(9.5).text(`версия заказа ${sheet.version}`, MARGIN, MARGIN + 18, { width: CONTENT, align: 'right' })

  const rule = legalTop + 18

  hairline(doc, rule)

  doc.fillColor(SLATE).font('eyebrow').fontSize(9).text('TRIPME • ПРОСТАЯ ЭЛЕКТРОННАЯ ПОДПИСЬ', MARGIN, rule + 14, { characterSpacing: 0.6 })
  doc.fillColor(NAVY).font('heading').fontSize(18).text(SHEET_TITLE, MARGIN, rule + 27, { width: CONTENT })

  doc.y += 12
}

function paragraph(doc: PDFKit.PDFDocument, text: string): void {
  const height = doc.font('body').fontSize(9.5).heightOfString(text, { width: CONTENT })

  ensure(doc, height + 8)
  hairline(doc, doc.y)
  doc.fillColor(SLATE).font('body').fontSize(9.5).text(text, MARGIN, doc.y + 6, { width: CONTENT })
  doc.y += 12
}

export function acceptanceSheetFacts(sheet: IAcceptanceSheet): { trip: IFact[], services: IFact[], travellers: IFact[], money: IFact[], stamp: IFact[] } {
  const { snapshot } = sheet
  const party = [
    snapshot.trip.adults ? `взрослых: ${snapshot.trip.adults}` : '',
    snapshot.trip.children ? `детей: ${snapshot.trip.children}` : '',
  ].filter(Boolean).join(', ')

  return {
    trip: [
      { label: 'Направление', value: snapshot.trip.country || '—' },
      { label: 'Отель', value: snapshot.trip.hotel || '—' },
      { label: 'Даты', value: dates(snapshot.trip.check_in, snapshot.trip.return_date) || '—' },
      { label: 'Состав', value: party || '—' },
    ],
    services: snapshot.services.map(service => ({ label: service.kind, value: service.title, detail: dates(service.start, service.end) || undefined })),
    travellers: snapshot.travellers.map(traveller => ({
      label: travellerName(traveller),
      value: `Паспорт ${traveller.passport_number}, действует до ${day(traveller.passport_expires_at)}`,
      detail: `Дата рождения ${day(traveller.birth_date)}`,
    })),
    money: [
      { label: 'Итого', value: sums(sheet.totalUzs) },
      ...(snapshot.deposit_percent ? [{ label: `Аванс ${snapshot.deposit_percent}%`, value: sums(sheet.depositUzs) }] : []),
      ...(snapshot.balance_due ? [{ label: 'Остаток оплатить до', value: day(snapshot.balance_due) }] : []),
    ],
    stamp: [
      { label: 'Телефон подписанта', value: sheet.phone },
      ...(sheet.email ? [{ label: 'Email подписанта', value: sheet.email }] : []),
      { label: 'Дата и время', value: `${tashkentStamp(sheet.signedAt)} (Ташкент, UTC+5)` },
      { label: 'Код получен', value: CHANNELS[sheet.channel] ?? sheet.channel },
      { label: 'Сессия кода', value: sheet.otpSessionId, code: true },
      { label: 'Событие подписи', value: sheet.eventId, code: true },
      { label: 'Хэш заказа', value: sheet.snapshotHash, code: true },
    ],
  }
}

export function acceptanceText(sheet: IAcceptanceSheet): string {
  return `Клиент подтвердил, что ему исполнилось 18 лет, принял Публичную оферту ООО «TRIPME» (редакция ${sheet.offer.version}, SHA-256 ${sheet.offer.sha256.slice(0, 16)}…), `
    + `Политику конфиденциальности (редакция ${sheet.privacy.version}) и условия отмены этого заказа и отвечает за достоверность данных всех туристов.`
}

export function buildAcceptanceSheet(sheet: IAcceptanceSheet): Promise<Buffer> {
  let opened: IOpenDocument

  try {
    opened = openDocument(`${SHEET_TITLE} ${sheet.snapshot.order.ref}`)
  }
  catch (error) {
    return Promise.reject(error)
  }

  const { doc, done } = opened
  const rows = acceptanceSheetFacts(sheet)

  header(doc, sheet)

  heading(doc, 'Тур')
  facts(doc, rows.trip)

  if (rows.services.length) {
    heading(doc, 'Услуги')
    facts(doc, rows.services)
  }

  heading(doc, 'Туристы')
  facts(doc, rows.travellers)

  heading(doc, 'Стоимость')
  facts(doc, rows.money)

  heading(doc, 'Условия отмены')
  paragraph(doc, sheet.snapshot.cancellation_terms.trim())

  heading(doc, 'Акцепт')
  paragraph(doc, acceptanceText(sheet))

  heading(doc, 'Подписано простой электронной подписью')
  facts(doc, rows.stamp)

  hairline(doc, FOOTER_TOP)
  doc.fillColor(MUTED).font('body').fontSize(8.5).text(
    'Документ сформирован автоматически после ввода одноразового кода. Электронный документ приравнивается к документу на бумаге (ст. 15 Закона «Об электронной коммерции»).',
    MARGIN, FOOTER_TOP + 8, { width: CONTENT },
  )

  doc.end()

  return done
}
