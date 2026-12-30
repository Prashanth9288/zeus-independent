// A-2.12: the quality pass over the hub and brand pages. Without ZI_E2E_EXTRACT it makes its own made-up brands through
// the API of the server this run started, which is on the test database (scripts/e2e-guard.ts). With ZI_E2E_EXTRACT=1 it
// looks at what tests/e2e/pages/load-extract.ts loaded.
//
// Two checks need more than the usual server: speed runs only against a production build (ZI_E2E_PRODUCTION=1), and the
// analytics event only when the server was built with a (made-up) NEXT_PUBLIC_GA4_MEASUREMENT_ID.
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

import { expect, test, type APIRequestContext, type Page } from '@playwright/test'

import { makeOwner } from './owner'

const stamp = Date.now().toString(36)
const slow = { timeout: 90_000 } // the development server builds a page the first time it is asked for
const FORBIDDEN = /add[ -]to[ -](cart|bag)|buy now|\/cart\/add|href="[^"]*checkout/i

test.describe.configure({ timeout: 240_000 }) // one failed check does not hide the others

type Found = { brand: string; watch: string }
let found: Found

const LONG = 'The Extraordinarily Long Perpetual Commemorative Regulator Edition With Hand Engraved Everything'
const NAMES = [`${LONG} ${'Unbroken'.repeat(12)}`, '機械式腕時計 ساعة يد घड़ी Ωρολόγιο', '⌚✨ Emoji Piece 🌙🚀 👨‍👩‍👧']

async function send(api: APIRequestContext, path: string, data: unknown) {
  const response = await api.post(path, { data })
  expect(response.ok(), `POST ${path}: ${response.status()} ${await response.text()}`).toBeTruthy()
  return response.json()
}

/**
 * The owner's sign-in cookie, sent back by hand: a production server marks it Secure, and then nothing would send it over
 * this computer's plain http.
 */
async function signIn(api: APIRequestContext): Promise<string> {
  const response = await api.post('/api/users/login', { data: await makeOwner() })
  expect(response.ok(), `sign in: ${response.status()}`).toBeTruthy()
  return response.headers()['set-cookie']!.split(';')[0]!
}

async function seed(api: APIRequestContext) {
  const brands: [string, string, number][] = [
    [`qa-atelier-${stamp}`, `QA Atelier ${stamp}`, 30],
    [`qa-long-${stamp}`, `${'Manufacture'.repeat(6)} 時計 ⌚ ${stamp}`, 2],
  ]
  for (const [handle, name, count] of brands) {
    const brand = (await send(api, '/api/brands', { handle, name, country: 'Switzerland', tier: 'Independent', story: 'A made-up brand.' })).doc
    for (let n = 1; n <= count; n += 1) {
      const number = String(n).padStart(3, '0')
      const bare = n % 7 === 0 // no reference and no specs at all
      await send(api, '/api/watches', {
        handle: `${handle}-${number}`, brand: brand.id, title: n <= NAMES.length ? NAMES[n - 1] : `Piece ${number}`,
        audience: 'unisex', productionStatus: 'in_production', editionType: 'regular', sourceUrl: 'https://www.example.com/w',
        ...(bare ? { caseText: 'Not published' } : { reference: `QA-${stamp}-${number}`, caseMaterial: 'Steel', caseDiameterMm: 39 }),
      })
    }
    await send(api, '/api/activation', { brandId: brand.id, mode: 'confirm' })
  }
}

/** The biggest brand on the hub and the first watch on its page. */
async function biggest(page: Page): Promise<Found> {
  await page.goto('/')
  const cards = await page.locator('[data-brand-card]').evaluateAll((list) =>
    list.map((card) => ({
      href: card.querySelector('a')!.getAttribute('href')!,
      count: Number(/(\d+) references?/.exec(card.textContent ?? '')?.[1] ?? 0),
    })),
  )
  const top = cards.sort((a, b) => b.count - a.count)[0]
  expect(top, 'the hub lists no brand').toBeTruthy()
  const brand = top.href.replace(/\/$/, '').split('/').pop()!
  await page.goto(`/brands/${brand}`)
  const href = await page.locator('[data-watch-card] h2 a').first().getAttribute('href')
  return { brand, watch: href!.split('/').pop()! }
}

