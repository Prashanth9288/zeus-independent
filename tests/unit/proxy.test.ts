import { createHmac } from 'node:crypto'

import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import * as proxyModule from '@/proxy'
import { proxy } from '@/proxy'
import { guardRequest, readPageGuardMode } from '@/server/security/page-guard'

// B-2.4: the request guard. Done when: a direct request to a page on the production setting without a valid signature
// is refused (403) while a signed one is served. Staging swaps in a shared password; local development is open.
const SECRET = 'test-proxy-secret-not-real'
const PASSWORD = 'test-staging-password-not-real'

function signedQuery(path = '/', extra = '', nowS = Math.floor(Date.now() / 1000)): string {
  const params: [string, string][] = [
    ['logged_in_customer_id', ''],
    ['path_prefix', '/apps/zi'],
    ['shop', 'zeus-test.myshopify.com'],
    ['timestamp', String(nowS)],
  ]
  const message = params.map(([k, v]) => `${k}=${v}`).sort().join('')
  const signature = createHmac('sha256', SECRET).update(message).digest('hex')
  const query = [...params, ['signature', signature]].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')
  return `http://origin.test${path}?${query}${extra}`
}
const get = (url: string, headers: Record<string, string> = {}) => proxy(new NextRequest(url, { headers }))
const passes = (res: Response) => res.headers.get('x-middleware-next') === '1'
const basic = (password: string) => `Basic ${Buffer.from(`anyone:${password}`).toString('base64')}`

function production(env: Record<string, string> = {}) {
  vi.stubEnv('NODE_ENV', 'production')
  vi.stubEnv('ZI_PAGE_GUARD', '')
  vi.stubEnv('SHOPIFY_APP_PROXY_SECRET', SECRET)
  vi.stubEnv('SHOPIFY_APP_PROXY_SECRET_PREVIOUS', '')
  vi.stubEnv('ZI_STAGING_PASSWORD', '')
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v)
}
// The password limits live in the module's memory; each test starts two minutes after the last, so none waits on another.
let minute = 0
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(Date.UTC(2026, 11, 21) + (minute += 2) * 60_000)
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.useRealTimers()
})

describe('which guard runs', () => {
  it('checks the signature unless told otherwise, wherever it runs; only an explicit "off" opens this computer', () => {
    expect(readPageGuardMode({ NODE_ENV: 'production' })).toBe('signature')
    // A host that runs the built app with NODE_ENV=development must not end up open (review finding).
    expect(readPageGuardMode({ NODE_ENV: 'development' })).toBe('signature')
    expect(readPageGuardMode({})).toBe('signature')
    expect(readPageGuardMode({ NODE_ENV: 'development', ZI_PAGE_GUARD: 'off' })).toBe('off')
    expect(readPageGuardMode({ NODE_ENV: 'test', ZI_PAGE_GUARD: 'off' })).toBe('off')
    expect(readPageGuardMode({ NODE_ENV: 'production', ZI_PAGE_GUARD: 'password' })).toBe('password')
    expect(readPageGuardMode({ NODE_ENV: 'development', ZI_PAGE_GUARD: 'password' })).toBe('password')
  })

  it('never opens production: "off" or a misspelling there still checks the signature', () => {
    expect(readPageGuardMode({ NODE_ENV: 'production', ZI_PAGE_GUARD: 'off' })).toBe('signature')
    expect(readPageGuardMode({ NODE_ENV: 'production', ZI_PAGE_GUARD: 'pasword' })).toBe('signature')
  })
})

