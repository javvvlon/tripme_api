import { HttpException, HttpStatus, Injectable, Logger, UnauthorizedException } from '@nestjs/common'
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common'
import { randomBytes } from 'node:crypto'
import { phoneKey } from '~/shared/helpers/phone'
import { UserRepository, normaliseEmail } from '~/modules/auth/repositories/user.repository'
import { EMAIL } from '~/modules/auth/validation/payloads'
import { SessionRepository } from '~/modules/auth/repositories/session.repository'
import { PasswordService } from './password.service'
import { TokenService } from './token.service'
import { PhoneCodeService } from './phone-code.service'
import { CacheService } from '~/shared/cache/cache.service'
import { REFRESH_GRACE_HOPS, REFRESH_GRACE_MS, graceKey, openPair, sealPair } from '~/modules/auth/rules/refresh-grace.rules'
import { LoginLockout } from '~/modules/auth/rules/login-lockout'
import { smsOnly } from '~/modules/auth/rules/sms-only.rules'
import { UserRole } from '~/modules/auth/contracts/auth'
import type { ILoginData, IPhoneCodeSent, ISignupData, ITokenPair } from '~/modules/auth/contracts/auth'
import type { User } from '~/modules/auth/models/User'

export const ACCOUNT_DEACTIVATED = 'account_deactivated'

export const LOGIN_LOCKED = 'login_locked'

const locked = (retryAfter: number): HttpException => new HttpException({
  statusCode: 429,
  code: LOGIN_LOCKED,
  message: `Слишком много попыток входа. Повторите через ${Math.ceil(retryAfter / 60)} мин.`,
  retry_after: retryAfter,
}, HttpStatus.TOO_MANY_REQUESTS)