// Nothing leaves this computer: Google's scripts are held back in every test.
const GOOGLE = /googletagmanager\.com|google-analytics\.com/

test.beforeEach(async ({ context }) => {
  await context.route(GOOGLE, (route) => route.abort())
})

test.beforeAll(async ({ browser, playwright }) => {
  // Seeding and the first load of each page on a development server can take more than the usual 30 seconds.
  test.setTimeout(180_000)
  if (process.env.ZI_E2E_EXTRACT !== '1') {
    // These calls come from this test, not from another website: say so, or Payload ignores the sign-in cookie.
    const baseURL = test.info().project.use.baseURL
    const headers = { 'Sec-Fetch-Site': 'same-origin' }
    const visitor = await playwright.request.newContext({ baseURL, extraHTTPHeaders: headers })
    const cookie = await signIn(visitor)
    await visitor.dispose()
    const api = await playwright.request.newContext({ baseURL, extraHTTPHeaders: { ...headers, cookie } })
    await seed(api)
    await api.dispose()
  }
  const context = await browser.newContext(test.info().project.use)
  await context.route(GOOGLE, (route) => route.abort())
  found = await biggest(await context.newPage())
  await context.close()
})

const pages = () => ({ hub: '/', brand: `/brands/${found.brand}`, watch: `/brands/${found.brand}/${found.watch}` })

test('the server sends the content as HTML, before any script runs', async ({ request }) => {
  const hub = await (await request.get('/')).text()
  expect(hub).toContain(`/brands/${found.brand}`)
  const brand = await (await request.get(pages().brand)).text()
  expect(brand).toMatch(/<h1[^>]*>[^<]+<\/h1>/)
  expect(brand).toContain(`/brands/${found.brand}/${found.watch}`)
  expect(await (await request.get(pages().watch)).text()).toMatch(/<h1/)
})

test('a search finds a reference that is not on the first page', async ({ page }) => {
  await page.goto(pages().brand, slow)
  const onPage = () => page.locator('[data-watch-card]').allInnerTexts()
  const first = await onPage()
  const last = page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'Last' })
  test.skip((await last.count()) === 0, 'the biggest brand has only one page')
  await last.click()
  await expect(page).toHaveURL(/page=\d+/, slow)
  const references = (await onPage()).flatMap((text) => /Ref\. (.+)/.exec(text)?.[1] ?? [])
  const target = references.find((reference) => !first.some((text) => text.includes(reference)))!
  expect(target, 'no reference only on a later page').toBeTruthy()

  await page.goto(pages().brand)
  await page.getByRole('searchbox').fill(target)
  await page.getByRole('button', { name: 'Search' }).click()
  await expect(page.locator('[data-watch-card]').filter({ hasText: target })).toHaveCount(1, slow)
})

const messageOf = async (page: Page, name: string): Promise<string> => {
  const href = await page.getByRole('link', { name }).first().getAttribute('href')
  return new URL(href!).searchParams.get('text') ?? ''
}

test('the WhatsApp codes: ZI-SELL on the brand page, ZI-{handle} and ZI-SELL-{handle} on the watch a card opens', async ({ page }) => {
  await page.goto(pages().brand, slow)
  expect(await messageOf(page, 'Sell or trade your timepiece')).toContain('(ZI-SELL)')
  await page.locator('[data-watch-card] h2 a').first().click()
  const sheet = page.getByRole('dialog')
  await expect(sheet).toBeVisible(slow)
  const code = async (name: string) => new URL((await sheet.getByRole('link', { name }).getAttribute('href'))!).searchParams.get('text')
  expect(await code('Enquire on WhatsApp')).toContain(`(ZI-${found.watch})`)
  expect(await code('Sell or trade your timepiece')).toContain(`(ZI-SELL-${found.watch})`)
})

test('an old #zx= link opens its watch', async ({ page }) => {
  await page.goto(`${pages().brand}#zx=${found.watch}`)
  await expect(page.getByRole('dialog')).toBeVisible(slow)
})

