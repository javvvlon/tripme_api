import { describe, expect, it } from 'vitest'
import { findSupplierMention, withoutSupplier } from './brand'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
describe('withoutSupplier', () => {
  it('keeps text that does not name the supplier', () => {
    expect(withoutSupplier('Radisson Blu Resort Phu Quoc 5*', ['FUN&SUN Asia'])).toBe('Radisson Blu Resort Phu Quoc 5*')
  })

  it('removes the supplier name and the punctuation it leaves behind', () => {
    expect(withoutSupplier('Radisson Blu Resort Phu Quoc 5* (FUN&SUN Asia)', ['FUN&SUN Asia'])).toBe('Radisson Blu Resort Phu Quoc 5*')
    expect(withoutSupplier('Ваучер · Selfie Travel', ['Selfie Travel'])).toBe('Ваучер')
    expect(withoutSupplier('iTour / Авиабилеты', ['iTour'])).toBe('Авиабилеты')
    expect(withoutSupplier('Тур kompas tour: Турция', ['Kompas Tour'])).toBe('Тур: Турция')
  })

  it('matches whole names only', () => {
    expect(withoutSupplier('Prestige Hotel Antalya', ['Prest'])).toBe('Prestige Hotel Antalya')
    expect(withoutSupplier('Crystal Bayview Resort', ['Crystal Bay'])).toBe('Crystal Bayview Resort')
  })

  it('ignores blank and very short names', () => {
    expect(withoutSupplier('Hotel AB', ['', null, undefined, 'AB'])).toBe('Hotel AB')
  })

  it('leaves nothing when the text was only the supplier name', () => {
    expect(withoutSupplier('Kazunion', ['Kazunion'])).toBe('')
  })
})

describe('findSupplierMention', () => {
  const terms = ['Kompas Tour', 'kompastour', 'EasyBooking', 'Easy Booking', 'Prestige', 'Crystal Bay', '305123456']

  it('finds an operator named in any spacing, case or punctuation', () => {
    expect(findSupplierMention('Бронь подтвердили у Kompas Tour, ваучер завтра', terms)).toBe('Kompas Tour')
    expect(findSupplierMention('бронь в kompas-tour готова', terms)).toBe('kompas-tour')
    expect(findSupplierMention('Через EASYBOOKING дешевле', terms)).toBe('EASYBOOKING')
    expect(findSupplierMention('у easy booking нет мест', terms)).toBe('easy booking')
  })

  it('finds the operator\'s tax number but not a shorter or longer digit run', () => {
    expect(findSupplierMention('ИНН 305123456, счёт приложен', terms)).toBe('305123456')
    expect(findSupplierMention('номер 3051234567', terms)).toBeNull()
  })

  it('lets a hotel that shares a name with an operator through', () => {
    expect(findSupplierMention('Предлагаю Prestige Hotel Bodrum, 5 звёзд', terms)).toBeNull()
    expect(findSupplierMention('Отель Crystal Bay на первой линии', terms)).toBeNull()
    expect(findSupplierMention('Это предложение от Prestige', terms)).toBe('Prestige')
  })

  it('ignores words that only contain an operator name', () => {
    expect(findSupplierMention('Компасы и Tourism Board тут ни при чём', terms)).toBeNull()
    expect(findSupplierMention('Easybookings', terms)).toBeNull()
  })
})
