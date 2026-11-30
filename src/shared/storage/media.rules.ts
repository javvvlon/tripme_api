/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export const MAX_FOLDER_DEPTH = 6

export interface IFolderNode {
  id: string
  parentId: string | null
}

export function descendantsOf(folders: IFolderNode[], id: string): Set<string> {
  const children = new Map<string, string[]>()

  for (const folder of folders) {
    if (!folder.parentId) continue

    children.set(folder.parentId, [...(children.get(folder.parentId) ?? []), folder.id])
  }

  const found = new Set<string>()
  const queue = [...(children.get(id) ?? [])]

  while (queue.length) {
    const next = queue.shift()!

    if (found.has(next) || next === id) continue

    found.add(next)
    queue.push(...(children.get(next) ?? []))
  }

  return found
}

export function depthOf(folders: IFolderNode[], id: string | null): number {
  const byId = new Map(folders.map(folder => [folder.id, folder]))
  const seen = new Set<string>()
  let depth = 0
  let current = id ? byId.get(id) : undefined

  while (current && !seen.has(current.id)) {
    seen.add(current.id)
    depth += 1
    current = current.parentId ? byId.get(current.parentId) : undefined
  }

  return depth
}

export function heightOf(folders: IFolderNode[], id: string): number {
  const children = folders.filter(folder => folder.parentId === id)

  if (!children.length) return 1

  return 1 + Math.max(...children.map(child => heightOf(folders.filter(folder => folder.id !== id), child.id)))
}

export function moveProblem(folders: IFolderNode[], id: string, parentId: string | null): string | null {
  if (!parentId) return null
  if (parentId === id) return 'A folder cannot go inside itself'
  if (!folders.some(folder => folder.id === parentId)) return 'Folder not found'
  if (descendantsOf(folders, id).has(parentId)) return 'A folder cannot go inside its own subfolder'
  if (depthOf(folders, parentId) + heightOf(folders, id) > MAX_FOLDER_DEPTH) return `Folders go at most ${MAX_FOLDER_DEPTH} levels deep`

  return null
}
