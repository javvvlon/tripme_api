import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { In, IsNull, Not, Repository } from 'typeorm'
import { UserEntity } from '~/modules/auth/entities'
import { STAFF_ROLES, can } from '~/modules/auth/rules/access.rules'
import type { IViewer } from '~/modules/leads/lead.access'
import { TaskEntity, TaskEventEntity } from './task.entities'
import { assertArchived } from '~/shared/helpers/archive'
import {
  TaskEventKind,
  TaskStatus,
  TASK_STATUSES,
  canAssignTo,
  canSeeTask,
  changesOf,
  commentOf,
  isOverdue,
  parentProblem,
  tashkentToday,
  taskKey,
} from './tasks.rules'
import type { ITaskChanges, ITaskInput } from './tasks.rules'
import { taskError } from './tasks.errors'

export interface IPerson {
  uuid: string
  name: string
}

export interface ITaskRef {
  uuid: string
  key: string
  title: string
}

export interface ISubtaskCount {
  total: number
  done: number
}

export interface ITaskPayload {
  uuid: string
  key: string
  title: string
  description: string
  status: string
  priority: string
  assignee: IPerson | null
  author: IPerson | null
  due_on: string | null
  labels: string[]
  parent: ITaskRef | null
  subtasks: ISubtaskCount
  overdue: boolean
  comments: number
  completed_at: string | null
  archived_at: string | null
  created_at: string
  updated_at: string
}

export interface ITaskEventPayload {
  uuid: string
  kind: string
  from: string | null
  to: string | null
  body: string
  actor: IPerson | null
  at: string
}

export interface ITaskQuery {
  q?: string
  status?: string
  assignee?: string
  mine?: string
  archived?: string
  top?: string
  parent?: string
}

export interface ITaskSummary {
  open: number
  overdue: number
  due_today: number
  review: number
}

const LIST_LIMIT = 500

const PRIORITY_ORDER = `array_position(array['urgent','high','medium','low']::text[], t.priority)`

const nameOf = (user: Pick<UserEntity, 'firstName' | 'lastName' | 'email'>): string =>
  [user.firstName, user.lastName].filter(Boolean).join(' ') || (user.email ?? '')

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Injectable()
export class TasksService {
  constructor(
    @InjectRepository(TaskEntity) private readonly tasks: Repository<TaskEntity>,
    @InjectRepository(TaskEventEntity) private readonly events: Repository<TaskEventEntity>,
    @InjectRepository(UserEntity) private readonly users: Repository<UserEntity>,
  ) {}

  statuses() {
    return { items: TASK_STATUSES }
  }

  async colleagues(): Promise<Array<{ uuid: string, name: string, role: string }>> {
    const rows = await this.users.find({
      where: { role: In(STAFF_ROLES), archivedAt: IsNull(), deletedAt: IsNull() },
      select: { id: true, firstName: true, lastName: true, email: true, role: true },
      order: { firstName: 'ASC', lastName: 'ASC' },
    })

    return rows.map(row => ({ uuid: row.id, name: [row.firstName, row.lastName].filter(Boolean).join(' ') || row.email || '—', role: row.role }))
  }

  async list(query: ITaskQuery, viewer: IViewer): Promise<ITaskPayload[]> {
    const builder = this.tasks.createQueryBuilder('t')

    builder.where(query.archived === '1' ? 't.archived_at is not null' : 't.archived_at is null')

    if (!can(viewer.role, 'tasks.all')) builder.andWhere('(t.assignee_id = :me or t.author_id = :me)', { me: viewer.id })
    if (query.mine === '1') builder.andWhere('t.assignee_id = :me', { me: viewer.id })
    if (query.status && TASK_STATUSES.includes(query.status)) builder.andWhere('t.status = :status', { status: query.status })

    if (query.top === '1') {
      builder.andWhere(
        `(t.parent_id is null or not exists (
          select 1 from tasks p where p.id = t.parent_id
            and ${query.archived === '1' ? 'p.archived_at is not null' : 'p.archived_at is null'}
            and (:everyone or p.assignee_id = :me or p.author_id = :me)
            ${query.mine === '1' ? 'and p.assignee_id = :me' : ''}
        ))`,
        { everyone: can(viewer.role, 'tasks.all'), me: viewer.id },
      )
    }
    if (query.parent && /^[0-9a-f-]{36}$/i.test(query.parent)) builder.andWhere('t.parent_id = :parent', { parent: query.parent })

    if (query.assignee === 'none') builder.andWhere('t.assignee_id is null')
    else if (query.assignee) builder.andWhere('t.assignee_id = :assignee', { assignee: query.assignee })

    const q = query.q?.trim()

    if (q) {
      const number = /^(?:tm-?)?(\d+)$/i.exec(q)?.[1]

      builder.andWhere(
        number ? '(t.task_no = :number or t.title ilike :q)' : '(t.title ilike :q or t.description ilike :q)',
        { number, q: `%${q.replace(/[%_]/g, '')}%` },
      )
    }

    const rows = await builder
      .orderBy(PRIORITY_ORDER, 'ASC')
      .addOrderBy('t.due_on', 'ASC', 'NULLS LAST')
      .addOrderBy('t.updated_at', 'DESC')
      .limit(LIST_LIMIT)
      .getMany()

    return this.payloads(rows)
  }

