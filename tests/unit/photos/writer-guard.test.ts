// A-2.6 (AP-19, AP-41): the guard in front of the Shopify Files writer. The writer is allowed to change only the dev
// store. It may touch the live store only when the person running it gives the explicit --live flag AND the brand has
// its own entry in the allow-list (one entry per owner yes, never a wildcard) AND the live token is set. Without
// --apply nothing is uploaded at all (a dry run).
//
// No test here makes a request or reads a real setting: the settings are passed in as plain objects, with made-up
// values.
import { describe, expect, it } from 'vitest'

import { LIVE_BRAND_ALLOW_LIST } from '@/server/photos/live-allow-list'
import { WriteRefused, resolveWriteTarget } from '@/server/photos/write-guard'

const DEV = 'zi-dev-test.myshopify.com'
const LIVE = 'zi-live-shop.myshopify.com'
const DEV_TOKEN = 'dev-token-made-up-0001'
const LIVE_TOKEN = 'live-token-made-up-0002'

const env = {
  SHOPIFY_DEV_SHOP: DEV,
  SHOPIFY_DEV_WRITE_TOKEN: DEV_TOKEN,
  SHOPIFY_SHOP: LIVE,
  SHOPIFY_LIVE_WRITE_TOKEN: LIVE_TOKEN,
}
const request = { brand: 'sample-atelier', live: false, apply: true }
const refusal = (fn: () => unknown): WriteRefused => {
  try {
    fn()
  } catch (error) {
    expect(error).toBeInstanceOf(WriteRefused)
    return error as WriteRefused
  }
  throw new Error('expected the guard to refuse')
}

describe('the allow-list shipped in the repository', () => {
  it('is empty until the owner says yes for a brand (AP-41), and never holds a wildcard', () => {
    expect(LIVE_BRAND_ALLOW_LIST).toEqual([])
    for (const entry of LIVE_BRAND_ALLOW_LIST) expect(entry).toMatch(/^[a-z0-9][a-z0-9_-]*$/)
  })
})

describe('the dev store (the default)', () => {
  it('writes to the dev store with the dev token', () => {
    expect(resolveWriteTarget(request, env)).toEqual({ mode: 'dev', shop: DEV, token: DEV_TOKEN, apply: true })
  })

  it('is a dry run without --apply: no token is handed out', () => {
    expect(resolveWriteTarget({ ...request, apply: false }, env)).toEqual({ mode: 'dev', shop: DEV, token: null, apply: false })
  })

  it('needs no token for a dry run, and needs the dev token to apply', () => {
    const { SHOPIFY_DEV_WRITE_TOKEN: _token, ...noToken } = env
    expect(resolveWriteTarget({ ...request, apply: false }, noToken).token).toBeNull()
    expect(refusal(() => resolveWriteTarget(request, noToken)).code).toBe('token-missing')
    expect(refusal(() => resolveWriteTarget(request, { ...env, SHOPIFY_DEV_WRITE_TOKEN: '   ' })).code).toBe('token-missing')
  })

  it('refuses when the dev store is not named', () => {
    const { SHOPIFY_DEV_SHOP: _shop, ...noShop } = env
    expect(refusal(() => resolveWriteTarget(request, noShop)).code).toBe('dev-shop-missing')
    expect(refusal(() => resolveWriteTarget(request, { ...env, SHOPIFY_DEV_SHOP: '' })).code).toBe('dev-shop-missing')
  })

  it.each([
    'zi-dev-test',
    'https://zi-dev-test.myshopify.com',
    'zi-dev-test.myshopify.com/',
    'zeuskicks.com',
    'Zi-Dev-Test.myshopify.com',
    ' zi-dev-test.myshopify.com',
    'zi-dev-test.myshopify.com.evil.test',
    'evil.test/zi-dev-test.myshopify.com',
  ])('refuses a dev store written as %j', (value) => {
    expect(refusal(() => resolveWriteTarget(request, { ...env, SHOPIFY_DEV_SHOP: value })).code).toBe('bad-dev-shop')
  })

  it('refuses when the dev-store setting names the live store, so a copied setting cannot aim the writer at it', () => {
    expect(refusal(() => resolveWriteTarget(request, { ...env, SHOPIFY_DEV_SHOP: LIVE })).code).toBe('dev-is-live')
  })

  // Issue 95, point 1: written this way, the live name never equals the dev name, even when both are the same shop.
  it.each([`https://${DEV}`, 'Zi-Dev-Test.myshopify.com', `${DEV}/`, ` ${DEV}`])(
    'refuses a dev run when the live store is written as %j, because the two names could not be compared',
    (written) => {
      expect(refusal(() => resolveWriteTarget(request, { ...env, SHOPIFY_SHOP: written })).code).toBe('bad-live-shop')
    },
  )

  // Issue 142, point A: without the live name nobody can say that the dev name is not the live store's.
  it.each([undefined, '', '   '])('refuses a dev run, dry or not, when the live store is written as %j', (written) => {
    for (const apply of [true, false]) {
      expect(refusal(() => resolveWriteTarget({ ...request, apply }, { ...env, SHOPIFY_SHOP: written })).code).toBe('live-shop-missing')
    }
  })

  it('trims spaces around a token, and refuses a token that is only spaces', () => {
    expect(resolveWriteTarget(request, { ...env, SHOPIFY_DEV_WRITE_TOKEN: `  ${DEV_TOKEN}  ` }).token).toBe(DEV_TOKEN)
    expect(resolveWriteTarget({ brand: 'sample-atelier', live: true, apply: true }, { ...env, SHOPIFY_LIVE_WRITE_TOKEN: `  ${LIVE_TOKEN}\t` }, ['sample-atelier']).token).toBe(LIVE_TOKEN)
  })

  it('ignores the live token completely when the run is not live', () => {
    const { SHOPIFY_LIVE_WRITE_TOKEN: _live, ...noLive } = env
    expect(resolveWriteTarget(request, noLive).token).toBe(DEV_TOKEN)
    expect(resolveWriteTarget(request, env).token).not.toBe(LIVE_TOKEN)
  })

  it('refuses a brand that is not a plain handle', () => {
    for (const brand of ['', 'Sample Atelier', '../x', '*', 'a/b', 'UPPER']) {
      expect(refusal(() => resolveWriteTarget({ ...request, brand }, env)).code, brand).toBe('bad-brand')
    }
  })
})

