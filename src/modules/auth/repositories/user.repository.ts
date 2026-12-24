import { ConflictException, Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { IsNull, Repository } from 'typeorm'
import { UserEntity } from '~/modules/auth/entities'
import { User } from '~/modules/auth/models/User'
import { UserRole } from '~/modules/auth/contracts/auth'
import type { ExtraAccess, IRights } from '~/modules/auth/rules/access.rules'
import type { IPhoneMatch } from '~/modules/auth/rules/phone-login.rules'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export interface ICreateUser {
  email: string | null
  passwordHash: string | null
  firstName: string
  lastName: string
  phoneNumber: string
  role: UserRole
  extraAccess?: ExtraAccess[]
  consentAt?: Date | null
  phoneVerifiedAt?: Date | null
}

export const normaliseEmail = (email: string): string => email.trim().toLowerCase()

export const PHONE_TAKEN = 'phone_taken'

const UNIQUE_VIOLATION = '23505'

const USER_PHONE_KEY_SQL = `(case when length(regexp_replace(account.phone_number, '\\D', '', 'g')) = 9
  then '998' || regexp_replace(account.phone_number, '\\D', '', 'g')
  else regexp_replace(account.phone_number, '\\D', '', 'g') end)`

export const isUniqueViolation = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: string }).code === UNIQUE_VIOLATION

@Injectable()
export class UserRepository {
  constructor(
    @InjectRepository(UserEntity)
    private readonly users: Repository<UserEntity>,
  ) {}

  async findByEmail(email: string): Promise<User | null> {
    const entity = await this.users
      .createQueryBuilder('user')
      .addSelect('user.passwordHash')
      .where('user.email = :email', { email: normaliseEmail(email) })
      .getOne()

    return entity ? User.fromRaw(entity) : null
  }

  async standing(id: string): Promise<IRights | null> {
    const row = await this.users.findOne({ where: { id }, select: { id: true, role: true, extraAccess: true, archivedAt: true, deletedAt: true } })

    return row && !row.archivedAt && !row.deletedAt ? { role: row.role, extraAccess: row.extraAccess } : null
  }

  async findById(id: string): Promise<User | null> {
    const entity = await this.users.findOne({ where: { id } })

    return entity ? User.fromRaw(entity) : null
  }

  async create(data: ICreateUser): Promise<User> {
    const entity = this.users.create({ ...data, email: data.email === null ? null : normaliseEmail(data.email) })

    return User.fromRaw(await this.users.save(entity))
  }

  async createPhoneClient(phone: string, consentAt: Date): Promise<User> {
    try {
      return await this.create({
        email: null,
        passwordHash: null,
        firstName: '',
        lastName: '',
        phoneNumber: phone,
        role: UserRole.Client,
        consentAt,
        phoneVerifiedAt: consentAt,
      })
    }
    catch (error) {
      if (isUniqueViolation(error)) throw phoneTaken()
      throw error
    }
  }

  async findByPhoneKey(key: string): Promise<IPhoneMatch[]> {
    if (!key) return []

    const rows = await this.users
      .createQueryBuilder('account')
      .select(['account.id', 'account.role', 'account.phoneVerifiedAt', 'account.archivedAt', 'account.createdAt'])
      .where('account.deleted_at is null')
      .andWhere(`account.phone_number <> ''`)
      .andWhere(`${USER_PHONE_KEY_SQL} = :key`, { key })
      .getMany()

    const seen = rows.length
      ? await this.users.manager.query(
        'select user_id as id, max(created_at) as at from sessions where user_id = any($1) group by user_id',
        [rows.map(row => row.id)],
      ) as Array<{ id: string, at: Date | string }>
      : []
    const lastSeen = new Map(seen.map(entry => [entry.id, new Date(entry.at)]))

    return rows.map(row => ({
      id: row.id,
      role: row.role,
      phoneVerified: Boolean(row.phoneVerifiedAt),
      archived: Boolean(row.archivedAt),
      createdAt: row.createdAt,
      lastSeenAt: lastSeen.get(row.id) ?? null,
    }))
  }

  async updateProfile(
    id: string,
    changes: { firstName?: string, lastName?: string, phoneNumber?: string, email?: string, emailAddedAt?: Date, phoneVerifiedAt?: null },
  ): Promise<void> {
    try {
      await this.users.update({ id }, changes)
    }
    catch (error) {
      if (isUniqueViolation(error) && changes.email !== undefined) throw new ConflictException('That email is already registered')
      throw error
    }
  }

  async emailTaken(email: string, exceptId: string): Promise<boolean> {
    return this.users
      .createQueryBuilder('account')
      .where('lower(account.email) = :email', { email: normaliseEmail(email) })
      .andWhere('account.id <> :id', { id: exceptId })
      .getExists()
  }

  async findByIdWithPassword(id: string): Promise<User | null> {
    const entity = await this.users
      .createQueryBuilder('user')
      .addSelect('user.passwordHash')
      .where('user.id = :id', { id })
      .getOne()

    return entity ? User.fromRaw(entity) : null
  }

  async setPassword(id: string, passwordHash: string): Promise<void> {
    await this.users.update({ id }, { passwordHash })
  }

  async markVerified(id: string): Promise<void> {
    await this.users.update({ id }, { isVerified: true })
  }

  async markPhoneVerified(id: string, verified: boolean): Promise<void> {
    try {
      await this.users.update({ id }, { phoneVerifiedAt: verified ? new Date() : null })
    }
    catch (error) {
      if (isUniqueViolation(error)) throw phoneTaken()
      throw error
    }
  }

  async confirmPhone(id: string, phone: string): Promise<void> {
    try {
      await this.users.update({ id }, { phoneNumber: phone, phoneVerifiedAt: new Date() })
    }
    catch (error) {
      if (isUniqueViolation(error)) throw phoneTaken()
      throw error
    }
  }

  async recordConsent(id: string, at: Date): Promise<void> {
    await this.users.update({ id, consentAt: IsNull() }, { consentAt: at })
  }

  async setStaffPhone(id: string, phone: string): Promise<void> {
    await this.users.update({ id }, { phoneNumber: phone, phoneVerifiedAt: null })
  }

  async anonymise(id: string, passwordHash: string, names: { firstName: string, lastName: string } = { firstName: '', lastName: '' }): Promise<void> {
    await this.users.update({ id }, {
      email: `deleted-${id}@tripme.invalid`,
      firstName: names.firstName,
      lastName: names.lastName,
      phoneNumber: '',
      passwordHash,
      isVerified: false,
      phoneVerifiedAt: null,
      consentAt: null,
      deletedAt: new Date(),
    })
  }

  async emailExists(email: string): Promise<boolean> {
    return this.users.existsBy({ email: normaliseEmail(email) })
  }
}

function phoneTaken(): ConflictException {
  return new ConflictException({ statusCode: 409, code: PHONE_TAKEN, message: 'Этот номер уже подтверждён в другом аккаунте' })
}
