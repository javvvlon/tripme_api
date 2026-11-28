import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { UserRepository } from '~/modules/auth/repositories/user.repository'
import { decidePhoneLogin, isNewProfile } from '~/modules/auth/rules/phone-login.rules'
import type { PhoneDecision } from '~/modules/auth/rules/phone-login.rules'
import { PhoneCodeService } from './phone-code.service'
import { TokenService } from './token.service'
import { VerificationService } from './verification.service'
import { ACCOUNT_DEACTIVATED } from './auth.service'
import type { IRequestContext } from './auth.service'
import type { IPhoneCodeSent, IPhoneLoginTokens } from '~/modules/auth/contracts/auth'
import type { User } from '~/modules/auth/models/User'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export interface IPhoneVerifyInput {
  phone: string
  code: string
  consent: boolean
}

const CLOSED = 'Вход по номеру телефона пока недоступен'

@Injectable()
export class PhoneLoginService {
  constructor(
    private readonly users: UserRepository,
    private readonly codes: PhoneCodeService,
    private readonly tokens: TokenService,
    private readonly verification: VerificationService,
  ) {}

  available(): boolean {
    return this.codes.phoneLoginOpen()
  }

  async send(phone: string, locale: string, ip: string): Promise<IPhoneCodeSent> {
    this.codes.assertOpen(phone, CLOSED)

    return this.codes.send('login', phone, 'login_code', locale, ip)
  }

  async verify(input: IPhoneVerifyInput, context: IRequestContext, ip: string): Promise<IPhoneLoginTokens> {
    this.codes.assertOpen(input.phone, CLOSED)

    const codeId = await this.codes.check('login', input.phone, input.code, ip)
    const key = input.phone.slice(1)
    const decision = decidePhoneLogin(await this.users.findByPhoneKey(key), input.consent)

    if (decision.kind === 'consent_required') {
      throw new BadRequestException({ statusCode: 400, code: 'consent_required', message: 'Нужно согласие на обработку персональных данных' })
    }

    await this.codes.consume(codeId)

    const { user, created } = await this.settle(decision, input.phone)

    await this.verification.phoneConfirmed(user.get('id'), key)

    return { ...await this.tokens.issue(user, context), is_new: isNewProfile(created, user.get('firstName')) }
  }

  private async settle(decision: Exclude<PhoneDecision, { kind: 'consent_required' }>, phone: string): Promise<{ user: User, created: boolean }> {
    switch (decision.kind) {
      case 'not_client':
        throw new ForbiddenException({ statusCode: 403, code: 'not_client', message: 'Сотрудники входят по почте и паролю' })
      case 'deactivated':
        throw new ForbiddenException({ statusCode: 403, code: ACCOUNT_DEACTIVATED, message: 'Этот аккаунт отключён' })
      case 'create':
        return { user: await this.users.createPhoneClient(phone, new Date()), created: true }
      case 'sign_in': {
        if (decision.confirmPhone) await this.users.markPhoneVerified(decision.userId, true)

        const user = await this.users.findById(decision.userId)

        if (!user) throw new NotFoundException('User not found')

        return { user, created: false }
      }
    }
  }
}