  async summary(viewer: IViewer): Promise<ITaskSummary> {
    const today = tashkentToday()
    const [row] = await this.tasks.query(
      `select
         count(*) filter (where status <> 'done')::int as open,
         count(*) filter (where status <> 'done' and due_on < $2)::int as overdue,
         count(*) filter (where status <> 'done' and due_on = $2)::int as due_today,
         count(*) filter (where status = 'review')::int as review
       from tasks t where t.assignee_id = $1 and t.archived_at is null
         and (t.parent_id is null or not exists (
           select 1 from tasks p where p.id = t.parent_id and p.archived_at is null and p.assignee_id = $1
         ))`,
      [viewer.id, today],
    )

    return { open: row?.open ?? 0, overdue: row?.overdue ?? 0, due_today: row?.due_today ?? 0, review: row?.review ?? 0 }
  }

  async one(id: string, viewer: IViewer): Promise<ITaskPayload & { children: ITaskPayload[], events: ITaskEventPayload[] }> {
    const task = await this.visible(id, viewer)
    const [payload] = await this.payloads([task])
    const childRows = await this.tasks.find({ where: { parentId: task.id, archivedAt: IsNull() }, order: { taskNo: 'ASC' } })
    const children = await this.payloads(childRows.filter(child => canSeeTask(viewer, child)))
    const events = await this.events.find({ where: { taskId: task.id }, order: { createdAt: 'ASC' } })
    const people = await this.people(events.map(event => event.actorId))

    return {
      ...payload!,
      children,
      events: events.map(event => ({
        uuid: event.id,
        kind: event.kind,
        from: event.fromValue,
        to: event.toValue,
        body: event.body,
        actor: event.actorId ? people.get(event.actorId) ?? null : null,
        at: event.createdAt.toISOString(),
      })),
    }
  }

  async create(input: ITaskInput, viewer: IViewer): Promise<ITaskPayload> {
    const changes = changesOf(input ?? {}, true)
    const assigneeId = changes.assigneeId === undefined ? viewer.id : changes.assigneeId

    await this.checkAssignee(viewer, assigneeId)

    if (changes.parentId) await this.checkParent(null, changes.parentId, viewer)

    const status = changes.status ?? TaskStatus.Todo
    const task = await this.tasks.save(this.tasks.create({
      title: changes.title!,
      description: changes.description ?? '',
      status,
      priority: changes.priority ?? 'medium',
      assigneeId,
      authorId: viewer.id,
      dueOn: changes.dueOn ?? null,
      labels: changes.labels ?? [],
      parentId: changes.parentId ?? null,
      completedAt: status === TaskStatus.Done ? new Date() : null,
    }))

    await this.record(task.id, TaskEventKind.Created, { to: status, actorId: viewer.id })

    const [payload] = await this.payloads([task])

    return payload!
  }

  async update(id: string, input: ITaskInput, viewer: IViewer): Promise<ITaskPayload> {
    const task = await this.visible(id, viewer)

    if (task.archivedAt) throw taskError('task_archived')

    const changes = changesOf(input ?? {}, false)

    if (changes.assigneeId !== undefined && changes.assigneeId !== task.assigneeId) await this.checkAssignee(viewer, changes.assigneeId)

    const parentChanged = changes.parentId !== undefined && changes.parentId !== task.parentId

    if (parentChanged && changes.parentId) await this.checkParent(task.id, changes.parentId, viewer)

    const log = this.diff(task, changes)

    if (parentChanged) {
      const keys = await this.keysOf([task.parentId, changes.parentId ?? null])

      log.push({ kind: TaskEventKind.Parent, from: task.parentId ? keys.get(task.parentId) ?? null : null, to: changes.parentId ? keys.get(changes.parentId) ?? null : null })
    }

    Object.assign(task, {
      ...(changes.title !== undefined ? { title: changes.title } : {}),
      ...(changes.description !== undefined ? { description: changes.description } : {}),
      ...(changes.priority !== undefined ? { priority: changes.priority } : {}),
      ...(changes.assigneeId !== undefined ? { assigneeId: changes.assigneeId } : {}),
      ...(changes.dueOn !== undefined ? { dueOn: changes.dueOn } : {}),
      ...(changes.labels !== undefined ? { labels: changes.labels } : {}),
      ...(parentChanged ? { parentId: changes.parentId ?? null } : {}),
    })

    if (changes.status !== undefined && changes.status !== task.status) {
      task.completedAt = changes.status === TaskStatus.Done ? new Date() : null
      task.status = changes.status
    }

    task.updatedAt = new Date()

    await this.tasks.save(task)

    for (const entry of log) await this.record(task.id, entry.kind, { from: entry.from, to: entry.to, actorId: viewer.id })

    const [payload] = await this.payloads([task])

    return payload!
  }

