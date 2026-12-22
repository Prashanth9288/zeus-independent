import type { Config } from 'payload'
import { describe, expect, it } from 'vitest'

import { plugins } from '@/plugins'
import { authCookieSettings, authHardeningPlugin, COOKIE_PREFIX } from '@/plugins/auth-hardening'
import { AUTH_LIMITS, checkAuthRequest, createAuthLimits } from '@/server/security/auth-limits'
import { clientAddress, limitKey } from '@/server/security/client-address'

// B-2.4, go-live item 1: the config-wide sign-in settings, set by a plugin so payload.config.ts stays frozen. The
// accounts table's own part (no token in answers, the cookie flags) is checked against the running config in
// tests/integration/auth-hardening.int.test.ts.
const base = { collections: [{ slug: 'brands', fields: [] }], auth: { tokenExpiration: 7200 } } as unknown as Config

describe('authHardeningPlugin', () => {
  const out = authHardeningPlugin(base) as Config

  it('names the cookie with our own prefix (zi-token), not the one every Payload app shares', () => {
    expect(COOKIE_PREFIX).toBe('zi')
    expect(out.cookiePrefix).toBe('zi')
  })

  it('reads the sign-in token from the cookie only', () => {
    expect(out.auth?.jwtOrder).toEqual(['cookie'])
  })

  it('keeps the rest of the config and does not change the config it was given', () => {
    expect(out.collections).toBe(base.collections)
    expect((out.auth as { tokenExpiration?: number }).tokenExpiration).toBe(7200)
    expect(base.cookiePrefix).toBeUndefined()
    expect(base.auth?.jwtOrder).toBeUndefined()
  })

  it('is registered with the other plugins', () => {
    expect(plugins).toContain(authHardeningPlugin)
  })
})

describe('authCookieSettings (the cookie flags of the accounts table)', () => {
  it('is Secure once the admin has an https address, or in production', () => {
    expect(authCookieSettings({ ZI_SERVER_URL: 'https://admin.example.com' }).secure).toBe(true)
    expect(authCookieSettings({ NODE_ENV: 'production' }).secure).toBe(true)
  })

  it('is not Secure on this computer, where the admin answers on plain http', () => {
    expect(authCookieSettings({}).secure).toBe(false)
    expect(authCookieSettings({ NODE_ENV: 'development', ZI_SERVER_URL: 'http://localhost:3000' }).secure).toBe(false)
  })

  it('is always SameSite=Lax', () => {
    expect(authCookieSettings({}).sameSite).toBe('Lax')
  })
})

