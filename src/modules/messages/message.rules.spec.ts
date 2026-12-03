import { describe, expect, it } from 'vitest'
import { AuthorRole, inboxSearch, maskPhone, messageBody, unreadFor } from './message.rules'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
describe('messages', () => {
  it('keeps the text, trims the edges and refuses empty or huge ones', () => {
    expect(messageBody('  Здравствуйте!\r\nКогда вылет?  ')).toBe('Здравствуйте!\nКогда вылет?')
    expect(() => messageBody('   ')).toThrow('empty')
    expect(() => messageBody('x'.repeat(2001))).toThrow('2000')
  })

  it('counts what the other side wrote since the reader last looked', () => {
    const at = (minutes: number) => new Date(Date.UTC(2026, 9, 9, 10, minutes))
    const thread = [
      { authorRole: AuthorRole.Client, createdAt: at(1) },
      { authorRole: AuthorRole.Staff, createdAt: at(2) },
      { authorRole: AuthorRole.System, createdAt: at(3) },
      { authorRole: AuthorRole.Client, createdAt: at(4) },
    ]

    expect(unreadFor(thread, 'client', null)).toBe(2)
    expect(unreadFor(thread, 'client', at(2))).toBe(1)
    expect(unreadFor(thread, 'staff', at(1))).toBe(1)
    expect(unreadFor(thread, 'staff', at(5))).toBe(0)
  })
})

describe('inbox helpers', () => {
  it('shows only the operator code and the last two digits of a phone', () => {
    expect(maskPhone('+998 90 123 45 47')).toBe('+998 90 ••• •• 47')
    expect(maskPhone('998931234508')).toBe('+998 93 ••• •• 08')
    expect(maskPhone('')).toBe('')
    expect(maskPhone('12')).toBe('')
  })

  it('reads order and lead references, phone digits and names from the search box', () => {
    expect(inboxSearch('ORD-2026-0042')).toEqual({ kind: 'order', value: 42 })
    expect(inboxSearch('ord42')).toEqual({ kind: 'order', value: 42 })
    expect(inboxSearch('LD-2026-0118')).toEqual({ kind: 'lead', value: 118 })
    expect(inboxSearch('+998 (90) 123-45-47')).toEqual({ kind: 'digits', value: '998901234547' })
    expect(inboxSearch('4547')).toEqual({ kind: 'digits', value: '4547' })
    expect(inboxSearch('  Дилноза  ')).toEqual({ kind: 'text', value: 'Дилноза' })
    expect(inboxSearch('50%_off')).toEqual({ kind: 'text', value: '50off' })
    expect(inboxSearch('')).toEqual({ kind: 'none' })
    expect(inboxSearch(undefined)).toEqual({ kind: 'none' })
  })
})
