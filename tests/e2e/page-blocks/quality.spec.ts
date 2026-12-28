// B-2.10 (P2-35, P2-36, P2-38): the quality pass over the watch page, its detail sheet and the legal lines, in a real
// browser, on the server `pnpm test:e2e` starts against the guarded test database (playwright.config.ts,
// scripts/e2e-guard.ts). Person A runs the same checks for the hub and brand pages (tests/e2e/pages/quality.spec.ts).
//
// Made-up records only, made here through Payload as tests/e2e/page-blocks/compare.spec.ts does; nothing is deleted.
// The run on the extract of the real rows (B-1.12, loaded by Person A's tests/e2e/pages/load-extract.ts) waits for that
// extract; these checks then still use their own records, which have the shapes they need (long names, missing specs).
//
// Extra settings for one run (none is needed for the rest):
//   NEXT_PUBLIC_GA4_MEASUREMENT_ID=G-TESTONLY1  a made-up ID, so zi_open_watch can be seen (Google's script is held back)
//   ZI_E2E_PRODUCTION=1                          the server is a production build: the speed check runs
//   ZI_LIGHTHOUSE=<path to lighthouse's cli/index.js>  with ZI_E2E_PRODUCTION=1: Lighthouse's phone scores (AP-17)
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { chromium, expect, test, type APIRequestContext, type Page } from '@playwright/test'
import axe from 'axe-core'

import type { Where } from 'payload'

import type { Watch } from '../../../src/payload-types'
import { E2E_PORT, e2eServerEnv } from '../../../scripts/e2e-guard'
import { DUTIES_NOTICE, ESTIMATE_DISCLAIMER, WRITTEN_QUOTE_LINE } from '../../../src/features/legal/wording'

const BASE = `http://127.0.0.1:${E2E_PORT}`
const BRAND = 'e2e-qa-watch-atelier'
const BRAND_NAME = 'E2E Watch Atelier'
// R3: these two brands never link to a stock page. Made-up records under their real handles.
const NO_STOCK = ['patek-philippe', 'audemars-piguet'] as const
const LONG = `The Extraordinarily Long Perpetual Commemorative Regulator Edition ${'Unbroken'.repeat(12)}`
const WATCHES = {
  full: { handle: `${BRAND}-full`, title: 'Heritage Regulator', reference: 'E2E-QA-1' },
  long: { handle: `${BRAND}-long`, title: LONG, reference: 'E2E-QA-2' },
  script: { handle: `${BRAND}-script`, title: '機械式腕時計 ساعة يد घड़ी Ωρολόγιο', reference: 'E2E-QA-3' },
  emoji: { handle: `${BRAND}-emoji`, title: '⌚✨ Emoji Piece 🌙🚀 👨‍👩‍👧', reference: 'E2E-QA-4' },
  bare: { handle: `${BRAND}-bare`, title: 'Bare Piece', reference: null },
} as const
type Key = keyof typeof WATCHES
const watchPath = (key: Key) => `/brands/${BRAND}/${WATCHES[key].handle}`
const brandPath = `/brands/${BRAND}`

const slow = { timeout: 90_000 } // the development server builds a page the first time it is asked for
const FORBIDDEN = /add[ -]to[ -](cart|bag)|buy now|\/cart\/add|href="[^"]*checkout/i
// Nothing leaves this computer: Google's scripts are held back and the made-up photos are answered here.
const GOOGLE = /googletagmanager\.com|google-analytics\.com/
const SHOPIFY = /^https:\/\/cdn\.shopify\.com\//
// A 1 x 1 grey PNG, answered for every made-up photo address.
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgAB4iG8MwAAAABJRU5ErkJggg==', 'base64')

// The settings of the test database only, as the started server gets them: e2eServerEnv() throws unless they pass the
// integration tests' checks, and leaves out PG* settings and every setting that could erase or rebuild a database.
function useTestDatabase(): void {
  const env = e2eServerEnv(process.env)
  for (const key of Object.keys(process.env)) if (!(key in env)) delete process.env[key]
  Object.assign(process.env, env)
}

// A made-up password for made-up accounts, built from parts.
const PASSWORD = ['Made', 'up', 'local', 'e2e', 'quality', '41'].join('-')
const ACCOUNTS = { owner: 'qa-owner-e2e@example.test', editor: 'qa-editor-e2e@example.test', sales: 'qa-sales-e2e@example.test' } as const