test('nothing anywhere adds to a cart', async ({ request }) => {
  for (const path of [...Object.values(pages()), '/compare']) {
    expect(await (await request.get(path)).text(), path).not.toMatch(FORBIDDEN)
  }
})

test('one brand page view sends zi_view_brand once', async ({ page, request }) => {
  const html = await (await request.get(pages().brand)).text()
  test.skip(!html.includes('googletagmanager.com/gtag/js'), 'this server was built without a measurement ID')
  await page.goto(pages().brand, slow)
  const views = () =>
    page.evaluate(() =>
      ((window as unknown as { dataLayer?: ArrayLike<unknown>[] }).dataLayer ?? []).filter((call) => call[1] === 'zi_view_brand').length,
    )
  await expect.poll(views, slow).toBe(1)
  await page.getByRole('navigation', { name: 'Filters' }).getByRole('link', { name: 'In production' }).click()
  await expect(page).toHaveURL(/status=in_production/, slow)
  expect(await views()).toBe(1)
})

test('each page type has its own title, description, canonical address and JSON-LD', async ({ page }) => {
  const heads = []
  for (const path of Object.values(pages())) {
    await page.goto(path, slow)
    const head = {
      title: await page.title(),
      description: await page.locator('meta[name="description"]').getAttribute('content'),
      canonical: await page.locator('link[rel="canonical"]').getAttribute('href'),
      data: await page.locator('script[type="application/ld+json"]').first().textContent(),
    }
    for (const value of Object.values(head)) expect(value, path).toBeTruthy()
    expect(head.data, path).not.toMatch(/"(offers|price|priceCurrency)"/)
    JSON.parse(head.data!)
    heads.push(head)
  }
  for (const key of ['title', 'description', 'canonical', 'data'] as const) {
    expect(new Set(heads.map((head) => head[key])).size, key).toBe(heads.length)
  }
})

const axePath = (): string | null => {
  if (process.env.ZI_AXE_PATH) return existsSync(process.env.ZI_AXE_PATH) ? process.env.ZI_AXE_PATH : null
  try {
    return createRequire(join(process.cwd(), 'package.json')).resolve('axe-core/axe.min.js')
  } catch {
    return null
  }
}

test('axe finds nothing serious on the hub, the brand page or the sheet over it', async ({ page }) => {
  const axe = axePath()
  test.skip(!axe, 'axe-core is not installed (its own deps: change) and ZI_AXE_PATH is not set')
  const found_: string[] = []
  for (const [name, path] of Object.entries({ hub: '/', brand: pages().brand, sheet: `${pages().brand}#zx=${found.watch}` })) {
    await page.goto(path, slow)
    if (name === 'sheet') await expect(page.getByRole('dialog')).toBeVisible(slow)
    await page.addScriptTag({ path: axe! })
    const serious = await page.evaluate(async () => {
      type Violation = { id: string; impact: string | null; nodes: { target: string[] }[] }
      const run = (window as unknown as { axe: { run: () => Promise<{ violations: Violation[] }> } }).axe.run
      return (await run())
        .violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
        .map((v) => `${v.id} (${v.nodes.length}): ${v.nodes[0]?.target.join(' ')}`)
    })
    found_.push(...serious.map((text) => `${name}: ${text}`))
  }
  expect(found_).toEqual([])
})

test('long, non-Latin and emoji names and missing specs do not push a phone screen sideways', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 })
  const paths = ['/', ...(process.env.ZI_E2E_EXTRACT === '1' ? Object.values(pages()) : [`/brands/qa-atelier-${stamp}`, `/brands/qa-long-${stamp}`, `/brands/qa-atelier-${stamp}/qa-atelier-${stamp}-001`, `/brands/qa-atelier-${stamp}/qa-atelier-${stamp}-007`])]
  const wide: string[] = []
  for (const path of paths) {
    const response = await page.goto(path, slow)
    expect(response!.status(), path).toBe(200)
    const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    if (over > 1) wide.push(`${path}: ${over}px too wide`)
  }
  expect(wide).toEqual([])
})