describe('production (signature)', () => {
  it('refuses a direct page request without a signature with 403, noindex and no caching', async () => {
    production()
    const res = await get('http://origin.test/')
    expect(res.status).toBe(403)
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow')
    expect(res.headers.get('cache-control')).toBe('no-store')
  })

  it('serves a request Shopify signed, on any page', async () => {
    production()
    expect(passes(await get(signedQuery('/')))).toBe(true)
    expect(passes(await get(signedQuery('/brands/rolex', '&page=2')))).toBe(false) // a parameter added after signing
    expect(passes(await get(signedQuery('/brands/rolex')))).toBe(true)
  })

  it('refuses a stale signature and a wrong one', async () => {
    production()
    expect((await get(signedQuery('/', '', Math.floor(Date.now() / 1000) - 600))).status).toBe(403)
    expect((await get(signedQuery('/').replace(/signature=[0-9a-f]{4}/, 'signature=0000'))).status).toBe(403)
  })

  it('is a setup fault (500), never an open door, when the secret is missing', async () => {
    production({ SHOPIFY_APP_PROXY_SECRET: '' })
    expect((await get(signedQuery('/'))).status).toBe(500)
  })

  it('guards look-alike paths: a prefix, a case change, a doubled slash or an encoded letter is still a page', async () => {
    production()
    for (const path of ['/administrator', '/ADMIN', '//admin', '/%61dmin', '/apiX', '/api-docs', '/_next/data/build/brands.json', '/_nextX/static/a.js', '/favicon.icoX']) {
      expect((await get(`http://origin.test${path}`)).status, path).toBe(403)
    }
  })

  it('guards every /_next/ path except the built files and the image optimiser, as the raw path arrives', () => {
    const env = { NODE_ENV: 'production', SHOPIFY_APP_PROXY_SECRET: SECRET }
    const at = (pathname: string) => guardRequest({ pathname, rawQuery: '', authorization: null, clientAddress: 'x' }, env, Date.now())
    expect(at('/_next/data/build/brands.json')).toMatchObject({ pass: false, status: 403 })
    expect(at('/_next/staticX/a.js')).toMatchObject({ pass: false, status: 403 })
    expect(at('/_next/static/chunks/a.js')).toEqual({ pass: true })
    expect(at('/_next/image')).toEqual({ pass: true })
  })

  it('only accepts our own store once its name is set', async () => {
    production({ SHOPIFY_APP_PROXY_SHOP: 'zeus-live.myshopify.com' })
    expect((await get(signedQuery('/'))).status).toBe(403) // signed for zeus-test.myshopify.com
    production({ SHOPIFY_APP_PROXY_SHOP: 'zeus-test.myshopify.com' })
    expect(passes(await get(signedQuery('/')))).toBe(true)
  })

  it('leaves the admin, the API, the health check, the click route and static files to their own rules', async () => {
    production()
    for (const path of ['/admin', '/admin/collections/watches', '/api/users/me', '/api/health', '/api/enquiry-click', '/_next/static/chunks/main.js', '/_next/image?url=%2Fa.jpg&w=64&q=75', '/favicon.ico']) {
      expect(passes(await get(`http://origin.test${path}`))).toBe(true)
    }
  })

  it('never serves the admin or the private API through the App Proxy (/apps/zi)', async () => {
    production()
    expect((await get(signedQuery('/admin'))).status).toBe(403)
    expect((await get(signedQuery('/admin/login'))).status).toBe(403)
    expect((await get(signedQuery('/api/users/me'))).status).toBe(403)
    expect((await get('http://origin.test/admin?path_prefix=%2Fapps%2Fzi')).status).toBe(403)
    expect(passes(await get(signedQuery('/api/enquiry-click')))).toBe(true)
  })
})

