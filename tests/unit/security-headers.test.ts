import { describe, expect, it } from 'vitest'

import { buildSecurityHeaders, isIndexingOn, securityHeaders } from '@/lib/security-headers'

// B-2.4 (P2-31): the headers every response carries. Done when: a framed admin page is refused, and the noindex
// header is sent while the indexing switch is off and gone when it is on.
const asMap = (list: { key: string; value: string }[]) => new Map(list.map((h) => [h.key.toLowerCase(), h.value]))

describe('security headers', () => {
  it('another site may not frame any page, the admin included (both the old and the new header)', () => {
    const headers = asMap(buildSecurityHeaders(false))
    expect(headers.get('x-frame-options')).toBe('SAMEORIGIN')
    expect(headers.get('content-security-policy')).toBe("frame-ancestors 'self'")
  })

  it('the policy limits only who may frame us, so the Instagram embed (B-2.7) still loads', () => {
    const csp = asMap(buildSecurityHeaders(false)).get('content-security-policy') ?? ''
    expect(csp).not.toMatch(/default-src|frame-src|child-src|script-src/)
  })

  it('sends noindex, nofollow while indexing is off', () => {
    expect(asMap(buildSecurityHeaders(false)).get('x-robots-tag')).toBe('noindex, nofollow')
  })

  it('sends no robots header once indexing is on, and keeps the others', () => {
    const on = asMap(buildSecurityHeaders(true))
    expect(on.has('x-robots-tag')).toBe(false)
    expect(on.get('x-frame-options')).toBe('SAMEORIGIN')
  })

  it('stops browsers guessing file types and keeps full addresses on this site', () => {
    const headers = asMap(buildSecurityHeaders(false))
    expect(headers.get('x-content-type-options')).toBe('nosniff')
    expect(headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin')
  })

  it('names each header once', () => {
    for (const indexing of [false, true]) {
      const keys = buildSecurityHeaders(indexing).map((h) => h.key.toLowerCase())
      expect(new Set(keys).size).toBe(keys.length)
    }
  })

  it('securityHeaders() reads the one switch, which stays off until the owner approves launch (AP-31)', () => {
    expect(isIndexingOn()).toBe(false)
    expect(securityHeaders()).toEqual(buildSecurityHeaders(false))
  })
})
