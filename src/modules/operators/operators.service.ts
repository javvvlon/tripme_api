import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { OPERATOR_CONNECTIONS, OperatorConnection, OperatorEntity } from './operator.entity'
import { OperatorRateEntity } from './operator-rate.entity'
import { cleanContractRates, contractRatesOf, siteRatesOf } from './operator-rates.rules'
import type { ContractRates, ISiteRates, IStoredRate } from './operator-rates.rules'

export interface IOperatorPayload {
  uuid: string
  slug: string
  name: string
  is_enabled: boolean
  connection: string
  site_url: string
  api_base_url: string
  api_login: string
  has_api_key: boolean
  has_api_secret: boolean
  note: string
  cancellation_terms: string
  tin: string
  position: number
  updated_at: string
  contract_rates: ContractRates
  site_rates: ISiteRates | null
}

export interface IOperatorPatch {
  name?: string
  is_enabled?: boolean
  connection?: string
  site_url?: string
  api_base_url?: string
  api_login?: string
  api_key?: string
  api_secret?: string
  note?: string
  cancellation_terms?: string
  tin?: string
  contract_rates?: Record<string, unknown>
}

const TIN_PATTERN = /^(\d{9}|\d{14})$/

const text = (value: unknown, limit = 240): string =>
  typeof value === 'string' ? value.trim().slice(0, limit) : ''

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Injectable()
export class OperatorsService {
  constructor(
    @InjectRepository(OperatorEntity)
    private readonly operators: Repository<OperatorEntity>,
    @InjectRepository(OperatorRateEntity)
    private readonly rates: Repository<OperatorRateEntity>,
  ) {}

  async list(): Promise<IOperatorPayload[]> {
    const rows = await this.operators
      .createQueryBuilder('o')
      .addSelect(['o.apiKey', 'o.apiSecret'])
      .orderBy('o.position', 'ASC')
      .getMany()
    const site = await this.siteRates()

    return rows.map(row => this.toPayload(row, site.get(row.slug) ?? null))
  }

  async tinOf(slug: string | null): Promise<string> {
    if (!slug) return ''

    const row = await this.operators.findOne({ where: { slug }, select: { id: true, tin: true } })

    return row?.tin ?? ''
  }

  async enabledSlugs(): Promise<string[]> {
    const rows = await this.operators.find({ where: { isEnabled: true }, select: { slug: true } })

    return rows.map(row => row.slug)
  }

  async patch(id: string, input: IOperatorPatch): Promise<IOperatorPayload> {
    const operator = await this.operators
      .createQueryBuilder('o')
      .addSelect(['o.apiKey', 'o.apiSecret'])
      .where('o.id = :id', { id })
      .getOne()

    if (!operator) throw new NotFoundException('Operator not found')

    if (input.connection !== undefined) {
      if (!OPERATOR_CONNECTIONS.includes(input.connection as OperatorConnection)) {
        throw new BadRequestException('Unknown connection type')
      }

      operator.connection = input.connection
    }

    if (input.name !== undefined) operator.name = text(input.name, 120) || operator.name
    if (input.is_enabled !== undefined) operator.isEnabled = Boolean(input.is_enabled)
    if (input.site_url !== undefined) operator.siteUrl = text(input.site_url, 500)
    if (input.api_base_url !== undefined) operator.apiBaseUrl = text(input.api_base_url, 500)
    if (input.api_login !== undefined) operator.apiLogin = text(input.api_login, 200)
    if (input.note !== undefined) operator.note = text(input.note, 2000)
    if (input.cancellation_terms !== undefined) operator.cancellationTerms = text(input.cancellation_terms, 4000)

    if (input.tin !== undefined) {
      const tin = text(input.tin, 20).replace(/\s/g, '')

      if (tin && !TIN_PATTERN.test(tin)) throw new BadRequestException('The TIN must be 9 digits, or 14 digits for a PINFL')

      operator.tin = tin
    }

    if (input.api_key !== undefined) {
      operator.apiKey = input.api_key === null ? '' : (text(input.api_key, 500) || operator.apiKey)
    }

    if (input.api_secret !== undefined) {
      operator.apiSecret = input.api_secret === null ? '' : (text(input.api_secret, 500) || operator.apiSecret)
    }

    if (input.contract_rates !== undefined) operator.contractRates = contractRatesOf(input.contract_rates, cleanContractRates(operator.contractRates))

    operator.updatedAt = new Date()

    await this.operators.save(operator)

    return this.toPayload(operator, (await this.siteRates(operator.slug)).get(operator.slug) ?? null)
  }

  private async siteRates(slug?: string): Promise<Map<string, ISiteRates>> {
    const query = this.rates
      .createQueryBuilder('r')
      .select(['r.operator AS operator', 'r.currency AS currency', 'r.rate AS rate', "to_char(r.day, 'YYYY-MM-DD') AS day", 'r.captured_at AS captured_at'])
      .distinctOn(['r.operator', 'r.currency'])
      .orderBy('r.operator')
      .addOrderBy('r.currency')
      .addOrderBy('r.day', 'DESC')
      .addOrderBy('r.captured_at', 'DESC')

    if (slug) query.where('r.operator = :slug', { slug })

    const rows: Array<IStoredRate & { operator: string }> = await query.getRawMany().catch(() => [])
    const grouped = new Map<string, IStoredRate[]>()

    for (const row of rows) grouped.set(row.operator, [...(grouped.get(row.operator) ?? []), row])

    return new Map([...grouped].flatMap(([operator, list]) => {
      const site = siteRatesOf(list)

      return site ? [[operator, site] as const] : []
    }))
  }

  private toPayload(row: OperatorEntity, site: ISiteRates | null): IOperatorPayload {
    return {
      uuid: row.id,
      slug: row.slug,
      name: row.name,
      is_enabled: row.isEnabled,
      connection: row.connection,
      site_url: row.siteUrl,
      api_base_url: row.apiBaseUrl,
      api_login: row.apiLogin,
      has_api_key: Boolean(row.apiKey),
      has_api_secret: Boolean(row.apiSecret),
      note: row.note,
      cancellation_terms: row.cancellationTerms ?? '',
      tin: row.tin,
      position: row.position,
      updated_at: row.updatedAt.toISOString(),
      contract_rates: cleanContractRates(row.contractRates),
      site_rates: site,
    }
  }
}
