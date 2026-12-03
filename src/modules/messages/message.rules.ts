import { BadRequestException } from '@nestjs/common'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export enum AuthorRole {
  Client = 'client',
  Staff = 'staff',
  System = 'system',
}

export const MAX_MESSAGE_LENGTH = 2000

export const REPLY_WINDOW_MS = 5 * 60 * 1000

export type InboxSearch =
  | { kind: 'none' }
  | { kind: 'order' | 'lead', value: number }
  | { kind: 'digits' | 'text', value: string }

export function inboxSearch(raw: unknown): InboxSearch {
  const text = typeof raw === 'string' ? raw.trim().slice(0, 80) : ''

  if (!text) return { kind: 'none' }

  const ref = /^(ORD|LD)-?(?:\d{4}-)?0*(\d{1,9})$/i.exec(text)

  if (ref) return { kind: ref[1]!.toUpperCase() === 'ORD' ? 'order' : 'lead', value: Number(ref[2]) }

  const digits = text.replace(/[\s()+-]/g, '')

  if (/^\d{3,15}$/.test(digits)) return { kind: 'digits', value: digits }

  return { kind: 'text', value: text.replace(/[%_\\]/g, '') }
}

export function maskPhone(raw: string | null | undefined): string {
  const digits = (raw ?? '').replace(/\D/g, '')

  if (digits.length < 7) return ''

  const local = digits.startsWith('998') ? digits.slice(3) : digits
  const head = digits.startsWith('998') ? '+998 ' : '+'

  return `${head}${local.slice(0, 2)} ••• •• ${local.slice(-2)}`
}

export function messageBody(raw: unknown): string {
  const body = typeof raw === 'string' ? raw.replace(/\r\n/g, '\n').trim() : ''

  if (!body) throw new BadRequestException('A message cannot be empty')
  if (body.length > MAX_MESSAGE_LENGTH) throw new BadRequestException(`A message is at most ${MAX_MESSAGE_LENGTH} characters`)

  return body
}

export const unreadFor = (
  messages: Array<{ authorRole: string, createdAt: Date }>,
  reader: 'client' | 'staff',
  readAt: Date | null,
): number => messages.filter(message =>
  (reader === 'client' ? message.authorRole !== AuthorRole.Client : message.authorRole === AuthorRole.Client)
  && (!readAt || message.createdAt > readAt)).length
