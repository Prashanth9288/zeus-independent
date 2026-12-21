import { createHmac } from 'node:crypto'

import { NextRequest } from 'next/server'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { config, proxy } from '@/proxy'
import { readPageGuardMode } from '@/server/security/page-guard'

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
afterEach(() => vi.unstubAllEnvs())

describe('which guard runs', () => {
  it('production checks the signature unless told otherwise; development is open', () => {
    expect(readPageGuardMode({ NODE_ENV: 'production' })).toBe('signature')
    expect(readPageGuardMode({ NODE_ENV: 'development' })).toBe('off')
    expect(readPageGuardMode({ NODE_ENV: 'test' })).toBe('off')
    expect(readPageGuardMode({ NODE_ENV: 'production', ZI_PAGE_GUARD: 'password' })).toBe('password')
    expect(readPageGuardMode({ NODE_ENV: 'development', ZI_PAGE_GUARD: 'signature' })).toBe('signature')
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

  it('leaves the admin, the API, the health check, the click route and static files to their own rules', async () => {
    production()
    for (const path of ['/admin', '/admin/collections/watches', '/api/users/me', '/api/health', '/api/enquiry-click', '/_next/static/chunks/main.js', '/favicon.ico']) {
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

  it('slows a password flood from one address', async () => {
    production({ ZI_PAGE_GUARD: 'password', ZI_STAGING_PASSWORD: PASSWORD })
    const from = { 'x-forwarded-for': '203.0.113.77' }
    let limited = 0
    for (let i = 0; i < 30; i++) {
      const res = await get('http://origin.test/', { ...from, authorization: basic(`guess-${i}`) })
      if (res.status === 429) limited++
    }
    expect(limited).toBeGreaterThan(0)
    // While it waits, even the right password from that address is refused, so guessing gains nothing.
    expect((await get('http://origin.test/', { ...from, authorization: basic(PASSWORD) })).status).toBe(429)
    // Another address is not affected.
    expect(passes(await get('http://origin.test/', { 'x-forwarded-for': '203.0.113.78', authorization: basic(PASSWORD) }))).toBe(true)
  })
})

describe('local development', () => {
  it('lets every request through', async () => {
    vi.stubEnv('NODE_ENV', 'development')
    vi.stubEnv('ZI_PAGE_GUARD', '')
    expect(passes(await get('http://origin.test/'))).toBe(true)
  })
})

describe('matcher', () => {
  it('skips the built files and images so they never reach the guard', () => {
    expect(config.matcher).toEqual(['/((?!_next/static|_next/image|favicon.ico).*)'])
  })
})
