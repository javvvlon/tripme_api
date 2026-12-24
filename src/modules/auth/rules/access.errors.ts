import { ConflictException, ForbiddenException } from '@nestjs/common'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export const publishForbidden = (): ForbiddenException =>
  new ForbiddenException({ statusCode: 403, code: 'publish_forbidden', message: 'You do not have the right to change what is live on the site' })

export const scanForbidden = (): ForbiddenException =>
  new ForbiddenException({ statusCode: 403, code: 'scan_forbidden', message: 'You do not have the right to open the client documents of this order' })

export const aiForbidden = (): ForbiddenException =>
  new ForbiddenException({ statusCode: 403, code: 'ai_forbidden', message: 'Your role does not include this kind of task for TripMe AI' })

export const extrasForbidden = (): ForbiddenException =>
  new ForbiddenException({ statusCode: 403, code: 'extras_forbidden', message: 'Only an administrator can change extra rights' })

export const openWork = (leads: number, orders: number): ConflictException =>
  new ConflictException({ statusCode: 409, code: 'open_work', leads, orders, message: 'Hand over the open leads and orders first' })