describe('staging (shared password)', () => {
  it('asks for the password, refuses a wrong one, and lets the right one through', async () => {
    production({ ZI_PAGE_GUARD: 'password', ZI_STAGING_PASSWORD: PASSWORD })
    const none = await get('http://origin.test/')
    expect(none.status).toBe(401)
    expect(none.headers.get('www-authenticate')).toMatch(/^Basic realm=/)
    expect(await none.text()).toMatch(/password/i)
    expect((await get('http://origin.test/', { authorization: basic('wrong') })).status).toBe(401)
    expect(passes(await get('http://origin.test/', { authorization: basic(PASSWORD) }))).toBe(true)
  })

  it('does not accept a Shopify signature in place of the password', async () => {
    production({ ZI_PAGE_GUARD: 'password', ZI_STAGING_PASSWORD: PASSWORD })
    expect((await get(signedQuery('/'))).status).toBe(401)
  })

  it('is a setup fault (500) when no password is set', async () => {
    production({ ZI_PAGE_GUARD: 'password' })
    expect((await get('http://origin.test/')).status).toBe(500)
  })

  it('accepts the password whatever the case of the word Basic', async () => {
    production({ ZI_PAGE_GUARD: 'password', ZI_STAGING_PASSWORD: PASSWORD })
    const lower = basic(PASSWORD).replace('Basic', 'basic')
    expect(passes(await get('http://origin.test/', { authorization: lower, 'x-real-ip': '198.51.100.9' }))).toBe(true)
  })

  it('counts the address the host saw, not one the visitor wrote in front of it', async () => {
    production({ ZI_PAGE_GUARD: 'password', ZI_STAGING_PASSWORD: PASSWORD })
    let limited = 0
    for (let i = 0; i < 30; i++) {
      // A visitor can write anything at the start of X-Forwarded-For; the host appends the real address at the end.
      const res = await get('http://origin.test/', { 'x-forwarded-for': `10.9.9.${i}, 198.51.100.50`, authorization: basic(`guess-${i}`) })
      if (res.status === 429) limited++
    }
    expect(limited).toBeGreaterThan(0)
  })

  it('slows a flood spread over many addresses too', async () => {
    production({ ZI_PAGE_GUARD: 'password', ZI_STAGING_PASSWORD: PASSWORD })
    let limited = 0
    for (let i = 0; i < 150; i++) {
      const res = await get('http://origin.test/', { 'x-real-ip': `192.0.2.${i}`, authorization: basic(`spread-${i}`) })
      if (res.status === 429) limited++
    }
    expect(limited).toBeGreaterThan(0)
  })

  it('slows a password flood from one address', async () => {
    production({ ZI_PAGE_GUARD: 'password', ZI_STAGING_PASSWORD: PASSWORD })
    const from = { 'x-real-ip': '203.0.113.77' }
    let limited = 0
    for (let i = 0; i < 30; i++) {
      const res = await get('http://origin.test/', { ...from, authorization: basic(`guess-${i}`) })
      if (res.status === 429) limited++
    }
    expect(limited).toBeGreaterThan(0)
    // While it waits, even the right password from that address is refused, so guessing gains nothing.
    expect((await get('http://origin.test/', { ...from, authorization: basic(PASSWORD) })).status).toBe(429)
    // Another address is not affected.
    expect(passes(await get('http://origin.test/', { 'x-real-ip': '203.0.113.78', authorization: basic(PASSWORD) }))).toBe(true)
  })

  it('counts IPv6 per /64, so changing the last part of the address does not reset the count', async () => {
    production({ ZI_PAGE_GUARD: 'password', ZI_STAGING_PASSWORD: PASSWORD })
    for (let i = 0; i < 30; i++) {
      await get('http://origin.test/', { 'x-real-ip': `2001:db8:77:1::${i.toString(16)}`, authorization: basic(`v6-${i}`) })
    }
    expect((await get('http://origin.test/', { 'x-real-ip': '2001:db8:77:1::ffff', authorization: basic(PASSWORD) })).status).toBe(429)
    expect(passes(await get('http://origin.test/', { 'x-real-ip': '2001:db8:77:2::1', authorization: basic(PASSWORD) }))).toBe(true)
  })
})

describe('local development', () => {
  it('lets every request through once ZI_PAGE_GUARD=off', async () => {
    vi.stubEnv('NODE_ENV', 'development')
    vi.stubEnv('ZI_PAGE_GUARD', 'off')
    expect(passes(await get('http://origin.test/'))).toBe(true)
  })
})

describe('which requests reach the guard', () => {
  it('every request: no matcher, so a look-alike path cannot skip the guard (the guard itself lets built files pass)', () => {
    expect('config' in proxyModule).toBe(false)
  })
})
