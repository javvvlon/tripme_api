import { join } from 'node:path'
import type { CacheService } from '~/shared/cache/cache.service'
import type { EsimProviderAdapter } from './esim-provider'
import { ESIMO_API_URL, EsimoProvider, fetchEsimoPackages } from './esimo.provider'
import { EsimProviderCode, esimProviderCodes } from './provider.config'
import { SandboxEsimProvider } from './sandbox.provider'
import { Sup022Adapter } from './sup022.provider'
import { FixtureSup022Source, HttpSup022Source } from './sup022.source'

const sup022 = (cache: CacheService): EsimProviderAdapter | null => {
  if (process.env.ESIM_SUP022_FIXTURES === '1') return new Sup022Adapter(new FixtureSup022Source(join(__dirname, 'fixtures', 'sup-022')), cache)

  const url = process.env.ESIM_SUP022_URL?.trim()

  return url ? new Sup022Adapter(new HttpSup022Source(url, process.env.ESIM_SUP022_TOKEN?.trim() || null), cache) : null
}

const FACTORIES: Record<EsimProviderCode, (cache: CacheService) => EsimProviderAdapter | null> = {
  [EsimProviderCode.Sup022]: sup022,
  [EsimProviderCode.Affiliate]: cache => new EsimoProvider(() => fetchEsimoPackages(process.env.ESIMO_API_URL?.trim() || ESIMO_API_URL), cache),
  [EsimProviderCode.Sandbox]: () => new SandboxEsimProvider(),
}

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
export function esimAdaptersFromEnv(cache: CacheService): EsimProviderAdapter[] {
  return esimProviderCodes()
    .map(code => FACTORIES[code](cache))
    .filter((adapter): adapter is EsimProviderAdapter => adapter !== null)
}
