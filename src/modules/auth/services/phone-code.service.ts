import { randomInt } from 'node:crypto'
import { BadRequestException, GoneException, HttpException, HttpStatus, Inject, Injectable, Logger, Optional, ServiceUnavailableException } from '@nestjs/common'
import { VerificationRepository } from '~/modules/auth/repositories/verification.repository'
import type { ICodeRoute, IPhoneCode, PhoneCodePurpose } from '~/modules/auth/repositories/verification.repository'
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
import { smsFallback } from '~/modules/auth/rules/code-channel.rules'
import type { CodeChannel, IFallback } from '~/modules/auth/rules/code-channel.rules'
import { maskEmail } from '~/shared/helpers/email'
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

export const mailFailed = (): ServiceUnavailableException => new ServiceUnavailableException({
  statusCode: 503,
  code: 'email_unavailable',
  message: 'Не удалось отправить письмо. Попробуйте ещё раз чуть позже.',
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

export interface IEmailCode {
  purpose: PhoneCodePurpose
  email: string
  kind: MessageKind
  locale: string
  ip: string
  userId: string
  target: string
  params?: Record<string, string>
}

export interface ISmsTrace {
  purpose: PhoneCodePurpose
  phone: string
  kind: MessageKind
  userId: string
  target: string
}

export interface ICheckedCode {
  id: string
  channel: CodeChannel
  address: string
}

interface IIssue {
  purpose: PhoneCodePurpose
  route: ICodeRoute
  key: string
  kind: MessageKind
  locale: string
  userId: string | null
  params: Record<string, string>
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

    return this.dispatch({
      purpose,
      route: { channel: 'sms', address: phone },
      key: options.target ?? phone.slice(1),
      kind,
      locale,
      userId,
      params: options.params ?? {},
    }, ip)
  }

  async sendByEmail(request: IEmailCode): Promise<IPhoneCodeSent> {
    if (!this.emailOpen()) throw mailFailed()

    const { purpose, email, kind, locale, userId, target, params } = request

    return this.dispatch({ purpose, route: { channel: 'email', address: email }, key: target, kind, locale, userId, params: params ?? {} }, request.ip)
  }

  emailOpen(): boolean {
    return this.messenger.available('email')
  }

  async fallback(trace: ISmsTrace): Promise<IFallback> {
    const now = new Date()
    const key = trace.phone.slice(1)
    const latest = await this.codes.latestFor(trace.purpose, trace.target, trace.userId)

    if (latest?.channel === 'email') return { sms: 'failed', ready: true, wait: 0 }

    const since = latest ? latest.createdAt.getTime() - SEND_LOCK_MS : now.getTime() - CODE_TTL_MS
    const test = this.isTestNumber(trace.phone)

    return smsFallback({
      open: test || this.messenger.available('sms'),
      sentAt: latest?.createdAt ?? null,
      status: test && latest ? 'delivered' : await this.records?.lastStatus(trace.kind, key, new Date(since)) ?? null,
    }, now)
  }

  private async dispatch(job: IIssue, ip: string): Promise<IPhoneCodeSent> {
    await this.limitIp(`send:${ip}`, IP_SENDS)

    const lock = `auth:phone-code:lock:${job.purpose}:${job.key}`

    if (!await this.store.claim(lock, SEND_LOCK_MS)) {
      throw tooMany('too_many_requests', 'Код уже отправлен. Новый можно запросить через минуту.', RESEND_AFTER_MS / 1000, 'cooldown')
    }

    try {
      return await this.issue(job)
    }
    finally {
      await this.store.release(lock)
    }
  }

  async check(purpose: PhoneCodePurpose, phone: string, code: string, ip: string, userId: string | null = null, target?: string): Promise<string> {
    this.assertOpen(phone)

    return (await this.checkSent(purpose, target ?? phone.slice(1), code, ip, userId)).id
  }

  async checkSent(purpose: PhoneCodePurpose, key: string, code: string, ip: string, userId: string | null = null): Promise<ICheckedCode> {
    await this.limitIp(`verify:${ip}`, IP_VERIFIES)

    const now = new Date()
    const stored = await this.codes.latestFor(purpose, key, userId)
    const state = codeState(stored, now)

    if (!stored || state === 'expired') throw expired()
    if (state === 'exhausted') throw exhausted(lockLeft(stored, now))
    if (!isCodeShape(code)) throw wrongCode(attemptsLeft(stored.attempts))

    const attempts = await this.codes.claimAttempt(stored.id, now)

    if (attempts === null) throw codeState(await this.codes.latestFor(purpose, key, userId), now) === 'exhausted' ? exhausted(lockLeft(stored, now)) : expired()
    if (!codeMatches(code, stored.codeHash)) throw wrongCode(attemptsLeft(attempts), lockLeft(stored, now))

    return { id: stored.id, channel: stored.channel, address: stored.address }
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

  private async issue({ purpose, route, key, kind, locale, userId, params }: IIssue): Promise<IPhoneCodeSent> {
    const now = new Date()
    const latest = await this.codes.latestFor(purpose, key, userId)
    const window = sendWindow(await this.codes.sendsFor(purpose, key, new Date(now.getTime() - DAY_MS)), now, {
      lockedSince: latest && latest.attempts >= MAX_ATTEMPTS ? latest.createdAt : null,
      lastUndelivered: route.channel === 'email' ? latest?.channel === 'sms' : await this.undelivered(kind, route.address.slice(1), latest),
    })

    if (!window.allowed) throw refused(window)

    const test = route.channel === 'sms' && this.isTestNumber(route.address)
    const code = test && this.testMode ? this.testMode.code : String(randomInt(0, 10 ** CODE_LENGTH)).padStart(CODE_LENGTH, '0')

    if (test) this.logger.log(`phone test mode: ${purpose} code stored for ${maskPhone(route.address.slice(1))}, no SMS sent`)
    else await this.deliver(route, kind, locale, { ...params, code })

    await this.codes.issueFor(purpose, key, code, new Date(now.getTime() + CODE_TTL_MS), userId, route)

    return { sent: true, resend_in: RESEND_AFTER_MS / 1000, expires_in: CODE_TTL_MS / 1000, length: CODE_LENGTH }
  }

  private async deliver(route: ICodeRoute, kind: MessageKind, locale: string, values: Record<string, string>): Promise<void> {
    const { subject, text } = messageText(kind, locale, values)

    try {
      await this.messenger.send({ channel: route.channel, to: route.address, kind, subject, text: route.channel === 'sms' ? smsText(kind, locale, values) : text })
    }
    catch (error) {
      if (!(error instanceof DeliveryError)) throw error
      if (route.channel === 'email') throw mailFailed()
      throw smsFailed()
    }

    if (route.channel === 'email') this.logger.log(`email ${kind} code sent to ${maskEmail(route.address)}`)
  }

  private async undelivered(kind: MessageKind, key: string, latest: IPhoneCode | null): Promise<boolean> {
    if (!this.records || !latest || latest.channel !== 'sms') return false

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
