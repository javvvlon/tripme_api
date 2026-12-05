import type { IHotelBrief } from './hotel.contracts'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
interface IDirectory {
  links: Map<string, string>
  briefs: Map<string, IHotelBrief>
}

let directory: IDirectory = { links: new Map(), briefs: new Map() }

export const linkKey = (operator: string, code: string): string => `${operator}:${code}`

export function setDirectory(links: Map<string, string>, briefs: Map<string, IHotelBrief>): void {
  directory = { links, briefs }
}

export function briefFor(operator: string | undefined, code: string | undefined): IHotelBrief | null {
  if (!operator || !code) return null

  const id = directory.links.get(linkKey(operator, code))

  return id ? directory.briefs.get(id) ?? null : null
}

export function directorySize(): { links: number, hotels: number } {
  return { links: directory.links.size, hotels: directory.briefs.size }
}
