import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { DataSource, IsNull, MoreThan, Repository } from 'typeorm'
import { VerificationCodeEntity } from '~/modules/auth/entities'
import { MAX_ATTEMPTS, hashCode } from '~/modules/auth/rules/phone-login.rules'
import type { CodeChannel } from '~/modules/auth/rules/code-channel.rules'

export type CodePurpose = 'email' | 'phone' | 'reset' | 'login' | 'delete_account' | 'sign'

export type PhoneCodePurpose = Extract<CodePurpose, 'login' | 'delete_account' | 'phone' | 'sign'>

export interface IPhoneCode {
  id: string
  codeHash: string
  expiresAt: Date
  consumedAt: Date | null
  attempts: number
  createdAt: Date
  channel: CodeChannel
  address: string
}

export interface ICodeRoute {
  channel: CodeChannel
  address: string
}

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Injectable()
export class VerificationRepository {
  constructor(
    @InjectRepository(VerificationCodeEntity)
    private readonly codes: Repository<VerificationCodeEntity>,
    private readonly dataSource: DataSource,
  ) {}

  static hash(code: string): string {
    return hashCode(code)
  }

  async issue(userId: string, code: string, expiresAt: Date, purpose: CodePurpose = 'email', target = ''): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const codes = manager.getRepository(VerificationCodeEntity)

      await codes.update({ userId, purpose, consumedAt: IsNull() }, { consumedAt: new Date() })
      await codes.save(codes.create({
        userId,
        codeHash: VerificationRepository.hash(code),
        expiresAt,
        purpose,
        target,
        channel: 'email',
        address: target,
      }))
    })
  }

  async consume(userId: string, code: string, purpose: CodePurpose = 'email', target?: string): Promise<boolean> {
    const { affected } = await this.codes.update(
      {
        userId,
        codeHash: VerificationRepository.hash(code),
        purpose,
        ...(target !== undefined ? { target } : {}),
        consumedAt: IsNull(),
        expiresAt: MoreThan(new Date()),
      },
      { consumedAt: new Date() },
    )

    return (affected ?? 0) > 0
  }

  async countSince(userId: string, since: Date, purpose: CodePurpose = 'email'): Promise<number> {
    return this.codes.countBy({ userId, purpose, createdAt: MoreThan(since) })
  }

  async issueFor(purpose: PhoneCodePurpose, target: string, code: string, expiresAt: Date, userId: string | null, route: ICodeRoute): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const codes = manager.getRepository(VerificationCodeEntity)

      await codes.update({ purpose, target, consumedAt: IsNull() }, { consumedAt: new Date() })
      await codes.save(codes.create({
        userId,
        codeHash: VerificationRepository.hash(code),
        expiresAt,
        purpose,
        target,
        channel: route.channel,
        address: route.address,
      }))
    })
  }

  async sendsFor(purpose: PhoneCodePurpose, target: string, since: Date): Promise<Date[]> {
    const rows = await this.codes.find({
      where: { purpose, target, createdAt: MoreThan(since) },
      select: { id: true, createdAt: true },
    })

    return rows.map(row => row.createdAt)
  }

  async latestFor(purpose: PhoneCodePurpose, target: string, userId: string | null = null): Promise<IPhoneCode | null> {
    const row = await this.codes.findOne({
      where: { purpose, target, ...(userId ? { userId } : {}) },
      order: { createdAt: 'DESC' },
      select: { id: true, codeHash: true, expiresAt: true, consumedAt: true, attempts: true, createdAt: true, channel: true, address: true },
    })

    return row
      ? {
          id: row.id,
          codeHash: row.codeHash,
          expiresAt: row.expiresAt,
          consumedAt: row.consumedAt,
          attempts: row.attempts,
          createdAt: row.createdAt,
          channel: row.channel === 'email' ? 'email' : 'sms',
          address: row.address,
        }
      : null
  }

  async claimAttempt(id: string, now: Date = new Date()): Promise<number | null> {
    const result = await this.codes
      .createQueryBuilder()
      .update(VerificationCodeEntity)
      .set({ attempts: () => 'attempts + 1' })
      .where('id = :id', { id })
      .andWhere('consumed_at is null')
      .andWhere('expires_at > :now', { now })
      .andWhere('attempts < :max', { max: MAX_ATTEMPTS })
      .returning(['attempts'])
      .execute()

    const rows = Array.isArray(result.raw) ? result.raw as Array<{ attempts: number }> : []

    return rows.length ? Number(rows[0].attempts) : null
  }

  async consumeById(id: string): Promise<boolean> {
    const { affected } = await this.codes.update({ id, consumedAt: IsNull() }, { consumedAt: new Date() })

    return (affected ?? 0) > 0
  }
}
