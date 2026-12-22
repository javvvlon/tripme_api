/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export enum EsimProviderCode {
  Sup022 = 'sup-022',
  Affiliate = 'esimo',
  Sandbox = 'sandbox',
}

const KNOWN = Object.values(EsimProviderCode)

export function esimProviderCodes(env: NodeJS.ProcessEnv = process.env): EsimProviderCode[] {
  const asked = (env.ESIM_PROVIDERS ?? '').split(',').map(code => code.trim().toLowerCase())
  const codes = [...new Set(asked)].filter((code): code is EsimProviderCode => KNOWN.includes(code as EsimProviderCode))
  const own = codes.filter(code => code !== EsimProviderCode.Affiliate)

  return own.length ? own : codes
}

export const isAffiliateOnly = (codes: string[]): boolean => codes.length === 1 && codes[0] === EsimProviderCode.Affiliate

export function esimSupplierSlug(env: NodeJS.ProcessEnv = process.env): string | null {
  return esimProviderCodes(env).find(code => code !== EsimProviderCode.Sandbox) ?? null
}
