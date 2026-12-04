import { randomInt } from 'node:crypto'
import { BadRequestException, GoneException, HttpException, HttpStatus, Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common'
import { VerificationRepository } from '~/modules/auth/repositories/verification.repository'
import type { PhoneCodePurpose } from '~/modules/auth/repositories/verification.repository'
import { DeliveryError, MESSENGER } from '~/shared/messaging/messenger'
import type { IMessenger } from '~/shared/messaging/messenger'
import { messageText, smsText } from '~/shared/messaging/templates'
import type { MessageKind } from '~/shared/messaging/templates'
import { CacheService } from '~/shared/cache/cache.service'
import { RateWindow } from '~/shared/cache/rate-window'
import { maskPhone } from '~/shared/messaging/sms.rules'
import {
  CODE_LENGTH,
  CODE_TTL_MS,
  HOUR_MS,
  IP_SENDS,
  IP_VERIFIES,
  RESEND_AFTER_MS,
  attemptsLeft,
  codeMatches,
  codeState,
  isCodeShape,
  phoneTestMode,
  sendWindow,
} from '~/modules/auth/rules/phone-login.rules'
import type { IPhoneTestMode } from '~/modules/auth/rules/phone-login.rules'
import type { IPhoneCodeSent } from '~/modules/auth/contracts/auth'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const SMS_CLOSED = 'Отправка SMS пока недоступна'

const waitText = (seconds: number): string => seconds < 60 ? `${seconds} с` : `${Math.ceil(seconds / 60)} мин`

const tooMany = (code: string, message: string, retryAfter?: number): HttpException =>
  new HttpException({ statusCode: 429, code, message, ...(retryAfter ? { retry_after: retryAfter } : {}) }, HttpStatus.TOO_MANY_REQUESTS)

const expired = (): GoneException =>
  new GoneException({ statusCode: 410, code: 'code_expired', message: 'Срок действия кода истёк. Запросите новый код.' })

const exhausted = (): HttpException =>
  tooMany('too_many_attempts', 'Слишком много неверных попыток. Запросите новый код.')

export const smsFailed = (): ServiceUnavailableException => new ServiceUnavailableException({
  statusCode: 503,
  code: 'sms_unavailable',
  message: 'Не удалось отправить SMS. Попробуйте ещё раз чуть позже.',
})

export interface IPhoneCodeOptions {
  params?: Record<string, string>
  target?: string
}

const wrongCode = (left: number): BadRequestException => new BadRequestException({
  statusCode: 400,
  code: 'invalid_code',
  message: left ? `Неверный код. Осталось попыток: ${left}` : 'Неверный код. Попытки закончились — запросите новый код.',
  attempts_left: left,
})

@Injectable()
export class PhoneCodeService {
  private readonly logger = new Logger('PhoneCodes')
  private readonly window: RateWindow
  private readonly testMode: IPhoneTestMode | null = phoneTestMode()

  constructor(
    private readonly codes: VerificationRepository,
    @Inject(MESSENGER) private readonly messenger: IMessenger,
    cache: CacheService,
  ) {
    this.window = new RateWindow(cache.store, 'auth:phone-code')
    this.logger.log(`phone test mode: ${this.testMode ? `${this.testMode.numbers.size} numbers` : 'off'}`)
  }

  phoneLoginOpen(): boolean {
    return this.messenger.available('sms') || Boolean(this.testMode)
  }

  assertOpen(phone: string, message = SMS_CLOSED): void {
    if (this.isTestNumber(phone)) return
    if (!this.messenger.available('sms')) throw new ServiceUnavailableException({ statusCode: 503, code: 'sms_unavailable', message })
  }

  async send(purpose: PhoneCodePurpose, phone: string, kind: MessageKind, locale: string, ip: string, userId: string | null = null, options: IPhoneCodeOptions = {}): Promise<IPhoneCodeSent> {
    this.assertOpen(phone)
    await this.limitIp(`send:${ip}`, IP_SENDS)

    const key = options.target ?? phone.slice(1)
    const now = new Date()
    const window = sendWindow(await this.codes.sendsFor(purpose, key, new Date(now.getTime() - HOUR_MS)), now)

    if (!window.allowed) {
      throw tooMany('too_many_requests', `Слишком много запросов кода. Повторите через ${waitText(window.retryAfter)}.`, window.retryAfter)
    }

    const test = this.isTestNumber(phone)
    const code = test && this.testMode ? this.testMode.code : String(randomInt(0, 10 ** CODE_LENGTH)).padStart(CODE_LENGTH, '0')

    if (test) {
      this.logger.log(`phone test mode: ${purpose} code stored for ${maskPhone(phone.slice(1))}, no SMS sent`)
    }
    else {
      try {
        const params = { ...options.params, code }

        await this.messenger.send({ channel: 'sms', to: phone, kind, subject: messageText(kind, locale, params).subject, text: smsText(kind, locale, params) })
      }
      catch (error) {
        if (error instanceof DeliveryError) throw smsFailed()
        throw error
      }
    }

    await this.codes.issueFor(purpose, key, code, new Date(now.getTime() + CODE_TTL_MS), userId)

    return { sent: true, resend_in: RESEND_AFTER_MS / 1000, length: CODE_LENGTH }
  }

  async check(purpose: PhoneCodePurpose, phone: string, code: string, ip: string, userId: string | null = null, target?: string): Promise<string> {
    this.assertOpen(phone)
    await this.limitIp(`verify:${ip}`, IP_VERIFIES)

    const key = target ?? phone.slice(1)
    const stored = await this.codes.latestFor(purpose, key, userId)
    const state = codeState(stored)

    if (!stored || state === 'expired') throw expired()
    if (state === 'exhausted') throw exhausted()
    if (!isCodeShape(code)) throw wrongCode(attemptsLeft(stored.attempts))

    const attempts = await this.codes.claimAttempt(stored.id)

    if (attempts === null) throw codeState(await this.codes.latestFor(purpose, key, userId)) === 'exhausted' ? exhausted() : expired()
    if (!codeMatches(code, stored.codeHash)) throw wrongCode(attemptsLeft(attempts))

    return stored.id
  }

  async consume(id: string): Promise<void> {
    if (!await this.codes.consumeById(id)) throw expired()
  }

  channelFor(phone: string): 'sms' | 'test' {
    return this.isTestNumber(phone) ? 'test' : 'sms'
  }

  private isTestNumber(phone: string): boolean {
    return Boolean(this.testMode?.numbers.has(phone.replace(/\D/g, '')))
  }

  private async limitIp(slot: string, rule: { limit: number, windowMs: number }): Promise<void> {
    const hit = await this.window.hit(slot, rule.limit, rule.windowMs)

    if (!hit.allowed) throw tooMany('too_many_requests', `Слишком много запросов. Повторите через ${waitText(hit.retryAfter)}.`, hit.retryAfter)
  }
}