describe('the live store', () => {
  const live = { brand: 'sample-atelier', live: true, apply: true }
  const allowed = ['sample-atelier']

  it('stays on the dev store without the explicit --live flag, even when the brand is on the list', () => {
    const target = resolveWriteTarget({ ...live, live: false }, env, allowed)
    expect(target).toEqual({ mode: 'dev', shop: DEV, token: DEV_TOKEN, apply: true })
  })

  it('refuses a brand that is not on the allow-list', () => {
    expect(refusal(() => resolveWriteTarget(live, env, [])).code).toBe('live-not-allowed')
    expect(refusal(() => resolveWriteTarget(live, env, ['sample-maison'])).code).toBe('live-not-allowed')
    expect(refusal(() => resolveWriteTarget(live, env)).code).toBe('live-not-allowed') // the shipped list is empty
  })

  it('never lets a wildcard, a prefix or a pattern stand for a brand', () => {
    for (const entry of ['*', 'sample-*', 'sample', 'sample-atelier-extra', '.*', 'SAMPLE-ATELIER', ' sample-atelier']) {
      expect(refusal(() => resolveWriteTarget(live, env, [entry])).code, entry).toBe('live-not-allowed')
    }
  })

  it('writes to the live store with the live token only when the flag, the list entry and the token all hold', () => {
    expect(resolveWriteTarget(live, env, allowed)).toEqual({ mode: 'live', shop: LIVE, token: LIVE_TOKEN, apply: true })
  })

  it('is guarded the same way in a dry run, and hands out no token', () => {
    expect(refusal(() => resolveWriteTarget({ ...live, apply: false }, env, [])).code).toBe('live-not-allowed')
    expect(resolveWriteTarget({ ...live, apply: false }, env, allowed)).toEqual({ mode: 'live', shop: LIVE, token: null, apply: false })
  })

  it('refuses to apply without the live token, however the dev token is set', () => {
    const { SHOPIFY_LIVE_WRITE_TOKEN: _live, ...noLive } = env
    expect(refusal(() => resolveWriteTarget(live, noLive, allowed)).code).toBe('token-missing')
    expect(refusal(() => resolveWriteTarget(live, { ...env, SHOPIFY_LIVE_WRITE_TOKEN: '' }, allowed)).code).toBe('token-missing')
  })

  it('refuses when the live shop is not named, or is not written as a shop', () => {
    const { SHOPIFY_SHOP: _shop, ...noShop } = env
    expect(refusal(() => resolveWriteTarget(live, noShop, allowed)).code).toBe('live-shop-missing')
    expect(refusal(() => resolveWriteTarget(live, { ...env, SHOPIFY_SHOP: 'zeuskicks.com' }, allowed)).code).toBe('bad-live-shop')
  })

  it('refuses a dev store that has the same name as the live one', () => {
    expect(refusal(() => resolveWriteTarget(live, { ...env, SHOPIFY_DEV_SHOP: LIVE }, allowed)).code).toBe('dev-is-live')
  })

  it('refuses a list that holds anything but plain brand handles, instead of guessing', () => {
    expect(refusal(() => resolveWriteTarget(live, env, ['sample-atelier', '*'])).code).toBe('bad-allow-list')
    expect(refusal(() => resolveWriteTarget(live, env, ['sample-atelier', ''])).code).toBe('bad-allow-list')
  })
})

describe('what a refusal says', () => {
  it('never holds a token or the typed setting, so it can go in a log', () => {
    const cases = [
      () => resolveWriteTarget(request, { ...env, SHOPIFY_DEV_SHOP: `${LIVE_TOKEN}.evil.test` }),
      () => resolveWriteTarget(request, { ...env, SHOPIFY_DEV_SHOP: LIVE }),
      () => resolveWriteTarget({ ...request, live: true }, env, []),
      () => resolveWriteTarget({ ...request, brand: `Bad ${LIVE_TOKEN}` }, env),
      () => resolveWriteTarget({ ...request, live: true }, { ...env, SHOPIFY_LIVE_WRITE_TOKEN: '' }, ['sample-atelier']),
    ]
    for (const make of cases) {
      const error = refusal(make)
      for (const secret of [DEV_TOKEN, LIVE_TOKEN, DEV, LIVE]) expect(error.message).not.toContain(secret)
      expect(error.message.length).toBeGreaterThan(10)
    }
  })
})
