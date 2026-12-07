import { randomInt } from 'node:crypto'
import { BadRequestException, GoneException, HttpException, HttpStatus, Inject, Injectable, Logger, Optional, ServiceUnavailableException } from '@nestjs/common'
import { VerificationRepository } from '~/modules/auth/repositories/verification.repository'
import type { IPhoneCode, PhoneCodePurpose } from '~/modules/auth/repositories/verification.repository'
import { DeliveryError, MESSENGER } from '~/shared/messaging/messenger'
import type { IMessenger } from '~/shared/messaging/messenger'
import { messageText, smsText } from '~/shared/messaging/templates'
import type { MessageKind } from '~/shared/messaging/templates'
import { CacheService } from '~/shared/cache/cache.service'
import type { ICacheStore } from '~/shared/cache/cache.store'
import { RateWindow } from '~/shared/cache/rate-window'
import { maskPhone } from '~/shared/messaging/sms.rules'
import { SMS_RECORDS } from '~/shared/messaging/sms.tokens'
import type { ISmsRecords } from '~/shared/messaging/sms.records'
import {
  CODE_LENGTH,
  CODE_TTL_MS,
  DAY_MS,
  IP_SENDS,
  LOCKOUT_MS,
  IP_VERIFIES,
  MAX_ATTEMPTS,
  RESEND_AFTER_MS,
  SEND_LOCK_MS,
  UNDELIVERED,
  attemptsLeft,
  codeMatches,
  codeState,
  isCodeShape,
  phoneTestMode,
  sendWindow,
} from '~/modules/auth/rules/phone-login.rules'
import type { IPhoneTestMode, ISendWindow, SendRefusal } from '~/modules/auth/rules/phone-login.rules'
import type { IPhoneCodeSent } from '~/modules/auth/contracts/auth'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
const SMS_CLOSED = 'Отправка SMS пока недоступна'

const waitText = (seconds: number): string => {
  if (seconds < 60) return `${seconds} с`
  if (seconds < 3600) return `${Math.ceil(seconds / 60)} мин`

  return `${Math.ceil(seconds / 3600)} ч`
}

type WaitReason = SendRefusal | 'address'

const tooMany = (code: string, message: string, retryAfter: number, reason: WaitReason): HttpException =>
  new HttpException({ statusCode: 429, code, message, reason, ...(retryAfter > 0 ? { retry_after: retryAfter } : {}) }, HttpStatus.TOO_MANY_REQUESTS)

const lockLeft = (code: Pick<IPhoneCode, 'createdAt'>, now: Date): number =>
  Math.max(0, Math.ceil((code.createdAt.getTime() + LOCKOUT_MS - now.getTime()) / 1000))

const expired = (): GoneException =>
  new GoneException({ statusCode: 410, code: 'code_expired', message: 'Срок действия кода истёк. Запросите новый код.' })

const exhausted = (retryAfter: number): HttpException => tooMany(
  'too_many_attempts',
  retryAfter ? `Слишком много неверных попыток. Новый код можно запросить через ${waitText(retryAfter)}.` : 'Слишком много неверных попыток. Запросите новый код.',
  retryAfter,
  'locked',
)

export const smsFailed = (): ServiceUnavailableException => new ServiceUnavailableException({
  statusCode: 503,
  code: 'sms_unavailable',
  message: 'Не удалось отправить SMS. Попробуйте ещё раз чуть позже.',
})

const wrongCode = (left: number, retryAfter = 0): BadRequestException => new BadRequestException({
  statusCode: 400,
  code: 'invalid_code',
  message: left
    ? `Неверный код. Осталось попыток: ${left}`
    : `Неверный код. Попытки закончились, новый код можно запросить через ${waitText(retryAfter || LOCKOUT_MS / 1000)}.`,
  attempts_left: left,
  ...(left ? {} : { retry_after: retryAfter }),
})

export interface IPhoneCodeOptions {
  params?: Record<string, string>
  target?: string
}

@Injectable()
export class PhoneCodeService {
  private readonly logger = new Logger('PhoneCodes')
  private readonly window: RateWindow
  private readonly store: ICacheStore
  private readonly testMode: IPhoneTestMode | null = phoneTestMode()

  constructor(
    private readonly codes: VerificationRepository,
    @Inject(MESSENGER) private readonly messenger: IMessenger,
    cache: CacheService,
    @Optional() @Inject(SMS_RECORDS) private readonly records: ISmsRecords | null = null,
  ) {
    this.store = cache.store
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
    const lock = `auth:phone-code:lock:${purpose}:${key}`

    if (!await this.store.claim(lock, SEND_LOCK_MS)) {
      throw tooMany('too_many_requests', 'Код уже отправлен. Новый можно запросить через минуту.', RESEND_AFTER_MS / 1000, 'cooldown')
    }

    try {
      return await this.issue(purpose, phone, key, kind, locale, userId, options.params ?? {})
    }
    finally {
      await this.store.release(lock)
    }
  }

