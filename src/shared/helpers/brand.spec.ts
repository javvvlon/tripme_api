import { describe, expect, it } from 'vitest'
import { withoutSupplier } from './brand'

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
