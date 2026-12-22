import { ConflictException, ForbiddenException } from '@nestjs/common'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export const publishForbidden = (): ForbiddenException =>
  new ForbiddenException({ statusCode: 403, code: 'publish_forbidden', message: 'Only an administrator or the marketing director can change what is live on the site' })

export const scanForbidden = (): ForbiddenException =>
  new ForbiddenException({ statusCode: 403, code: 'scan_forbidden', message: 'Only the manager of this order, operations and administrators can open client documents' })

export const aiForbidden = (): ForbiddenException =>
  new ForbiddenException({ statusCode: 403, code: 'ai_forbidden', message: 'Your role does not include this kind of task for TripMe AI' })

export const openWork = (leads: number, orders: number): ConflictException =>
  new ConflictException({ statusCode: 409, code: 'open_work', leads, orders, message: 'Hand over the open leads and orders first' })
