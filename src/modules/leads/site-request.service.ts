import { BadRequestException, ConflictException, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common'
import { UserRole } from '~/modules/auth/contracts/auth'
import type { IAccessTokenClaims } from '~/modules/auth/contracts/auth'
import type { IRequestContext } from '~/modules/auth/services/auth.service'
import { UserRepository } from '~/modules/auth/repositories/user.repository'
import { PhoneLoginService } from '~/modules/auth/services/phone-login.service'
import type { IPhoneLoginTokens } from '~/modules/auth/contracts/auth'
import { parseUzPhone } from '~/modules/auth/validation/payloads'
import { LeadSource } from './lead.entity'
import { LeadsService, assertRequest } from './leads.service'
import type { ILeadInput } from './leads.service'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export interface ISiteRequestInput extends ILeadInput {
  code?: unknown
}

export interface ISiteRequestReceipt {
  uuid: string
  order_id: number
  session?: IPhoneLoginTokens
}

export interface ISender {
  claims?: IAccessTokenClaims
  context: IRequestContext
  ip: string
}

export const CODE_REQUIRED = 'phone_code_required'
export const PHONE_UNCONFIRMED = 'phone_unconfirmed'
export const STAFF_ACCOUNT = 'staff_account'

@Injectable()
export class SiteRequestService {
  constructor(
    private readonly leads: LeadsService,
    private readonly phones: PhoneLoginService,
    private readonly users: UserRepository,
  ) {}

  submit(input: ISiteRequestInput | null | undefined, sender: ISender): Promise<ISiteRequestReceipt> {
    const request = input ?? {}

    return sender.claims ? this.fromClient(request, sender.claims) : this.fromGuest(request, sender)
  }

  private async fromClient(input: ISiteRequestInput, claims: IAccessTokenClaims): Promise<ISiteRequestReceipt> {
    if (claims.role !== UserRole.Client) {
      throw new ForbiddenException({ statusCode: 403, code: STAFF_ACCOUNT, message: 'Вы вошли как сотрудник. Заявку клиента создайте в рабочем кабинете' })
    }

    const user = await this.users.findById(claims.sub)

    if (!user) throw new UnauthorizedException('Session expired')

    if (!user.get('phoneVerified') || !user.get('phoneNumber')) {
      throw new ConflictException({ statusCode: 409, code: PHONE_UNCONFIRMED, message: 'Подтвердите номер телефона, чтобы отправить заявку' })
    }

    return this.leads.submit({ ...input, phone: user.get('phoneNumber') }, LeadSource.Site, claims.sub, null, true)
  }

  private async fromGuest(input: ISiteRequestInput, { context, ip }: ISender): Promise<ISiteRequestReceipt> {
    assertRequest(input, true)

    const phone = parseUzPhone(input.phone)
    const code = typeof input.code === 'string' ? input.code.trim() : ''

    if (!code) throw new BadRequestException({ statusCode: 400, code: CODE_REQUIRED, message: 'Подтвердите номер кодом из SMS' })

    const { userId, tokens } = await this.phones.verifyGuest({
      phone,
      code,
      consent: true,
      firstName: String(input.first_name).trim().slice(0, 120),
      lastName: String(input.last_name ?? '').trim().slice(0, 120),
    }, context, ip)

    return { ...await this.leads.submit({ ...input, phone }, LeadSource.Site, userId, null, true), session: tokens }
  }
}
