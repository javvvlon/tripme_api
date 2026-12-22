/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export function maskEmail(raw: string | null | undefined): string {
  const value = (raw ?? '').trim()
  const at = value.lastIndexOf('@')

  if (at < 1 || at === value.length - 1) return ''

  return `${[...value][0]}•••@${value.slice(at + 1)}`
}
