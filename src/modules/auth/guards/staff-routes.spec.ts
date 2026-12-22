import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const filesIn = (folder: string): string[] => readdirSync(folder).flatMap((name) => {
  const path = join(folder, name)

  return statSync(path).isDirectory() ? filesIn(path) : path.endsWith('.controller.ts') ? [path] : []
})

const PUBLIC_PAGES = 'ContentController'

const staffControllers = filesIn(join(process.cwd(), 'src/modules')).flatMap(path =>
  [...readFileSync(path, 'utf8').matchAll(/@Controller\('(cms[^']*)'\)\n([\s\S]*?)export class (\w+)/g)]
    .map(([, route, decorators, name]) => ({ route, decorators: decorators ?? '', name })))
  .filter(({ name }) => name !== PUBLIC_PAGES)

describe('staff controllers', () => {
  it('finds them', () => {
    expect(staffControllers.length).toBeGreaterThan(15)
  })

  it.each(staffControllers)('$route ($name) names a permission', ({ route, decorators }) => {
    expect(decorators).toContain('RolesGuard')

    if (route !== 'cms/points') expect(decorators).toMatch(/@Can\('/)
  })
})
