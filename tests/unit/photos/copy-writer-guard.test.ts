// A-5.4 (AP-19, AP-41): the photo copier keeps the writer guard of A-2.6. Everything here is made up and pretend.
import { describe, expect, it } from 'vitest'

import { runCopyPhotos, type CopyPhotosDeps } from '@/server/photos/copy-photos'
import { LIVE_BRAND_ALLOW_LIST } from '@/server/photos/live-allow-list'

import { SHOP, TOKEN, fakeShopify, fakeSleep } from './fake-shopify'

const LIVE_SHOP = 'zi-live-shop.myshopify.com'
const LIVE_TOKEN = 'shpat_made_up_live_token_1111111111'
const ENV = { SHOPIFY_DEV_SHOP: SHOP, SHOPIFY_DEV_WRITE_TOKEN: TOKEN, SHOPIFY_SHOP: LIVE_SHOP, SHOPIFY_LIVE_WRITE_TOKEN: LIVE_TOKEN }
const LINE = JSON.stringify({
  handle: 'sample-atelier-sa-1',
  url: 'https://img.example.com/0.jpg',
  alt: 'Sample One',
  credit: 'Sample Atelier',
  permission: 'cleared',
  position: 0,
})

async function run(argv: string[], over: Partial<CopyPhotosDeps> = {}) {
  const fake = fakeShopify()
  const out: string[] = []
  const code = await runCopyPhotos(['--brand', 'sample-atelier', '--apply', ...argv], {
    env: ENV,
    fetch: fake.fetch,
    sleep: fakeSleep().sleep,
    readText: async (path) => (path.endsWith('.copied.jsonl') ? null : `${LINE}\n`),
    appendLine: async () => {},
    log: (line) => void out.push(line),
    fail: (line) => void out.push(line),
    ...over,
  })
  return { code, fake, text: out.join('\n'), hosts: fake.calls.map((call) => new URL(call.url).host) }
}

describe('the live store', () => {
  it('is never written without --live', async () => {
    const result = await run([])
    expect(result.code).toBe(0)
    expect(result.hosts).not.toContain(LIVE_SHOP)
  })

  it('refuses --live for a brand that is not on the allow-list (the list in the repository is empty)', async () => {
    expect(LIVE_BRAND_ALLOW_LIST).toEqual([])
    const result = await run(['--live'])
    expect(result.code).toBe(1)
    expect(result.fake.calls).toHaveLength(0)
    expect(result.text).toMatch(/allow-list/)
    expect(result.text).not.toContain(LIVE_TOKEN)
  })

  it('refuses --live without the live token, even for a listed brand', async () => {
    const result = await run(['--live'], { env: { ...ENV, SHOPIFY_LIVE_WRITE_TOKEN: '' }, allowList: ['sample-atelier'] })
    expect(result.code).toBe(1)
    expect(result.fake.calls).toHaveLength(0)
  })

  it('refuses when the dev-store setting names the live store', async () => {
    const result = await run([], { env: { ...ENV, SHOPIFY_DEV_SHOP: LIVE_SHOP } })
    expect(result.code).toBe(1)
    expect(result.fake.calls).toHaveLength(0)
  })
})