test.describe.configure({ timeout: 240_000 })

test.beforeAll(async ({ playwright }) => {
  test.setTimeout(300_000)
  useTestDatabase()
  const { getPayload } = await import('payload')
  const { default: config } = await import('../../../src/payload.config')
  const payload = await getPayload({ config })

  const upsert = async <T extends { id: number | string }>(collection: 'brands' | 'watches' | 'users', where: Where, data: Record<string, unknown>): Promise<T> => {
    const old = (await payload.find({ collection, where, limit: 1, depth: 0, overrideAccess: true })).docs[0] as unknown as T | undefined
    return (old
      ? await payload.update({ collection, id: old.id, data, depth: 0, overrideAccess: true } as never)
      : await payload.create({ collection, data, depth: 0, overrideAccess: true } as never)) as unknown as T
  }

  const brand = await upsert<{ id: number }>('brands', { handle: { equals: BRAND } }, { handle: BRAND, name: BRAND_NAME, status: 'active', country: 'Switzerland' })
  for (const [key, w] of Object.entries(WATCHES) as [Key, (typeof WATCHES)[Key]][]) {
    const bare = key === 'bare'
    const doc = await upsert<{ id: number }>('watches', { handle: { equals: w.handle } }, {
      handle: w.handle,
      brand: brand.id,
      title: w.title,
      status: 'active',
      sourceUrl: 'https://example.com/e2e-quality',
      ...(bare ? {} : { reference: w.reference, caseMaterial: 'Steel', caseDiameterMm: 39, movement: 'Hand-wound' }),
    } as Partial<Watch>)
    // The photo rows go in below the save hooks: the hook would ask cdn.shopify.com about these made-up addresses
    // (A-1.7). The browser never fetches them either; the tests answer them with PIXEL. Two photos on the full watch.
    if (key === 'full' || key === 'long') {
      const old = await payload.find({ collection: 'images', where: { watch: { equals: doc.id } }, limit: 1, depth: 0, overrideAccess: true })
      if (old.docs.length === 0) {
        for (const position of key === 'full' ? [1, 2] : [1]) {
          await payload.db.create({
            collection: 'images',
            data: {
              watch: doc.id,
              brand: brand.id,
              url: `https://cdn.shopify.com/s/files/1/0000/0000/0001/files/e2e-quality-${key}-${position}.jpg`,
              position,
              alt: `${BRAND_NAME} ${w.title}, view ${position}`,
              credit: 'E2E Watch Atelier archive',
              sourceUrl: 'https://example.com/e2e-quality/photos',
              permission: 'public_credited',
              fillFrame: false,
            },
          })
        }
      }
    }
  }
  // The two named brands are made only if missing: one loaded from an extract is left as it is.
  for (const handle of NO_STOCK) {
    const loaded = (await payload.find({ collection: 'brands', where: { handle: { equals: handle } }, limit: 1, depth: 0, overrideAccess: true })).docs[0]
    const b = loaded ?? (await payload.create({ collection: 'brands', data: { handle, name: handle === 'patek-philippe' ? 'Patek Philippe' : 'Audemars Piguet', status: 'active' }, depth: 0, overrideAccess: true } as never) as { id: number })
    await upsert('watches', { handle: { equals: `${handle}-e2e-quality` } }, {
      handle: `${handle}-e2e-quality`, brand: b.id, title: 'E2E Quality Piece', status: 'active', reference: `E2E-${handle}`, sourceUrl: 'https://example.com/e2e-quality',
    })
  }
  for (const [role, email] of Object.entries(ACCOUNTS)) {
    await upsert('users', { email: { equals: email } }, { email, password: PASSWORD, role })
  }

  const warm = await playwright.request.newContext({ baseURL: BASE })
  for (const path of ['/', brandPath, watchPath('full'), `/brands/patek-philippe/patek-philippe-e2e-quality`, '/admin/login']) await warm.get(path, { timeout: 200_000 })
  await warm.dispose()
})

test.beforeEach(async ({ context }) => {
  await context.route(GOOGLE, (route) => route.abort())
  await context.route(SHOPIFY, (route) => route.fulfill({ status: 200, contentType: 'image/png', body: PIXEL }))
})

