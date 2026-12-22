import { afterEach, describe, expect, it, vi } from 'vitest'
import { CacheService } from '~/shared/cache/cache.service'
import { esimAffiliateOn } from '../esim.links'
import { esimProviderCodes, esimSupplierSlug } from './provider.config'
import { esimAdaptersFromEnv } from './provider.factory'

/**
 * @author Javlon Khalimjonov <khalimjanov2000@gmail.com>
 */
afterEach(() => {
  vi.unstubAllEnvs()
})

const adapters = () => esimAdaptersFromEnv(new CacheService()).map(adapter => adapter.code)

describe('ESIM_PROVIDERS', () => {
  it('hides eSIM when nothing is listed, whatever the old switches say', () => {
    vi.stubEnv('ESIM_PROVIDERS', '')
    vi.stubEnv('ESIM_PROVIDER', 'legacy')
    vi.stubEnv('ESIM_SANDBOX', '1')

    expect(adapters()).toEqual([])
    expect(esimAffiliateOn()).toBe(false)
  })

  it('never falls back to the affiliate catalogue', () => {
    vi.stubEnv('ESIM_PROVIDERS', 'sup-022')
    vi.stubEnv('ESIM_SUP022_URL', '')
    vi.stubEnv('ESIM_SUP022_FIXTURES', '')

    expect(adapters()).toEqual([])
    expect(esimAffiliateOn()).toBe(false)
  })

  it('reads a list, ignores unknown names and repeats', () => {
    expect(esimProviderCodes({ ESIM_PROVIDERS: ' SUP-022, sandbox,sup-022, other ' })).toEqual(['sup-022', 'sandbox'])
  })

  it('shows the affiliate catalogue only when it is named alone', () => {
    expect(esimProviderCodes({ ESIM_PROVIDERS: 'esimo' })).toEqual(['esimo'])
    expect(esimProviderCodes({ ESIM_PROVIDERS: 'esimo,sup-022' })).toEqual(['sup-022'])
  })

  it('names the supplier of a request', () => {
    expect(esimSupplierSlug({ ESIM_PROVIDERS: 'sandbox,sup-022' })).toBe('sup-022')
    expect(esimSupplierSlug({ ESIM_PROVIDERS: 'sandbox' })).toBeNull()
  })
})
