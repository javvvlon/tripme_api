import { Inject, Injectable, Logger } from '@nestjs/common'
import type { OnModuleInit } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { OperatorEntity } from '~/modules/operators/operator.entity'
import { STAFF_ROLES } from '~/modules/auth/rules/access.rules'
import type { UserRole } from '~/modules/auth/contracts/auth'
import { operatorTermsOf } from '~/shared/helpers/brand'
import { SUPPLIERS } from '../base/tokens'
import type { ISupplier } from '../base/contracts'
import { aliasKey, hostTerms, SupplierPrivacy } from './supplier-privacy'

const REFRESH_MS = 10 * 60 * 1000

type OperatorNaming = Pick<OperatorEntity, 'slug' | 'name' | 'tin' | 'siteUrl' | 'apiBaseUrl'>

export const isStaffRole = (role: UserRole | string | null | undefined): boolean =>
  Boolean(role) && STAFF_ROLES.includes(role as UserRole)

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
@Injectable()
export class SupplierPrivacyService implements OnModuleInit {
  private readonly logger = new Logger(SupplierPrivacyService.name)
  private current: SupplierPrivacy
  private loadedAt = 0
  private loading: Promise<void> | null = null
  private operatorNames = new Map<string, string>()

  constructor(
    @Inject(SUPPLIERS) private readonly suppliers: ISupplier[],
    @InjectRepository(OperatorEntity) private readonly operators: Repository<OperatorEntity>,
  ) {
    this.current = this.build([])
  }

  async onModuleInit(): Promise<void> {
    await this.refresh()
  }

  privacy(): SupplierPrivacy {
    if (Date.now() - this.loadedAt > REFRESH_MS) void this.refresh()

    return this.current
  }

  forViewer<T>(value: T, staff: boolean): T {
    return staff ? value : this.privacy().scrub(value)
  }

  supplierName(id: string | null | undefined): string | null {
    return this.suppliers.find(supplier => supplier.ref.id === id)?.ref.name ?? null
  }

  operatorName(slug: string): string | null {
    return this.operatorNames.get(slug) ?? null
  }

  private refresh(): Promise<void> {
    this.loading ??= this.operators
      .find({ select: { slug: true, name: true, tin: true, siteUrl: true, apiBaseUrl: true } })
      .then((rows) => {
        this.current = this.build(rows)
        this.operatorNames = new Map(rows.map(row => [row.slug, row.name]))
        this.loadedAt = Date.now()
      })
      .catch((error: unknown) => {
        this.loadedAt = Date.now() - REFRESH_MS + 60_000
        this.logger.warn(`operator names not loaded: ${error instanceof Error ? error.message : String(error)}`)
      })
      .finally(() => {
        this.loading = null
      })

    return this.loading
  }

  private build(rows: OperatorNaming[]): SupplierPrivacy {
    const coded = this.suppliers.map(supplier => ({
      name: supplier.ref.name,
      slug: supplier.ref.id,
      urls: [(supplier as unknown as { baseUrl?: string }).baseUrl, (supplier as unknown as { linkUrl?: string }).linkUrl],
    }))

    const ids = [...coded.map(item => item.slug), ...rows.map(row => row.slug)]
    const terms = [
      ...operatorTermsOf([...coded, ...rows]),
      ...hostTerms([...coded.flatMap(item => item.urls), ...rows.flatMap(row => [row.siteUrl, row.apiBaseUrl])]),
    ]

    return new SupplierPrivacy(ids, terms, aliasKey())
  }
}
