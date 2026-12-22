/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const LATIN1_ONLY = /^[\u0001-\u00ff]+$/
const ABOVE_ASCII = /[\u0080-\u00ff]/

const UPLOAD_NOTES = [
  /^(Загрузил\(а\) документ «)([^]+)(» к заказу ORD-\d{4}-\d+)$/,
  /^(ORD-\d{4}-\d+ buyurtmaga «)([^]+)(» hujjatini yukladi)$/,
  /^(Uploaded «)([^]+)(» to order ORD-\d{4}-\d+)$/,
]

export function repairedFileName(name: string): string | null {
  if (!LATIN1_ONLY.test(name) || !ABOVE_ASCII.test(name)) return null

  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Buffer.from(name, 'latin1'))
  }
  catch {
    return null
  }
}

export function repairedUploadNote(body: string): string | null {
  for (const note of UPLOAD_NOTES) {
    const [, before, name, after] = note.exec(body) ?? []
    const repaired = name ? repairedFileName(name) : null

    if (repaired) return `${before}${repaired}${after}`
  }

  return null
}