// Go-live item 2: sign-in attempts are rate limited per address, and forgot-password requests have a minimum interval.
describe('checkAuthRequest (go-live item 2)', () => {
  const T = 1_000_000

  it('lets ten sign-in attempts a minute through from one address and refuses the eleventh with 429', () => {
    const limits = createAuthLimits()
    for (let i = 0; i < AUTH_LIMITS.signInPerAddress.limit; i++) {
      expect(checkAuthRequest(limits, 'login', { address: '203.0.113.1', email: `a${i}@x.test` }, T + i)).toBeNull()
    }
    const refused = checkAuthRequest(limits, 'login', { address: '203.0.113.1', email: 'other@x.test' }, T + 20)
    expect(refused).toMatchObject({ status: 429 })
    expect(refused?.retryAfterS).toBeGreaterThan(0)
    expect(refused?.message).toMatch(/too many sign-in attempts/i)
    // Another address is not slowed, and the first may try again once the minute is over.
    expect(checkAuthRequest(limits, 'login', { address: '203.0.113.2', email: 'a@x.test' }, T + 20)).toBeNull()
    expect(checkAuthRequest(limits, 'login', { address: '203.0.113.1', email: 'a@x.test' }, T + 60_001)).toBeNull()
  })

  it('is set to ten sign-ins a minute, one reset email a minute per email, and five reset requests per ten minutes per address', () => {
    expect(AUTH_LIMITS).toEqual({
      signInPerAddress: { limit: 10, windowMs: 60_000 },
      resetPerEmail: { limit: 1, windowMs: 60_000 },
      resetPerAddress: { limit: 5, windowMs: 600_000 },
    })
  })

  it('refuses a second reset request for the same email within a minute, whatever its case or spaces', () => {
    const limits = createAuthLimits()
    expect(checkAuthRequest(limits, 'forgotPassword', { address: '203.0.113.3', email: 'Owner@X.test' }, T)).toBeNull()
    const again = checkAuthRequest(limits, 'forgotPassword', { address: '203.0.113.4', email: ' owner@x.test ' }, T + 1_000)
    expect(again).toMatchObject({ status: 429 })
    expect(again?.message).toMatch(/reset/i)
    expect(checkAuthRequest(limits, 'forgotPassword', { address: '203.0.113.4', email: 'owner@x.test' }, T + 60_001)).toBeNull()
  })

  it('refuses a sixth reset request from one address within ten minutes, even for different emails', () => {
    const limits = createAuthLimits()
    for (let i = 0; i < 5; i++) {
      expect(checkAuthRequest(limits, 'forgotPassword', { address: '203.0.113.5', email: `p${i}@x.test` }, T + i)).toBeNull()
    }
    expect(checkAuthRequest(limits, 'forgotPassword', { address: '203.0.113.5', email: 'p9@x.test' }, T + 10)).toMatchObject({ status: 429 })
  })

  it('a refused reset request does not use up the email\'s own interval', () => {
    const limits = createAuthLimits()
    for (let i = 0; i < 5; i++) checkAuthRequest(limits, 'forgotPassword', { address: '203.0.113.6', email: `q${i}@x.test` }, T)
    expect(checkAuthRequest(limits, 'forgotPassword', { address: '203.0.113.6', email: 'victim@x.test' }, T + 1)).not.toBeNull()
    expect(checkAuthRequest(limits, 'forgotPassword', { address: '203.0.113.7', email: 'victim@x.test' }, T + 2)).toBeNull()
  })

  it('leaves every other operation alone', () => {
    const limits = createAuthLimits()
    for (let i = 0; i < 30; i++) expect(checkAuthRequest(limits, 'update', { address: '203.0.113.8', email: 'a@x.test' }, T)).toBeNull()
  })
})

describe('clientAddress', () => {
  it("is the host's own x-real-ip, else the last x-forwarded-for hop (the one the host added), else unknown", () => {
    expect(clientAddress(new Headers({ 'x-real-ip': ' 198.51.100.9 ', 'x-forwarded-for': '1.1.1.1' }))).toBe('198.51.100.9')
    expect(clientAddress(new Headers({ 'x-forwarded-for': '6.6.6.6, 198.51.100.10' }))).toBe('198.51.100.10')
    expect(clientAddress(new Headers())).toBe('unknown')
  })
})

// Review fix: one IPv6 visitor usually holds a whole /64 (2^64 addresses), so limits count IPv6 per /64.
describe('limitKey', () => {
  it('counts an IPv6 address by its /64, however it is written', () => {
    expect(limitKey('2001:db8:1:2:aaaa:bbbb:cccc:dddd')).toBe('2001:db8:1:2::/64')
    expect(limitKey('2001:DB8:1:2::1')).toBe('2001:db8:1:2::/64')
    expect(limitKey('2001:db8::1')).toBe('2001:db8:0:0::/64')
    expect(limitKey('2001:0db8:0001:0002:0:0:0:9')).toBe('2001:db8:1:2::/64')
    expect(limitKey('::1')).toBe('0:0:0:0::/64')
  })

  it('keeps IPv4 (also when written inside IPv6) and anything else as it is', () => {
    expect(limitKey('198.51.100.7')).toBe('198.51.100.7')
    expect(limitKey('::ffff:198.51.100.7')).toBe('198.51.100.7')
    expect(limitKey('unknown')).toBe('unknown')
  })
})
