import { describe, expect, it } from 'vitest'
import { repairedFileName, repairedUploadNote } from './file-name'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const garbled = (name: string): string => Buffer.from(name, 'utf8').toString('latin1')

describe('repairedFileName', () => {
  it.each(['Паспорт РАХИМОВ — копия.pdf', 'Toʻlov cheki.pdf', 'résumé.pdf', 'Чек 😀.png', '护照.jpg'])('restores %s', name => {
    expect(repairedFileName(garbled(name))).toBe(name)
  })

  it.each([
    ['plain ASCII', 'passport.pdf'],
    ['an already readable Cyrillic name', 'Паспорт.pdf'],
    ['a readable name with an accent', 'café.pdf'],
    ['a readable Uzbek name', 'Toʻlov.pdf'],
    ['a name we generate', 'Счёт-1027.pdf'],
    ['a name cut in the middle of a letter', garbled('Паспорт').slice(0, -1)],
    ['a garbled part next to a readable one', `${garbled('Паспорт')} копия.pdf`],
    ['an empty name', ''],
  ])('leaves %s alone', (_, name) => {
    expect(repairedFileName(name)).toBeNull()
  })

  it('does not change a name twice', () => {
    expect(repairedFileName(repairedFileName(garbled('Паспорт.pdf'))!)).toBeNull()
  })
})

describe('repairedUploadNote', () => {
  const note = (name: string): string[] => [
    `Загрузил(а) документ «${name}» к заказу ORD-2026-1024`,
    `ORD-2026-1024 buyurtmaga «${name}» hujjatini yukladi`,
    `Uploaded «${name}» to order ORD-2026-1024`,
  ]

  it('restores the name in every language and keeps the sentence', () => {
    expect(note(garbled('Паспорт «РАХИМОВ».pdf')).map(repairedUploadNote)).toEqual(note('Паспорт «РАХИМОВ».pdf'))
  })

  it('leaves readable notes and other messages alone', () => {
    for (const body of [...note('Паспорт.pdf'), ...note('passport.pdf'), garbled('Паспорт'), `Смотрите «${garbled('Паспорт')}»`, `${note(garbled('Паспорт'))[0]} и ещё`]) {
      expect(repairedUploadNote(body)).toBeNull()
    }
  })
})