  async comment(id: string, body: unknown, viewer: IViewer): Promise<ITaskEventPayload> {
    const task = await this.visible(id, viewer)
    const text = commentOf(body)
    const event = await this.record(task.id, TaskEventKind.Comment, { body: text, actorId: viewer.id })

    await this.tasks.update({ id: task.id }, { updatedAt: new Date() })

    const people = await this.people([viewer.id])

    return {
      uuid: event.id,
      kind: event.kind,
      from: null,
      to: null,
      body: event.body,
      actor: people.get(viewer.id) ?? null,
      at: event.createdAt.toISOString(),
    }
  }

  async archive(id: string, viewer: IViewer): Promise<ITaskPayload> {
    return this.toggleArchive(id, viewer, true)
  }

  async restore(id: string, viewer: IViewer): Promise<ITaskPayload> {
    return this.toggleArchive(id, viewer, false)
  }

  async remove(id: string, viewer: IViewer): Promise<void> {
    const task = await this.visible(id, viewer)

    assertArchived(task.archivedAt)

    const children = await this.tasks.find({ where: { parentId: task.id, archivedAt: Not(IsNull()) }, select: { id: true } })
    const ids = [task.id, ...children.map(child => child.id)]

    await this.tasks.manager.transaction(async (manager) => {
      await manager.delete(TaskEventEntity, { taskId: In(ids) })
      await manager.delete(TaskEntity, { id: In(ids) })
    })
  }

  private async toggleArchive(id: string, viewer: IViewer, archived: boolean): Promise<ITaskPayload> {
    const task = await this.visible(id, viewer)

    if (Boolean(task.archivedAt) === archived) {
      const [same] = await this.payloads([task])

      return same!
    }

    const now = new Date()
    const children = await this.tasks.find({
      where: archived ? { parentId: task.id, archivedAt: IsNull() } : { parentId: task.id, archivedAt: task.archivedAt! },
    })

    task.archivedAt = archived ? now : null
    task.updatedAt = now

    await this.tasks.save(task)
    await this.record(task.id, archived ? TaskEventKind.Archived : TaskEventKind.Restored, { actorId: viewer.id })

    for (const child of children) {
      child.archivedAt = archived ? now : null
      child.updatedAt = now

      await this.tasks.save(child)
      await this.record(child.id, archived ? TaskEventKind.Archived : TaskEventKind.Restored, { actorId: viewer.id })
    }

    const [payload] = await this.payloads([task])

    return payload!
  }

  private diff(task: TaskEntity, changes: ITaskChanges): Array<{ kind: TaskEventKind, from: string | null, to: string | null }> {
    const out: Array<{ kind: TaskEventKind, from: string | null, to: string | null }> = []

    if (changes.status !== undefined && changes.status !== task.status) out.push({ kind: TaskEventKind.Status, from: task.status, to: changes.status })
    if (changes.assigneeId !== undefined && changes.assigneeId !== task.assigneeId) out.push({ kind: TaskEventKind.Assigned, from: task.assigneeId, to: changes.assigneeId })
    if (changes.priority !== undefined && changes.priority !== task.priority) out.push({ kind: TaskEventKind.Priority, from: task.priority, to: changes.priority })
    if (changes.dueOn !== undefined && changes.dueOn !== task.dueOn) out.push({ kind: TaskEventKind.Due, from: task.dueOn, to: changes.dueOn })
    if (changes.title !== undefined && changes.title !== task.title) out.push({ kind: TaskEventKind.Title, from: task.title, to: changes.title })

    return out
  }

