import { describe, expect, it } from 'vitest'
import { HttpException } from '@nestjs/common'
import { localizedBody, TASK_ERRORS, taskError } from './tasks.errors'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
describe('task errors', () => {
  it('answers in Russian by default, with a code the site can translate', () => {
    const error = taskError('task_not_found')

    expect(error).toBeInstanceOf(HttpException)
    expect(error.getStatus()).toBe(404)
    expect(error.getResponse()).toEqual({ statusCode: 404, code: 'task_not_found', message: 'Задача не найдена' })
  })

  it('keeps the status each refusal had before', () => {
    expect(taskError('task_assign_forbidden').getStatus()).toBe(403)
    expect(taskError('task_comment_empty').getStatus()).toBe(400)
  })

  it('switches the text to the asked language', () => {
    const body = taskError('task_archived').getResponse() as object

    expect(localizedBody(body, 400, 'uz')).toMatchObject({ code: 'task_archived', message: 'Avval vazifani arxivdan tiklang' })
    expect(localizedBody(body, 400, 'en')).toMatchObject({ message: 'Restore the task before changing it' })
  })

  it('leaves other refusals as they are', () => {
    const other = { statusCode: 400, message: 'Validation failed (uuid is expected)', error: 'Bad Request' }

    expect(localizedBody(other, 400, 'uz')).toBe(other)
    expect(localizedBody('Plain', 418, 'en')).toEqual({ statusCode: 418, message: 'Plain' })
    expect(localizedBody({ code: 'toString', message: 'x' }, 400, 'en')).toEqual({ code: 'toString', message: 'x' })
  })

  it('has every text in all three languages, Uzbek with the glossary letters', () => {
    for (const { text } of Object.values(TASK_ERRORS)) {
      expect(text.ru && text.uz && text.en).toBeTruthy()
      expect(text.uz).not.toMatch(/[oOgG]['‘’`]/)
      expect(text.ru).not.toMatch(/[A-Za-z]{3}/)
    }
  })
})
