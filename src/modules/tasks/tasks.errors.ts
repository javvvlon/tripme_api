import { Catch, HttpException, HttpStatus } from '@nestjs/common'
import type { ArgumentsHost, ExceptionFilter } from '@nestjs/common'
import type { Request, Response } from 'express'
import { requestLocale } from '~/modules/auth/rules/sms-only.rules'
import type { AuthLocale } from '~/modules/auth/rules/sms-only.rules'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
interface ITaskErrorSpec {
  status: HttpStatus
  text: Record<AuthLocale, string>
}

const refusal = (ru: string, uz: string, en: string, status = HttpStatus.BAD_REQUEST): ITaskErrorSpec =>
  ({ status, text: { ru, uz, en } })

export const TASK_ERRORS = {
  task_title_required: refusal('Напишите, что нужно сделать', 'Nima qilish kerakligini yozing', 'Write what needs to be done'),
  task_status_unknown: refusal('Такого статуса задачи нет', 'Bunday vazifa holati yoʻq', 'Unknown status'),
  task_priority_unknown: refusal('Такого приоритета нет', 'Bunday muhimlik darajasi yoʻq', 'Unknown priority'),
  task_due_format: refusal('Укажите срок в формате 2026-10-31', 'Muddatni 2026-10-31 koʻrinishida kiriting', 'The due date must look like 2026-10-31'),
  task_parent_missing: refusal('Родительская задача не найдена', 'Asosiy vazifa topilmadi', 'Parent task not found'),
  task_parent_self: refusal('Задача не может быть подзадачей самой себя', 'Vazifa oʻzining kichik vazifasi boʻla olmaydi', 'A task cannot be its own parent'),
  task_parent_nested: refusal('У подзадачи не может быть своих подзадач', 'Kichik vazifaning oʻz kichik vazifalari boʻlmaydi', 'A subtask cannot have subtasks of its own'),
  task_parent_archived: refusal('Сначала восстановите родительскую задачу', 'Avval asosiy vazifani tiklang', 'Restore the parent task first'),
  task_has_subtasks: refusal('Задача с подзадачами не может стать подзадачей', 'Kichik vazifalari bor vazifa kichik vazifa boʻla olmaydi', 'A task with subtasks cannot become a subtask'),
  task_comment_empty: refusal('Комментарий пустой', 'Izoh boʻsh', 'The comment is empty'),
  task_archived: refusal('Сначала восстановите задачу из архива', 'Avval vazifani arxivdan tiklang', 'Restore the task before changing it'),
  task_assign_forbidden: refusal('Назначить задачу другому сотруднику может только руководитель', 'Vazifani boshqa xodimga faqat rahbar biriktira oladi', 'Only a manager can give a task to someone else', HttpStatus.FORBIDDEN),
  task_assignee_inactive: refusal('Выберите действующего сотрудника', 'Faol xodimni tanlang', 'Choose an active team member'),
  task_not_found: refusal('Задача не найдена', 'Vazifa topilmadi', 'Task not found', HttpStatus.NOT_FOUND),
} satisfies Record<string, ITaskErrorSpec>

export type TaskErrorCode = keyof typeof TASK_ERRORS

const isTaskCode = (value: unknown): value is TaskErrorCode =>
  typeof value === 'string' && Object.prototype.hasOwnProperty.call(TASK_ERRORS, value)

export function taskError(code: TaskErrorCode, locale: AuthLocale = 'ru'): HttpException {
  const { status, text } = TASK_ERRORS[code]

  return new HttpException({ statusCode: status, code, message: text[locale] }, status)
}

export function localizedBody(body: string | object, status: number, locale: AuthLocale): object {
  if (typeof body === 'string') return { statusCode: status, message: body }

  const code = (body as { code?: unknown }).code

  return isTaskCode(code) ? { ...body, message: TASK_ERRORS[code].text[locale] } : body
}

@Catch(HttpException)
export class TaskErrorFilter implements ExceptionFilter {
  catch(exception: HttpException, host: ArgumentsHost): void {
    const http = host.switchToHttp()
    const status = exception.getStatus()
    const locale = requestLocale(undefined, http.getRequest<Request>().headers['accept-language'])

    http.getResponse<Response>().status(status).json(localizedBody(exception.getResponse(), status, locale))
  }
}