  private async checkAssignee(viewer: IViewer, assigneeId: string | null): Promise<void> {
    if (!canAssignTo(viewer, assigneeId)) throw taskError('task_assign_forbidden')

    if (!assigneeId) return

    const user = await this.users.findOne({ where: { id: assigneeId }, select: { id: true, role: true, archivedAt: true } })

    if (!user || !STAFF_ROLES.includes(user.role) || user.archivedAt) throw taskError('task_assignee_inactive')
  }

  private async checkParent(taskId: string | null, parentId: string, viewer: IViewer): Promise<void> {
    const parent = await this.tasks.findOne({ where: { id: parentId } })
    const hasChildren = taskId ? (await this.tasks.count({ where: { parentId: taskId } })) > 0 : false
    const problem = parentProblem(taskId, parent && canSeeTask(viewer, parent) ? parent : null, hasChildren)

    if (problem) throw taskError(problem)
  }

  private async keysOf(ids: Array<string | null>): Promise<Map<string, string>> {
    const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))]

    if (!wanted.length) return new Map()

    const rows = await this.tasks.find({ where: { id: In(wanted) }, select: { id: true, taskNo: true } })

    return new Map(rows.map(row => [row.id, taskKey(row.taskNo)]))
  }

  private async visible(id: string, viewer: IViewer): Promise<TaskEntity> {
    const task = /^[0-9a-f-]{36}$/i.test(id) ? await this.tasks.findOne({ where: { id } }) : null

    if (!task || !canSeeTask(viewer, task)) throw taskError('task_not_found')

    return task
  }

  private async record(
    taskId: string,
    kind: TaskEventKind,
    change: { from?: string | null, to?: string | null, body?: string, actorId: string | null },
  ): Promise<TaskEventEntity> {
    return this.events.save(this.events.create({
      taskId,
      kind,
      fromValue: change.from ?? null,
      toValue: change.to ?? null,
      body: change.body ?? '',
      actorId: change.actorId,
    }))
  }

  private async people(ids: Array<string | null>): Promise<Map<string, IPerson>> {
    const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))]

    if (!wanted.length) return new Map()

    const rows = await this.users.find({ where: { id: In(wanted) }, select: { id: true, firstName: true, lastName: true, email: true } })

    return new Map(rows.map(row => [row.id, { uuid: row.id, name: nameOf(row) }]))
  }

  private async payloads(rows: TaskEntity[]): Promise<ITaskPayload[]> {
    if (!rows.length) return []

    const people = await this.people(rows.flatMap(row => [row.assigneeId, row.authorId]))
    const counts: Array<{ task_id: string, n: number }> = await this.events.query(
      `select task_id, count(*)::int as n from task_events where kind = 'comment' and task_id = any($1) group by task_id`,
      [rows.map(row => row.id)],
    )
    const commentCount = new Map(counts.map(row => [row.task_id, row.n]))
    const subtaskRows: Array<{ parent_id: string, total: number, done: number }> = await this.tasks.query(
      `select parent_id, count(*)::int as total, count(*) filter (where status = 'done')::int as done
         from tasks where parent_id = any($1) and archived_at is null group by parent_id`,
      [rows.map(row => row.id)],
    )
    const subtasks = new Map(subtaskRows.map(row => [row.parent_id, { total: row.total, done: row.done }]))
    const parentIds = [...new Set(rows.map(row => row.parentId).filter((id): id is string => Boolean(id)))]
    const parentRows = parentIds.length
      ? await this.tasks.find({ where: { id: In(parentIds) }, select: { id: true, taskNo: true, title: true } })
      : []
    const parents = new Map(parentRows.map(row => [row.id, { uuid: row.id, key: taskKey(row.taskNo), title: row.title }]))
    const today = tashkentToday()

    return rows.map(row => ({
      uuid: row.id,
      key: taskKey(row.taskNo),
      title: row.title,
      description: row.description,
      status: row.status,
      priority: row.priority,
      assignee: row.assigneeId ? people.get(row.assigneeId) ?? null : null,
      author: people.get(row.authorId) ?? null,
      due_on: row.dueOn,
      labels: row.labels ?? [],
      parent: row.parentId ? parents.get(row.parentId) ?? null : null,
      subtasks: subtasks.get(row.id) ?? { total: 0, done: 0 },
      overdue: isOverdue(row.dueOn, row.status, today),
      comments: commentCount.get(row.id) ?? 0,
      completed_at: row.completedAt?.toISOString() ?? null,
      archived_at: row.archivedAt?.toISOString() ?? null,
      created_at: row.createdAt.toISOString(),
      updated_at: row.updatedAt.toISOString(),
    }))
  }
}
