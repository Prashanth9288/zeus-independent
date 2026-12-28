// A-3.3: which store the redirect script may change. The dev store unless the run says --live; a dry run makes no request
// at all and gets no token.
import { describe, expect, it } from 'vitest'

import { RedirectRefused, resolveRedirectTarget, runRedirects, type RedirectDeps } from '@/server/shopify/redirects'

import { fakeStore } from './fake-store'

const env = {
  SHOPIFY_DEV_SHOP: 'made-up-dev.myshopify.com',
  SHOPIFY_DEV_WRITE_TOKEN: 'made-up-dev-token',
  SHOPIFY_SHOP: 'made-up-live.myshopify.com',
  SHOPIFY_LIVE_WRITE_TOKEN: 'made-up-live-token',
}
const code = (fn: () => unknown) => {
  try {
    fn()
  } catch (error) {
    expect(error).toBeInstanceOf(RedirectRefused)
    return (error as RedirectRefused).code
  }
  return null
}

describe('the redirect script and the live store', () => {
  it('writes to the dev store by default', () => {
    expect(resolveRedirectTarget({ live: false, apply: true }, env)).toEqual({
      mode: 'dev',
      shop: 'made-up-dev.myshopify.com',
      token: 'made-up-dev-token',
    })
  })

  it('refuses a live shop without --live', () => {
    expect(code(() => resolveRedirectTarget({ live: false, apply: true }, { ...env, SHOPIFY_DEV_SHOP: env.SHOPIFY_SHOP }))).toBe(
      'dev-is-live',
    )
  })

  it('cannot tell the dev store from the live one without both names, so it does not write', () => {
    expect(code(() => resolveRedirectTarget({ live: false, apply: true }, { ...env, SHOPIFY_SHOP: '' }))).toBe('live-shop-missing')
  })

  it('reaches the live store only with --live and the live token', () => {
    expect(resolveRedirectTarget({ live: true, apply: true }, env)).toEqual({
      mode: 'live',
      shop: 'made-up-live.myshopify.com',
      token: 'made-up-live-token',
    })
    expect(code(() => resolveRedirectTarget({ live: true, apply: true }, { ...env, SHOPIFY_LIVE_WRITE_TOKEN: undefined }))).toBe(
      'token-missing',
    )
  })

  it('gives a dry run no token', () => {
    expect(resolveRedirectTarget({ live: true, apply: false }, env).token).toBeNull()
  })

  it('refuses a shop that is not a plain .myshopify.com name', () => {
    expect(code(() => resolveRedirectTarget({ live: false, apply: true }, { ...env, SHOPIFY_DEV_SHOP: 'evil.example.com' }))).toBe(
      'bad-shop',
    )
  })

  // Issue 95, point 1: written this way, the live name never equals the dev name, even when both are the same shop.
  it.each(['https://made-up-dev.myshopify.com', 'Made-Up-Dev.myshopify.com', 'made-up-dev.myshopify.com/', 'made-up-dev'])(
    'refuses every run when the live shop is written as %j, because the two names could not be compared',
    (written) => {
      expect(code(() => resolveRedirectTarget({ live: false, apply: true }, { ...env, SHOPIFY_SHOP: written }))).toBe('bad-shop')
    },
  )

  it('sends the token only to that shop, follows no redirect, and never prints it', async () => {
    const { store, fetch } = fakeStore({
      brands: [{ id: 'gid://shopify/Metaobject/1', handle: 'atelier', status: 'ACTIVE' }],
      hubPublished: false,
    })
    const printed: string[] = []
    const texts: Record<string, string> = {
      'export/metaobjects/zi_brand.jsonl': '{"id":"gid://shopify/Metaobject/1","handle":"atelier","fields":[]}\n',
      'export/metaobjects/zi_watch.jsonl': '',
      'extract/brands.jsonl': '{"handle":"atelier","sourceHandle":"atelier","status":"active"}\n',
      'extract/watches.jsonl': '',
    }
    const deps: RedirectDeps = {
      env,
      fetch: async (url, init) => {
        const real = await fetch(url, init)
        const name = JSON.parse(init.body as string).query
        // A store that echoes the token back in an error.
        if (name.includes('ZiRedirectCreate')) {
          return { status: 200, text: async () => JSON.stringify({ errors: [{ message: 'bad made-up-dev-token here' }] }) }
        }
        return real
      },
      sleep: async () => {},
      readText: async (path) => texts[path.replace(/\\/g, '/')] ?? null,
      writeText: async () => {},
      appendLine: async () => {},
      log: (line) => printed.push(line),
      fail: (line) => printed.push(line),
    }
    expect(await runRedirects(['--export', 'export', '--extract', 'extract', '--apply'], deps)).toBe(1)
    expect(printed.join('\n')).not.toContain('made-up-dev-token')
    expect(store.requests.every((r) => r.url.startsWith('https://made-up-dev.myshopify.com/admin/api/'))).toBe(true)
    expect(store.requests.every((r) => r.redirect === 'manual')).toBe(true)
  })
})