test('the two fonts come from our own server and are the ones on the page; nothing but photos is asked of another site', async ({ page, baseURL }) => {
  const asked: string[] = []
  // Photos do come from another site: the shop's own CDN.
  page.on('request', (request) => request.resourceType() !== 'image' && asked.push(request.url()))
  await page.goto(pages().brand, { ...slow, waitUntil: 'networkidle' })
  const seen = await page.evaluate(async () => {
    await document.fonts.ready
    const first = (selector: string) => getComputedStyle(document.querySelector(selector)!).fontFamily.split(',')[0]
    // Only ours: the development server's own overlay brings fonts too.
    const ours = [...document.fonts].filter((font) => font.family.startsWith('zi-') && font.status === 'loaded')
    return { loaded: ours.map((font) => font.family).sort(), heading: first('h1'), text: first('.zi-root') }
  })
  expect(seen).toEqual({ loaded: ['zi-cormorant', 'zi-figtree'], heading: 'zi-cormorant', text: 'zi-figtree' })
  expect(asked.filter((url) => /\/_next\/static\/media\/[^/]+\.woff2$/.test(url))).toHaveLength(2)
  expect(asked.filter((url) => /^https?:/.test(url) && !url.startsWith(baseURL!) && !GOOGLE.test(url))).toEqual([])
})

// The owner's limits (AP-17, 26 December 2026): the first view stays under 100 KB without scripts and images, and the
// scripts have a limit of their own, 180 KB.
test('speed on a slow phone connection: main content within 2.5 s, under 100 KB without scripts and images, scripts under 180 KB', async ({ page }) => {
  test.skip(process.env.ZI_E2E_PRODUCTION !== '1', 'only a production build gives real numbers (ZI_E2E_PRODUCTION=1)')
  await page.setViewportSize({ width: 390, height: 844 })
  const session = await page.context().newCDPSession(page)
  await session.send('Network.enable')
  await session.send('Network.setCacheDisabled', { cacheDisabled: true })
  // Chrome's "Fast 4G": 9 Mbit/s down, 1.5 up, 170 ms round trip; and a processor four times slower.
  await session.send('Network.emulateNetworkConditions', { offline: false, latency: 170, downloadThroughput: 1_125_000, uploadThroughput: 187_500 })
  await session.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  const types = new Map<string, string>()
  const names = new Map<string, string>()
  const scripts: [string, number][] = []
  const bytes: Record<string, number> = {}
  session.on('Network.responseReceived', (event) => {
    types.set(event.requestId, event.type)
    names.set(event.requestId, new URL(event.response.url).pathname.split('/').pop()!)
  })
  session.on('Network.loadingFinished', (event) => {
    const type = types.get(event.requestId) ?? 'Other'
    bytes[type] = (bytes[type] ?? 0) + event.encodedDataLength
    if (type === 'Script') scripts.push([names.get(event.requestId) ?? '?', event.encodedDataLength])
  })
  await page.goto(pages().brand, { waitUntil: 'networkidle', timeout: 90_000 })
  // The browser keeps what it painted: ask for it now. Infinity (and so a failure) if it recorded nothing.
  const lcp = await page.evaluate(
    () =>
      new Promise<number>((done) => {
        new PerformanceObserver((list) => done(list.getEntries().at(-1)!.startTime)).observe({ type: 'largest-contentful-paint', buffered: true })
        setTimeout(() => done(Infinity), 5_000)
      }),
  )
  const kb = (n = 0) => Math.round(n / 102.4) / 10
  const firstView = Object.entries(bytes).filter(([type]) => type !== 'Image' && type !== 'Script').reduce((sum, [, n]) => sum + n, 0)
  const script = bytes.Script ?? 0
  console.log(`brand page: main content at ${Math.round(lcp)} ms; ${kb(firstView)} KB without scripts and images, scripts ${kb(script)} KB (` +
    Object.entries(bytes).map(([type, n]) => `${type} ${kb(n)}`).join(', ') + ')')
  console.log('largest scripts: ' + scripts.sort((a, b) => b[1] - a[1]).slice(0, 8).map(([name, n]) => `${name} ${kb(n)}`).join(', '))
  expect.soft(lcp, 'main content (ms)').toBeLessThan(2500)
  expect.soft(firstView, 'bytes without scripts and images').toBeLessThan(100 * 1024)
  expect.soft(script, 'bytes of scripts').toBeLessThan(180 * 1024)
})
