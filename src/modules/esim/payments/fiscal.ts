/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export interface IEsimFiscalCodes {
  productCode: string
  packageCode: string
  vatPercent: number
}

export function esimFiscalCodes(env: NodeJS.ProcessEnv = process.env): IEsimFiscalCodes | null {
  const productCode = env.ESIM_SPIC?.trim() ?? ''
  const packageCode = env.ESIM_PACKAGE_CODE?.trim() ?? ''
  const vat = env.ESIM_VAT_PERCENT?.trim() ?? ''
  const vatPercent = Number(vat)

  if (!/^\d{17}$/.test(productCode) || !/^\d{1,20}$/.test(packageCode)) return null
  if (!vat || !Number.isInteger(vatPercent) || vatPercent < 0 || vatPercent > 100) return null

  return { productCode, packageCode, vatPercent }
}

export const isPrincipalTin = (tin: string): boolean => /^(\d{9}|\d{14})$/.test(tin)
