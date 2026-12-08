/**
 * Uzbek writing rules from the glossary TRIPME-KNB-GLS-001.
 *
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const OKINA = 'ʻ'

/** ', ‘, ’, ʼ or ` after o / g and before a letter, but not an English possessive like «King's». */
const O_G_APOSTROPHE = /([oOgG])['‘’ʼ`](?=\p{L})(?!s\b)/gu

/** oʻ and gʻ with the modifier letter ʻ (U+02BB), whatever apostrophe the text came with. */
export function uzLetters(text: string): string {
  return text.replace(O_G_APOSTROPHE, `$1${OKINA}`)
}

/** One line for prompts that write Uzbek. */
export const UZBEK_WRITING = 'Uzbek follows the TripMe glossary (KNB-GLS-001): Latin script; write oʻ and gʻ with ʻ (U+02BB), never \' or ‘; «hisob» (or «shaxsiy kabinet» for the cabinet), never «akkaunt»; travellers are «sayyohlar»; «Mening safarlarim» for My trips; the currency is «soʻm».'
