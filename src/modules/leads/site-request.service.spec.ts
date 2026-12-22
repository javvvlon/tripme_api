import { beforeEach, describe, expect, it, vi } from 'vitest'
import { HttpException } from '@nestjs/common'
import { UserRole } from '~/modules/auth/contracts/auth'
import type { IAccessTokenClaims } from '~/modules/auth/contracts/auth'
import { ContactService } from '~/modules/contact/contact.service'
import { LeadSource } from './lead.entity'
import { SiteRequestService } from './site-request.service'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const TOKENS = { access_token: 'access', refresh_token: 'refresh', is_new: true }
const GUEST = { context: {}, ip: '10.0.0.1' }
const FORM = { first_name: ' Азиза ', last_name: 'Каримова', phone: '90 000 12 34', consent: true, comment: 'Море' }

const as = (role: UserRole) => ({ ...GUEST, claims: { sub: 'u1', role } as IAccessTokenClaims })

const submit = vi.fn()
const verifyGuest = vi.fn()

let account: Record<string, unknown> | null
let service: SiteRequestService

async function refusal(promise: Promise<unknown>): Promise<{ status: number, code?: unknown }> {
  try {
    await promise
  }
  catch (error) {
    if (!(error instanceof HttpException)) throw error

    const body = error.getResponse()

    return { status: error.getStatus(), code: typeof body === 'object' ? (body as { code?: unknown }).code : undefined }
  }

  throw new Error('expected a refusal')
}

beforeEach(() => {
  submit.mockReset().mockResolvedValue({ uuid: 'l1', order_id: 7 })
  verifyGuest.mockReset().mockResolvedValue({ userId: 'u5', tokens: TOKENS })
  account = { phoneNumber: '+998901112233', phoneVerified: true }
  service = new SiteRequestService(
    { submit } as never,
    { verifyGuest } as never,
    { findById: async () => (account ? { get: (key: string) => account?.[key] } : null) } as never,
  )
})

describe('a request from a guest', () => {
  it('asks for the code from the SMS and creates nothing', async () => {
    expect(await refusal(service.submit(FORM, GUEST))).toEqual({ status: 400, code: 'phone_code_required' })
    expect(await refusal(service.submit({ ...FORM, code: '  ' }, GUEST))).toEqual({ status: 400, code: 'phone_code_required' })
    expect(await refusal(service.submit({ ...FORM, code: 123456 }, GUEST))).toEqual({ status: 400, code: 'phone_code_required' })
    expect(submit).not.toHaveBeenCalled()
    expect(verifyGuest).not.toHaveBeenCalled()
  })

  it('checks the form before it spends the code', async () => {
    expect((await refusal(service.submit({ ...FORM, first_name: '', code: '123456' }, GUEST))).status).toBe(400)
    expect((await refusal(service.submit({ ...FORM, consent: false, code: '123456' }, GUEST))).status).toBe(400)
    expect((await refusal(service.submit(null, GUEST))).status).toBe(400)
    expect(await refusal(service.submit({ ...FORM, phone: '+7 900 000 00 00', code: '123456' }, GUEST))).toEqual({ status: 400, code: 'phone_not_uz' })
    expect(verifyGuest).not.toHaveBeenCalled()
  })

  it('links the request to the confirmed client and signs them in', async () => {
    const receipt = await service.submit({ ...FORM, code: ' 123456 ' }, GUEST)

    expect(verifyGuest).toHaveBeenCalledWith(
      { phone: '+998900001234', code: '123456', consent: true, firstName: 'Азиза', lastName: 'Каримова' },
      GUEST.context,
      GUEST.ip,
    )
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({ phone: '+998900001234', comment: 'Море' }), LeadSource.Site, 'u5', null, true)
    expect(receipt).toEqual({ uuid: 'l1', order_id: 7, session: TOKENS })
  })

  it('creates nothing when the code is refused', async () => {
    verifyGuest.mockRejectedValue(new HttpException({ code: 'invalid_code' }, 400))

    expect(await refusal(service.submit({ ...FORM, code: '000000' }, GUEST))).toEqual({ status: 400, code: 'invalid_code' })
    expect(submit).not.toHaveBeenCalled()
  })
})

describe('a request from a signed-in person', () => {
  it('needs no code from a client and takes the confirmed number, not the typed one', async () => {
    const receipt = await service.submit({ ...FORM, phone: '+998 99 999 99 99', consent: undefined }, as(UserRole.Client))

    expect(submit).toHaveBeenCalledWith(expect.objectContaining({ phone: '+998901112233' }), LeadSource.Site, 'u1', null, true)
    expect(receipt).toEqual({ uuid: 'l1', order_id: 7 })
    expect(verifyGuest).not.toHaveBeenCalled()
  })

  it('asks a client to confirm the number first', async () => {
    account = { phoneNumber: '+998901112233', phoneVerified: false }

    expect(await refusal(service.submit(FORM, as(UserRole.Client)))).toEqual({ status: 409, code: 'phone_unconfirmed' })
    expect(submit).not.toHaveBeenCalled()
  })

  it('sends staff to the CMS, whatever their role', async () => {
    for (const role of [UserRole.Agent, UserRole.Manager, UserRole.Admin, UserRole.Freelancer, UserRole.Operations]) {
      expect(await refusal(service.submit(FORM, as(role))), role).toEqual({ status: 403, code: 'staff_account' })
    }

    expect(submit).not.toHaveBeenCalled()
  })
})

describe('the contact form and beta feedback', () => {
  it('follow the same rule and hand the session back', async () => {
    const contact = new ContactService(service)
    const message = { first_name: 'Азиза', phone: '+998900001234', consent: true, message: 'Вопрос' }

    expect(await refusal(contact.submit(message, GUEST))).toEqual({ status: 400, code: 'phone_code_required' })
    expect(await refusal(contact.submit({ ...message, topic: 'beta' }, GUEST))).toEqual({ status: 400, code: 'phone_code_required' })
    expect(await contact.submit({ ...message, code: '123456' }, GUEST)).toEqual({ received: true, session: TOKENS })
    expect(await contact.submit(message, as(UserRole.Client))).toEqual({ received: true })
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({ channel: 'contact', comment: 'Вопрос' }), LeadSource.Site, 'u5', null, true)
  })
})
