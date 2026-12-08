import { describe, expect, it } from 'vitest'
import { uzLetters } from './uzbek'


describe('uzLetters', () => {
  it('turns every apostrophe after o and g into ʻ', () => {
    expect(uzLetters("bo'yicha to‘lov so’m Og'ir")).toBe('boʻyicha toʻlov soʻm Ogʻir')
  })

  it('leaves the tutuq belgisi and English apostrophes alone', () => {
    expect(uzLetters("ma'lumot san’at TripMe’ga King's")).toBe("ma'lumot san’at TripMe’ga King's")
  })

  it('does not touch a quote that closes a word', () => {
    expect(uzLetters("'Go' tugmasi")).toBe("'Go' tugmasi")
  })
})
