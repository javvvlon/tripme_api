import { describe, expect, it } from 'vitest'
import { STAFF_ROLES } from '~/modules/auth/rules/access.rules'
import { UserRole } from '~/modules/auth/contracts/auth'
import { TasksService } from './tasks.service'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
describe('people a task can be given to', () => {
  const asked: Array<Record<string, any>> = []
  const users = {
    find: async (query: Record<string, any>) => {
      asked.push(query)

      return [
        { id: 'u-1', firstName: 'Aziza', lastName: 'Karimova', email: 'a@example.test', role: UserRole.Marketing },
        { id: 'u-2', firstName: '', lastName: '', email: 'b@example.test', role: UserRole.Agent },
      ]
    },
  }

  it('lists active staff with a name and a role and nothing else', async () => {
    const people = await new TasksService({} as never, {} as never, users as never).colleagues()

    expect(people).toEqual([
      { uuid: 'u-1', name: 'Aziza Karimova', role: UserRole.Marketing },
      { uuid: 'u-2', name: 'b@example.test', role: UserRole.Agent },
    ])
    expect(asked[0]!.where.role.value).toEqual(STAFF_ROLES)
    expect(STAFF_ROLES).not.toContain(UserRole.Client)
    expect(asked[0]!.where).toHaveProperty('archivedAt')
  })
})