test('view-source: the watch page is real HTML, before any script runs', async ({ request }) => {
  // A server render puts <!-- --> between two pieces of text in one element; the reader sees one line of text.
  const html = (await (await request.get(watchPath('full'), slow)).text()).replaceAll('<!-- -->', '')
  expect(html).toMatch(new RegExp(`<h1[^>]*>${BRAND_NAME} Heritage Regulator</h1>`))
  for (const text of ['Reference', 'E2E-QA-1', 'Hand-wound', 'Photo: E2E Watch Atelier archive', 'Enquire on WhatsApp'])
    expect(html, text).toContain(text)
  // The three legal lines, in the page and in the footer (B-2.8).
  for (const line of [ESTIMATE_DISCLAIMER, WRITTEN_QUOTE_LINE, DUTIES_NOTICE]) {
    const escaped = line.replace(/&/g, '&amp;').replace(/'/g, '&#x27;').replace(/"/g, '&quot;')
    expect(html.split(escaped).length - 1, line).toBeGreaterThanOrEqual(2)
  }
})

test('the detail sheet opens over the brand page, puts the watch address in the bar, and closes back', async ({ page }) => {
  await page.goto(brandPath, slow)
  // Opened the keyboard way (section 9: a keyboard-usable sheet). A mouse click here stalled twice in a full run on the
  // test machine, in Playwright's wait for the link to stop moving, though the link was found and visible; alone, the
  // same click worked in 0.3 s.
  await page.locator('[data-watch-card] h2 a', { hasText: 'Heritage Regulator' }).focus()
  await page.keyboard.press('Enter')
  const sheet = page.getByRole('dialog')
  await expect(sheet).toBeVisible(slow)
  await expect(page).toHaveURL(new RegExp(`${watchPath('full')}$`), slow)
  await expect(sheet.getByRole('heading', { level: 1 })).toHaveText(`${BRAND_NAME} Heritage Regulator`)
  await expect(sheet.getByRole('button', { name: 'Close' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(sheet).toBeHidden(slow)
  await expect(page).toHaveURL(new RegExp(`${brandPath}$`), slow)
})

const textOf = async (page: Page, name: string) => {
  const href = await page.getByRole('main').getByRole('link', { name, exact: true }).first().getAttribute('href')
  return { url: new URL(href!), text: new URL(href!).searchParams.get('text') ?? '' }
}

test('the WhatsApp codes on the watch page: ZI-{handle} and ZI-SELL-{handle}', async ({ page }) => {
  await page.goto(watchPath('full'), slow)
  const enquire = await textOf(page, 'Enquire on WhatsApp')
  expect(enquire.url.hostname).toBe('wa.me')
  expect(enquire.text).toContain(`(ZI-${WATCHES.full.handle})`)
  expect((await textOf(page, 'Sell or trade your timepiece')).text).toContain(`(ZI-SELL-${WATCHES.full.handle})`)
})

test('zi_open_watch: once when the page opens and once when the sheet opens', async ({ page, request }) => {
  const html = await (await request.get(watchPath('full'))).text()
  test.skip(!html.includes('googletagmanager.com/gtag/js'), 'this server was started without a measurement ID')
  const opened = () =>
    page.evaluate(() =>
      ((window as unknown as { dataLayer?: ArrayLike<unknown>[] }).dataLayer ?? []).filter((call) => call[0] === 'event' && call[1] === 'zi_open_watch').length,
    )
  await page.goto(watchPath('full'), slow)
  await expect.poll(opened, slow).toBe(1)
  await page.goto(brandPath, slow)
  await page.locator('[data-watch-card] h2 a', { hasText: 'Bare Piece' }).click()
  await expect(page.getByRole('dialog')).toBeVisible(slow)
  await expect.poll(opened, slow).toBe(1) // a new page: its own dataLayer
})

// Today no brand has a stock address yet (the page data has no field for it), so this proves the rendered pages hold
// none; the rule itself (stockLinkFor, R3) is proved by tests/unit/page-blocks/watch-detail.test.tsx.
test('no stock link for Patek Philippe or Audemars Piguet', async ({ request }) => {
  for (const handle of NO_STOCK) {
    const html = await (await request.get(`/brands/${handle}/${handle}-e2e-quality`, slow)).text()
    expect(html, handle).toMatch(/<h1/)
    expect(html, handle).not.toMatch(/has in store|zeuskicks\.com\/collections/i)
  }
})

test('nothing on a watch page or its sheet adds to a cart', async ({ request }) => {
  for (const key of Object.keys(WATCHES) as Key[]) expect(await (await request.get(watchPath(key), slow)).text(), key).not.toMatch(FORBIDDEN)
})

test('admin: sign-in works, and each role reaches only what it may', async ({ playwright }) => {
  const visitor = await playwright.request.newContext({ baseURL: BASE, extraHTTPHeaders: { 'Sec-Fetch-Site': 'same-origin' } })
  // Signed out: the admin sends you to its sign-in page and draft records stay hidden.
  const admin = await visitor.get('/admin', { maxRedirects: 0, ...slow })
  expect([302, 303, 307, 308, 200]).toContain(admin.status())
  if (admin.status() !== 200) expect(admin.headers().location ?? '').toMatch(/\/admin\/login/)
  else expect(await admin.text()).toMatch(/login/i)
  expect((await visitor.post('/api/watches', { data: { handle: 'e2e-qa-refused', title: 'Refused' } })).status()).toBe(403)
  expect((await visitor.post('/api/users/login', { data: { email: ACCOUNTS.owner, password: `${PASSWORD}-wrong` } })).ok()).toBe(false)

  const signedIn = async (email: string): Promise<APIRequestContext> => {
    const response = await visitor.post('/api/users/login', { data: { email, password: PASSWORD } })
    expect(response.ok(), `sign in ${email}: ${response.status()}`).toBe(true)
    // Sent back by hand: a production server marks the cookie Secure, and this computer speaks plain http.
    const cookie = response.headers()['set-cookie']!.split(';')[0]!
    return playwright.request.newContext({ baseURL: BASE, extraHTTPHeaders: { 'Sec-Fetch-Site': 'same-origin', cookie } })
  }
  const owner = await signedIn(ACCOUNTS.owner)
  const editor = await signedIn(ACCOUNTS.editor)
  const sales = await signedIn(ACCOUNTS.sales)
  // Only the owner manages people (users:manage).
  expect((await owner.get('/api/users?limit=1')).status()).toBe(200)
  expect((await editor.post('/api/users', { data: { email: 'e2e-qa-new@example.test', password: PASSWORD, role: 'owner' } })).status()).toBe(403)
  // Sales reads and looks up codes; it edits nothing.
  expect((await sales.post('/api/watches', { data: { handle: 'e2e-qa-refused', title: 'Refused' } })).status()).toBe(403)
  const lookup = (who: APIRequestContext) => who.get(`/api/lead-lookup?code=ZI-${WATCHES.full.handle}`)
  expect((await lookup(sales)).status()).toBe(200)
  expect((await lookup(editor)).status()).toBe(403)
  for (const context of [visitor, owner, editor, sales]) await context.dispose()
})

test('axe-core: nothing serious on the watch page, its sheet or the legal lines', async ({ page }) => {
  const found: string[] = []
  const states: [string, string, boolean][] = [
    ['watch page', watchPath('full'), false],
    ['watch page, no photo or specs', watchPath('bare'), false],
    ['sheet', `${brandPath}#zx=${WATCHES.full.handle}`, true],
  ]
  for (const [name, path, sheet] of states) {
    await page.goto(path, slow)
    if (sheet) await expect(page.getByRole('dialog')).toBeVisible(slow)
    await page.addScriptTag({ content: axe.source })
    const serious = await page.evaluate(async () => {
      type Violation = { id: string; impact: string | null; nodes: { target: unknown[] }[] }
      const run = (window as unknown as { axe: { run: (context: unknown, options: unknown) => Promise<{ violations: Violation[] }> } }).axe.run
      const result = await run(
        { exclude: [['nextjs-portal']] },
        { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } },
      )
      return result.violations
        .filter((v) => v.impact === 'serious' || v.impact === 'critical')
        .map((v) => `${v.id} (${v.nodes.length}): ${JSON.stringify(v.nodes[0]?.target)}`)
    })
    found.push(...serious.map((text) => `${name}: ${text}`))
  }
  expect(found).toEqual([])
})

test('every watch page has its own title, description, canonical address and JSON-LD, and no price offer', async ({ page }) => {
  const heads: Record<string, string | null>[] = []
  for (const key of Object.keys(WATCHES) as Key[]) {
    await page.goto(watchPath(key), slow)
    const head = {
      title: await page.title(),
      description: await page.locator('meta[name="description"]').getAttribute('content'),
      canonical: await page.locator('link[rel="canonical"]').getAttribute('href'),
      data: await page.locator('script[type="application/ld+json"]').first().textContent(),
    }
    for (const [field, value] of Object.entries(head)) expect(value, `${key} ${field}`).toBeTruthy()
    expect(new URL(head.canonical!).pathname.endsWith(watchPath(key)), `${key}: ${head.canonical}`).toBe(true)
    expect(head.data, key).not.toMatch(/"(offers|price|priceCurrency)"/)
    JSON.parse(head.data!)
    heads.push(head)
  }
  for (const field of ['title', 'description', 'canonical', 'data']) expect(new Set(heads.map((head) => head[field])).size, field).toBe(heads.length)
})

test('long, non-Latin and emoji names and missing specs: no error and no sideways scrolling on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 })
  const wide: string[] = []
  const check = async (name: string) => {
    const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    if (over > 1) wide.push(`${name}: ${over}px too wide`)
  }
  for (const key of Object.keys(WATCHES) as Key[]) {
    const response = await page.goto(watchPath(key), slow)
    expect(response!.status(), key).toBe(200)
    await expect(page.getByRole('heading', { level: 1 })).toContainText(WATCHES[key].title.slice(0, 20))
    await check(key)
  }
  // The sheet is a fixed panel that scrolls by itself: the page's width never shows it, so its own box is measured.
  await page.goto(`${brandPath}#zx=${WATCHES.long.handle}`, slow)
  await expect(page.getByRole('dialog')).toBeVisible(slow)
  const panel = await page.getByRole('dialog').evaluate((dialog) => {
    let worst = 0
    for (let box: Element | null = dialog; box; box = box.parentElement) {
      worst = Math.max(worst, box.scrollWidth - box.clientWidth)
      if (getComputedStyle(box).position === 'fixed') break
    }
    return worst
  })
  if (panel > 1) wide.push(`sheet with the long name: ${panel}px too wide`)
  expect(wide).toEqual([])
})

test('photos: sized boxes, the first at once, the rest lazy, resized copies from the CDN', async ({ page }) => {
  await page.goto(watchPath('full'), slow)
  const photos = await page.getByRole('main').locator('figure img').evaluateAll((list) =>
    list.map((img) => ({ width: img.getAttribute('width'), height: img.getAttribute('height'), loading: img.getAttribute('loading'), srcset: img.getAttribute('srcset') })),
  )
  expect(photos).toHaveLength(2)
  for (const photo of photos) {
    expect(Number(photo.width)).toBeGreaterThan(0)
    expect(Number(photo.height)).toBeGreaterThan(0)
    expect(photo.srcset).toMatch(/width=\d+ \d+w/)
  }
  expect(photos.map((photo) => photo.loading)).toEqual(['eager', 'lazy'])
})

test('speed on a slow phone connection: main content within 2.5 s; first view under 100 KB, scripts under 180 KB', async ({ page }) => {
  test.skip(process.env.ZI_E2E_PRODUCTION !== '1', 'only a production build gives real numbers (ZI_E2E_PRODUCTION=1)')
  await page.setViewportSize({ width: 390, height: 844 })
  const session = await page.context().newCDPSession(page)
  await session.send('Network.enable')
  await session.send('Network.setCacheDisabled', { cacheDisabled: true })
  // Chrome's "Fast 4G" (9 Mbit/s down, 1.5 up, 170 ms round trip) and a processor four times slower, as A-2.12.
  await session.send('Network.emulateNetworkConditions', { offline: false, latency: 170, downloadThroughput: 1_125_000, uploadThroughput: 187_500 })
  await session.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  const types = new Map<string, string>()
  const bytes: Record<string, number> = {}
  session.on('Network.responseReceived', (event) => types.set(event.requestId, event.type))
  session.on('Network.loadingFinished', (event) => {
    const type = types.get(event.requestId) ?? 'Other'
    bytes[type] = (bytes[type] ?? 0) + event.encodedDataLength
  })
  await page.goto(watchPath('full'), { waitUntil: 'networkidle', timeout: 90_000 })
  const lcp = await page.evaluate(
    () =>
      new Promise<number>((done) => {
        new PerformanceObserver((list) => done(list.getEntries().at(-1)!.startTime)).observe({ type: 'largest-contentful-paint', buffered: true })
        setTimeout(() => done(Infinity), 5_000)
      }),
  )
  const kb = (n = 0) => Math.round(n / 102.4) / 10
  const before = Object.entries(bytes).filter(([type]) => type !== 'Image').reduce((sum, [, n]) => sum + n, 0)
  console.log(`watch page: main content at ${Math.round(lcp)} ms; ${kb(before)} KB before photos (${Object.entries(bytes).map(([type, n]) => `${type} ${kb(n)}`).join(', ')})`)
  expect.soft(lcp, 'main content (ms)').toBeLessThan(2500)
  // The first-view limits (AP-17 defaults accepted 26 Dec 2026, recorded in Person B's notes): everything but scripts
  // and photos under 100 KB, and the scripts under 180 KB, both as sent over the network.
  const scripts = bytes.Script ?? 0
  expect.soft(kb(before - scripts), 'first view without scripts or photos (KB)').toBeLessThan(100)
  expect.soft(kb(scripts), 'scripts (KB)').toBeLessThan(180)
})

test('Lighthouse on a phone: performance and search scores against AP-17', async ({ extraHTTPHeaders }) => {
  const cli = process.env.ZI_LIGHTHOUSE
  test.skip(process.env.ZI_E2E_PRODUCTION !== '1' || !cli, 'needs a production build (ZI_E2E_PRODUCTION=1) and ZI_LIGHTHOUSE')
  test.setTimeout(600_000) // two runs of up to four minutes each
  // The owner's targets (AP-17, 26 Dec 2026): speed 85, search 95.
  const TARGET = { performance: 0.85, seo: 0.95 }
  const out = mkdtempSync(join(tmpdir(), 'zi-lighthouse-'))
  try {
    const results: Record<string, { performance: number; seo: number; seoIndexable: number; lcp: number }> = {}
    for (const key of ['full', 'bare'] as Key[]) {
      const report = join(out, `${key}.json`)
      // Lighthouse's default is a phone on a slow 4G line with a slowed processor. The made-up photo addresses and
      // Google's script are held back, so nothing leaves this computer.
      const run = spawnSync(process.execPath, [
        cli!, `${BASE}${watchPath(key)}`, '--quiet', '--output=json', `--output-path=${report}`,
        '--only-categories=performance,seo', '--blocked-url-patterns=*cdn.shopify.com*', '--blocked-url-patterns=*googletagmanager.com*',
        '--blocked-url-patterns=*google-analytics.com*', `--chrome-path=${chromium.executablePath()}`, '--chrome-flags=--headless=new',
        // A run that sends a header to every page (a guarded production server) sends it from Lighthouse too.
        ...(extraHTTPHeaders ? [`--extra-headers=${JSON.stringify(extraHTTPHeaders)}`] : []),
      ], { encoding: 'utf8', timeout: 240_000 })
      expect(run.status, run.stderr.slice(-2000)).toBe(0)
      const lh = JSON.parse(readFileSync(report, 'utf8')) as {
        categories: Record<string, { score: number; auditRefs: { id: string; weight: number }[] }>
        audits: Record<string, { score: number | null; numericValue?: number }>
      }
      // The pages say noindex on purpose until the owner approves public launch (AP-31). The search score is also
      // given with that one audit counted as passed, which is what the page scores once indexing is switched on.
      const seo = lh.categories.seo!
      const weighted = seo.auditRefs.filter((ref) => ref.weight > 0 && lh.audits[ref.id]?.score !== null)
      const total = weighted.reduce((sum, ref) => sum + ref.weight, 0)
      const indexable = weighted.reduce((sum, ref) => sum + ref.weight * (ref.id === 'is-crawlable' ? 1 : (lh.audits[ref.id]!.score ?? 0)), 0) / total
      results[key] = { performance: lh.categories.performance!.score, seo: seo.score, seoIndexable: indexable, lcp: lh.audits['largest-contentful-paint']!.numericValue! }
    }
    console.log(`lighthouse (phone): ${JSON.stringify(results)}`)
    for (const [key, r] of Object.entries(results)) {
      expect.soft(r.performance, `${key} performance`).toBeGreaterThanOrEqual(TARGET.performance)
      expect.soft(r.seoIndexable, `${key} search, indexing on`).toBeGreaterThanOrEqual(TARGET.seo)
      expect.soft(r.lcp, `${key} LCP (ms)`).toBeLessThan(2500)
    }
  } finally {
    rmSync(out, { recursive: true, force: true })
  }
})
