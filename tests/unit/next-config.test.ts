import { describe, expect, it } from 'vitest'

import nextConfig from '../../next.config'
import { securityHeaders } from '@/lib/security-headers'

// B-2.4: next.config.ts returns securityHeaders() for every path, so the list reaches every response.
describe('next.config.ts headers', () => {
  it('returns the security headers for every path', async () => {
    expect(typeof nextConfig.headers).toBe('function')
    const rules = await nextConfig.headers!()
    const everyPath = rules.find((rule) => rule.source === '/:path*')
    expect(everyPath).toBeDefined()
    expect(everyPath!.headers).toEqual(securityHeaders())
    expect(everyPath!.headers.length).toBeGreaterThan(0)
  })
  it("keeps Payload's own headers and does not advertise the software (no X-Powered-By)", async () => {
    const rules = await nextConfig.headers!()
    const keys = rules.flatMap((rule) => rule.headers.map((h) => h.key.toLowerCase()))
    expect(keys).toContain('accept-ch')
    expect(keys).not.toContain('x-powered-by')
    expect(nextConfig.poweredByHeader).toBe(false)
  })

  it('lets the request guard see the query exactly as Shopify signed it (Next would strip _rsc first)', () => {
    expect(nextConfig.skipProxyUrlNormalize).toBe(true)
  })
})
