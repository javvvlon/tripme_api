import 'reflect-metadata'
import { MODULE_METADATA } from '@nestjs/common/constants'
import { SuppliersModule } from '../suppliers.module'
import type { ISupplier } from '../base/contracts'

type SupplierClass = new (transport: never, routes: never) => ISupplier

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export function supplierClasses(): SupplierClass[] {
  const providers = (Reflect.getMetadata(MODULE_METADATA.PROVIDERS, SuppliersModule) ?? []) as unknown[]

  return providers.filter((provider): provider is SupplierClass =>
    typeof provider === 'function' && provider.name.endsWith('Supplier'))
}

export function registeredSuppliers(): ISupplier[] {
  return supplierClasses().map(Supplier => new Supplier({} as never, {} as never))
}
