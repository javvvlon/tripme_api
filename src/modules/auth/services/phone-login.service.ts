import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common'
import { UserRepository } from '~/modules/auth/repositories/user.repository'
import { decidePhoneLogin, isNewProfile } from '~/modules/auth/rules/phone-login.rules'
import { smsOnly } from '~/modules/auth/rules/sms-only.rules'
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

export interface IGuestVerifyInput extends IPhoneVerifyInput {
  firstName: string
  lastName: string
}

export interface IGuestSession {
  userId: string
  tokens: IPhoneLoginTokens
}

interface ISettled {
  user: User
  created: boolean
}

export const STAFF_PHONE = 'staff_phone'

const CLOSED = 'Вход по номеру телефона пока недоступен'

@Injectable()
export class PhoneLoginService {
  constructor(
    private readonly users: UserRepository,
    private readonly codes: PhoneCodeService,
    private readonly tokens: TokenService,
    private readonly verification: VerificationService,
  ) {
    const logger = new Logger('SignIn')

    if (!smsOnly()) logger.log('sign-in: phone code, email and password')
    else if (this.available()) logger.log('sign-in: phone code only (AUTH_SMS_ONLY=1)')
    else logger.warn('sign-in: AUTH_SMS_ONLY=1 but SMS is not configured, nobody can sign in')
  }

  available(): boolean {
    return this.codes.phoneLoginOpen()
  }

  async send(phone: string, locale: string, ip: string): Promise<IPhoneCodeSent> {
    this.codes.assertOpen(phone, CLOSED)

    return this.codes.send('login', phone, 'login_code', locale, ip)
  }

  async verify(input: IPhoneVerifyInput, context: IRequestContext, ip: string): Promise<IPhoneLoginTokens> {
    const { user, created } = await this.enter(input, ip)

    return { ...await this.tokens.issue(user, context), is_new: isNewProfile(created, user.get('firstName')) }
  }

  async verifyGuest(input: IGuestVerifyInput, context: IRequestContext, ip: string): Promise<IGuestSession> {
    const { user, created } = await this.enter(input, ip, true)
    const userId = user.get('id')

    if (isNewProfile(created, user.get('firstName'))) {
      await this.users.updateProfile(userId, { firstName: input.firstName, lastName: input.lastName })
    }

    await this.users.recordConsent(userId, new Date())

    return { userId, tokens: { ...await this.tokens.issue(user, context), is_new: created } }
  }

  private async enter(input: IPhoneVerifyInput, ip: string, clientsOnly = false): Promise<ISettled> {
    this.codes.assertOpen(input.phone, CLOSED)

    const codeId = await this.codes.check('login', input.phone, input.code, ip)
    const key = input.phone.slice(1)
    const decision = decidePhoneLogin(await this.users.findByPhoneKey(key), input.consent)

    if (decision.kind === 'consent_required') {
      throw new BadRequestException({ statusCode: 400, code: 'consent_required', message: 'Нужно согласие на обработку персональных данных' })
    }

    if (clientsOnly && decision.kind === 'sign_in' && decision.staff) {
      throw new ForbiddenException({ statusCode: 403, code: STAFF_PHONE, message: 'Это номер сотрудника TripMe. Войдите в рабочий кабинет или укажите номер клиента' })
    }

    await this.codes.consume(codeId)

    const settled = await this.settle(decision, input.phone)

    await this.verification.phoneConfirmed(settled.user.get('id'), key)

    return settled
  }

  private async settle(decision: Exclude<PhoneDecision, { kind: 'consent_required' }>, phone: string): Promise<ISettled> {
    switch (decision.kind) {
      case 'ambiguous':
        throw new ConflictException({ statusCode: 409, code: 'phone_ambiguous', message: 'Этот номер указан в нескольких аккаунтах. Попросите администратора TripMe исправить номер.' })
      case 'deactivated':
        throw new ForbiddenException({ statusCode: 403, code: ACCOUNT_DEACTIVATED, message: 'Этот аккаунт отключён' })
      case 'create':
        return { user: await this.users.createPhoneClient(phone, new Date()), created: true }
      case 'sign_in': {
        if (decision.staff && this.codes.isTestNumber(phone)) {
          throw new ForbiddenException({ statusCode: 403, code: 'test_number', message: 'Тестовый номер не открывает аккаунт сотрудника' })
        }

        if (decision.confirmPhone) await this.users.confirmPhone(decision.userId, phone)

        const user = await this.users.findById(decision.userId)

        if (!user) throw new NotFoundException('User not found')

        return { user, created: false }
      }
    }
  }
}