  async check(purpose: PhoneCodePurpose, phone: string, code: string, ip: string, userId: string | null = null, target?: string): Promise<string> {
    this.assertOpen(phone)
    await this.limitIp(`verify:${ip}`, IP_VERIFIES)

    const key = target ?? phone.slice(1)
    const now = new Date()
    const stored = await this.codes.latestFor(purpose, key, userId)
    const state = codeState(stored, now)

    if (!stored || state === 'expired') throw expired()
    if (state === 'exhausted') throw exhausted(lockLeft(stored, now))
    if (!isCodeShape(code)) throw wrongCode(attemptsLeft(stored.attempts))

    const attempts = await this.codes.claimAttempt(stored.id, now)

    if (attempts === null) throw codeState(await this.codes.latestFor(purpose, key, userId), now) === 'exhausted' ? exhausted(lockLeft(stored, now)) : expired()
    if (!codeMatches(code, stored.codeHash)) throw wrongCode(attemptsLeft(attempts), lockLeft(stored, now))

    return stored.id
  }

  async consume(id: string): Promise<void> {
    if (!await this.codes.consumeById(id)) throw expired()
  }

  isTestNumber(phone: string): boolean {
    return Boolean(this.testMode?.numbers.has(phone.replace(/\D/g, '')))
  }

  channelFor(phone: string): 'sms' | 'test' {
    return this.isTestNumber(phone) ? 'test' : 'sms'
  }

  private async issue(purpose: PhoneCodePurpose, phone: string, key: string, kind: MessageKind, locale: string, userId: string | null, params: Record<string, string>): Promise<IPhoneCodeSent> {
    const now = new Date()
    const latest = await this.codes.latestFor(purpose, key, userId)
    const window = sendWindow(await this.codes.sendsFor(purpose, key, new Date(now.getTime() - DAY_MS)), now, {
      lockedSince: latest && latest.attempts >= MAX_ATTEMPTS ? latest.createdAt : null,
      lastUndelivered: await this.undelivered(kind, phone.slice(1), latest),
    })

    if (!window.allowed) throw refused(window)

    const test = this.isTestNumber(phone)
    const code = test && this.testMode ? this.testMode.code : String(randomInt(0, 10 ** CODE_LENGTH)).padStart(CODE_LENGTH, '0')

    if (test) {
      this.logger.log(`phone test mode: ${purpose} code stored for ${maskPhone(phone.slice(1))}, no SMS sent`)
    }
    else {
      try {
        const values = { ...params, code }

        await this.messenger.send({ channel: 'sms', to: phone, kind, subject: messageText(kind, locale, values).subject, text: smsText(kind, locale, values) })
      }
      catch (error) {
        if (error instanceof DeliveryError) throw smsFailed()
        throw error
      }
    }

    await this.codes.issueFor(purpose, key, code, new Date(now.getTime() + CODE_TTL_MS), userId)

    return { sent: true, resend_in: RESEND_AFTER_MS / 1000, expires_in: CODE_TTL_MS / 1000, length: CODE_LENGTH }
  }

  private async undelivered(kind: MessageKind, key: string, latest: IPhoneCode | null): Promise<boolean> {
    if (!this.records || !latest) return false

    const status = await this.records.lastStatus(kind, key, new Date(latest.createdAt.getTime() - SEND_LOCK_MS))
    const failed = status !== null && UNDELIVERED.includes(status)

    if (failed) this.logger.warn(`sms ${kind} to ${maskPhone(key)} was ${status}; the next code may go at once`)

    return failed
  }

  private async limitIp(slot: string, rule: { limit: number, windowMs: number }): Promise<void> {
    const hit = await this.window.hit(slot, rule.limit, rule.windowMs)

    if (!hit.allowed) throw tooMany('too_many_requests', `Слишком много запросов. Повторите через ${waitText(hit.retryAfter)}.`, hit.retryAfter, 'address')
  }
}

function refused(window: ISendWindow): HttpException {
  const wait = waitText(window.retryAfter)
  const reason = window.reason ?? 'cooldown'
  const message = reason === 'locked'
    ? `Слишком много неверных попыток. Повторите через ${wait}.`
    : `Слишком много запросов кода. Повторите через ${wait}.`

  return tooMany('too_many_requests', message, window.retryAfter, reason)
}