export interface IDeletionProof {
  password: string
  code: string
}

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export interface IRequestContext {
  userAgent?: string
  ip?: string
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name)

  constructor(
    private readonly users: UserRepository,
    private readonly sessions: SessionRepository,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
    private readonly phoneCodes: PhoneCodeService,
    private readonly cache: CacheService,
  ) {}

  async login(data: ILoginData, context: IRequestContext = {}): Promise<ITokenPair> {
    const lockout = new LoginLockout(this.cache.store)
    const key = normaliseEmail(data.email)
    const wait = await lockout.waitFor(key)

    if (wait) throw locked(wait)

    const user = await this.users.findByEmail(data.email)

    const hash = user?.get('passwordHash') ?? await this.dummyHash()
    const ok = await this.passwords.verify(data.password, hash)

    if (!user || !ok) {
      const now = await lockout.fail(key)

      if (now) throw locked(now)

      throw new UnauthorizedException('Invalid email or password')
    }

    await lockout.clear(key)
    if (user.get('archived')) {
      throw new ForbiddenException({ statusCode: 403, code: ACCOUNT_DEACTIVATED, message: 'This account is deactivated' })
    }

    return this.tokens.issue(user, context)
  }

  async signup(data: ISignupData, context: IRequestContext = {}): Promise<ITokenPair> {
    if (await this.users.emailExists(data.email)) {
      throw new ConflictException('That email is already registered')
    }

    const user = await this.users.create({
      email: data.email.trim(),
      passwordHash: await this.passwords.hash(data.password),
      firstName: data.firstName.trim(),
      lastName: data.lastName.trim(),
      phoneNumber: data.phoneNumber.trim(),
      role: UserRole.Client,
      consentAt: data.consent ? new Date() : null,
    })

    return this.tokens.issue(user, context)
  }

  async refresh(refreshToken: string, context: IRequestContext = {}): Promise<ITokenPair> {
    const session = await this.sessions.findActive(refreshToken)

    if (!session) {
      const rotated = await this.recentlyRotated(refreshToken)

      if (rotated) return rotated

      const reused = await this.sessions.wasUsed(refreshToken)

      if (reused) {
        this.logger.warn(`refresh token replayed for user ${reused.userId}; revoking all sessions`)
        await this.sessions.revokeAllForUser(reused.userId)
      }

      throw new UnauthorizedException('Session expired')
    }

    const user = await this.users.findById(session.userId)
    if (!user || user.get('archived')) throw new UnauthorizedException('Session expired')

    const pair = await this.tokens.issue(user, context)

    await this.cache.store.set(graceKey(SessionRepository.hash(refreshToken)), sealPair(pair, refreshToken), REFRESH_GRACE_MS)
    await this.sessions.revoke(refreshToken)

    return pair
  }

  private async recentlyRotated(refreshToken: string): Promise<ITokenPair | null> {
    let token = refreshToken

    for (let hop = 0; hop < REFRESH_GRACE_HOPS; hop++) {
      const sealed = await this.cache.store.get(graceKey(SessionRepository.hash(token)))
      const pair = sealed ? openPair(sealed, token) : null

      if (!pair) return null
      if (await this.sessions.findActive(pair.refresh_token)) return pair

      token = pair.refresh_token
    }

    return null
  }

  async logout(refreshToken: string | null): Promise<void> {
    if (refreshToken) await this.tokens.revoke(refreshToken)
  }

  async updateProfile(
    userId: string,
    changes: { first_name?: string, last_name?: string, phone_number?: string, email?: string },
  ): Promise<User> {
    const clean = (value: unknown, limit: number): string | undefined =>
      typeof value === 'string' ? value.trim().slice(0, limit) : undefined

    const firstName = clean(changes.first_name, 120)
    const lastName = clean(changes.last_name, 120)
    const phoneNumber = clean(changes.phone_number, 40)

    if (firstName === '') throw new BadRequestException('A first name is required')

    const before = await this.profile(userId)
    const email = await this.firstEmail(userId, before, changes.email)
    const phoneChanged = phoneNumber !== undefined && phoneKey(phoneNumber) !== phoneKey(before.get('phoneNumber'))

    if (phoneChanged && smsOnly()) {
      throw new ConflictException({ statusCode: 409, code: 'phone_needs_code', message: 'Новый номер подтверждается кодом из SMS' })
    }

    await this.users.updateProfile(userId, {
      ...(firstName !== undefined ? { firstName } : {}),
      ...(lastName !== undefined ? { lastName } : {}),
      ...(phoneNumber !== undefined ? { phoneNumber } : {}),
      ...(email !== undefined ? { email, emailAddedAt: new Date() } : {}),
      ...(phoneChanged ? { phoneVerifiedAt: null } : {}),
    })

    return this.profile(userId)
  }

  private async firstEmail(userId: string, user: User, value: unknown): Promise<string | undefined> {
    if (user.get('email') || typeof value !== 'string' || !value.trim()) return undefined

    const email = normaliseEmail(value).slice(0, 200)

    if (!EMAIL.test(email)) throw new BadRequestException('That email address is not valid')
    if (await this.users.emailTaken(email, userId)) throw new ConflictException('That email is already registered')

    return email
  }

  async changePassword(userId: string, current: string, next: string): Promise<void> {
    const user = await this.users.findByIdWithPassword(userId)

    if (!user) throw new NotFoundException('User not found')

    const stored = user.get('passwordHash')

    if (stored && !await this.passwords.verify(current, stored)) {
      throw new BadRequestException('The current password is wrong')
    }

    if (next.length < 8) throw new BadRequestException('A password needs at least 8 characters')

    await this.users.setPassword(userId, await this.passwords.hash(next))
  }

  private readonly deletionListeners: Array<(userId: string) => Promise<void>> = []

  onAccountDeleted(listener: (userId: string) => Promise<void>): void {
    this.deletionListeners.push(listener)
  }

  async sendDeletionCode(userId: string, locale: string, ip: string): Promise<IPhoneCodeSent> {
    const user = await this.deletable(userId)

    return this.phoneCodes.send('delete_account', confirmedPhone(user), 'delete_code', locale, ip, userId)
  }

  async deleteAccount(userId: string, proof: IDeletionProof, ip: string): Promise<void> {
    const user = await this.deletable(userId)
    const stored = user.get('passwordHash')

    if (proof.code) {
      await this.phoneCodes.consume(await this.phoneCodes.check('delete_account', confirmedPhone(user), proof.code, ip, userId))
    }
    else if (!stored || smsOnly()) {
      throw new BadRequestException({ statusCode: 400, code: 'code_required', message: 'Подтвердите удаление кодом из SMS' })
    }
    else if (!await this.passwords.verify(proof.password, stored)) {
      throw new BadRequestException('The current password is wrong')
    }

    for (const listener of this.deletionListeners) await listener(userId)

    await this.users.anonymise(userId, await this.passwords.hash(randomBytes(24).toString('hex')))
    await this.sessions.revokeAllForUser(userId)
  }

  async profile(userId: string): Promise<User> {
    const user = await this.users.findByIdWithPassword(userId)
    if (!user) throw new NotFoundException('User not found')

    return user
  }

  private async deletable(userId: string): Promise<User> {
    const user = await this.users.findByIdWithPassword(userId)

    if (!user || user.get('deleted')) throw new NotFoundException('User not found')
    if (user.get('role') !== UserRole.Client) throw new ForbiddenException('Staff accounts are removed by an administrator')

    return user
  }

  private dummyHashCache: string | null = null

  private async dummyHash(): Promise<string> {
    this.dummyHashCache ??= await this.passwords.hash(`absent-${Math.random()}`)
    return this.dummyHashCache
  }
}

function confirmedPhone(user: User): string {
  const key = phoneKey(user.get('phoneNumber'))

  if (!user.get('phoneVerified') || !key) {
    throw new ConflictException({ statusCode: 409, code: 'no_phone', message: 'В аккаунте нет подтверждённого номера телефона' })
  }

  return `+${key}`
}
