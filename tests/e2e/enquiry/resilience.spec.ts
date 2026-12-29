import { randomBytes } from 'node:crypto'

import { expect, test, type APIRequestContext, type Browser, type BrowserContext } from '@playwright/test'

import type { Watch } from '../../../src/payload-types'
import { E2E_PORT, e2eServerEnv } from '../../../scripts/e2e-guard'
import { BRAND_PAGE_SIZE } from '../../../src/server/queries/shape'

// B-2.14 (P2-37, P2-39): the speed, freshness and resilience checks of gate 2 that can be proved on this computer, in a
// real browser, on the server `pnpm test:e2e` starts against the guarded test database (playwright.config.ts,
// scripts/e2e-guard.ts). Made-up records only, created here through Payload as the other end-to-end tests do; nothing
// is deleted except this file's own document locks. The proofs on staging (2,000+ references, speed on 4G, a cached
// page with the app stopped) are in ops/checks/phase-2-resilience.md and are held with B-2.9's staging.
//
//   G2.8  the biggest brand's search finds a reference that sits beyond the first page
//   G2.9  an edit and a photo take-down show on the public page within 5 minutes
//   P2-39 the last dated exchange rate shows, marked, when the source is down
//   P2-39 two editors open the same watch: the second cannot save while the first has it open

const BRAND = 'e2e-res-big'
const BRAND_NAME = 'E2E Resilience House'
// Two full brand pages and one card more: the last reference is on page 3.
const COUNT = BRAND_PAGE_SIZE * 2 + 1
const pad = (n: number) => String(n).padStart(3, '0')
const handleOf = (n: number) => `e2e-res-w-${pad(n)}`
const titleOf = (n: number) => `Model ${pad(n)}`
const referenceOf = (n: number) => `E2E-RES-${pad(n)}`
const LAST = COUNT
const EDITED = 1
const PHOTO = 2
const LOCKED = 3
const PHOTO_URL = 'https://cdn.shopify.com/s/files/e2e/resilience-photo.jpg'
// The switcher offers only the currencies of OFFERED_CURRENCIES (issue 119), so the made-up code XTS never shows there.
// The Icelandic krona is a real one that no other browser test uses; its rate in this test is made up.
const TEST_CURRENCY = 'ISK'
const OLD_RATE_DAY = '2026-01-15'

// A new made-up password for each run: never written down, never shown.
const PASSWORD = `e2e-${randomBytes(18).toString('hex')}`
const EDITORS = ['e2e-res-editor-one@example.com', 'e2e-res-editor-two@example.com'] as const
// The made-up owner the other end-to-end tests share (tests/e2e/pages/quality.spec.ts, zx-link.spec.ts). On an empty
// test database the first account always becomes the owner (src/collections/Users.ts), so it is made first: otherwise
// an editor of this file would become the only owner and could never be an editor again.
const SHARED_OWNER = { email: 'owner-zx-e2e@example.test', password: 'Made-up-local-test-pass-27' }

const watchPath = (n: number) => `/brands/${BRAND}/${handleOf(n)}`
const ids = new Map<number, number | string>()

// The settings of the test database only, as the started server gets them: e2eServerEnv() throws unless they pass
// the integration tests' checks, and leaves out PG* settings and every setting that could erase or rebuild a database.
function pointAtTestDatabase(): void {
  const env = e2eServerEnv(process.env)
  for (const key of Object.keys(process.env)) if (!(key in env)) delete process.env[key]
  Object.assign(process.env, env)
}

// The settings are swapped once per worker: a second swap would find DATABASE_URL already set to the test database and
// the guard would (rightly) refuse it, so every test shares this one Payload.
let testPayload: ReturnType<typeof loadPayload> | undefined
async function loadPayload() {
  pointAtTestDatabase()
  const { getPayload } = await import('payload')
  const { default: config } = await import('../../../src/payload.config')
  return getPayload({ config })
}
const payloadOfTestDatabase = () => (testPayload ??= loadPayload())

// Every browser context of this file answers the made-up photo address itself: it is never fetched from the internet.
async function stubPhotoHost(context: BrowserContext): Promise<void> {
  await context.route('https://cdn.shopify.com/**', (route) => route.fulfill({ status: 204, body: '' }))
}

// These API calls come from this test, not from another website: say so, or Payload ignores the sign-in cookie (as in
// tests/e2e/pages/quality.spec.ts). A real browser page says it by itself.
const SAME_ORIGIN = { headers: { 'Sec-Fetch-Site': 'same-origin' } }

/** The server's answer, for a failed check's message (made-up records only; no secret is in it). */
async function answerOf(response: { status(): number; text(): Promise<string> }): Promise<string> {
  return `${response.status()} ${(await response.text()).slice(0, 300)}`
}

async function signIn(request: APIRequestContext, email: string): Promise<void> {
  const answer = await request.post('/api/users/login', { ...SAME_ORIGIN, data: { email, password: PASSWORD } })
  expect(answer.ok(), `sign-in of ${email}`).toBe(true)
}

async function editorBrowser(browser: Browser, email: string) {
  const context = await browser.newContext({ baseURL: `http://127.0.0.1:${E2E_PORT}` })
  await stubPhotoHost(context)
  await signIn(context.request, email)
  return context
}

// The development server compiles each page on its first visit, which on this 8 GB computer can take longer than one
// test's 30 seconds. The tests share records, so they run one after another.
test.describe.configure({ mode: 'serial', timeout: 120_000 })
// No trace: a trace would keep the sign-in requests, made-up password and session cookie included.
test.use({ trace: 'off' })
test.beforeEach(async ({ context }) => stubPhotoHost(context))

test.beforeAll(async ({ playwright }) => {
  test.setTimeout(480_000)
  const payload = await payloadOfTestDatabase()

  // The big brand and its watches; a record left by an earlier run is set back, never deleted.
  const brandData = { handle: BRAND, name: BRAND_NAME, status: 'active' as const }
  const oldBrand = (await payload.find({ collection: 'brands', where: { handle: { equals: BRAND } }, limit: 1 })).docs[0]
  const brand = oldBrand
    ? await payload.update({ collection: 'brands', id: oldBrand.id, data: brandData })
    : await payload.create({ collection: 'brands', data: brandData })
  for (let n = 1; n <= COUNT; n++) {
    const data = {
      handle: handleOf(n),
      title: titleOf(n),
      reference: referenceOf(n),
      status: 'active',
      brand: brand.id,
      sourceUrl: 'https://example.com/e2e-resilience',
    } as Watch
    const old = (await payload.find({ collection: 'watches', where: { handle: { equals: data.handle } }, limit: 1 })).docs[0]
    const saved = old
      ? await payload.update({ collection: 'watches', id: old.id, data })
      : await payload.create({ collection: 'watches', data })
    ids.set(n, saved.id)
  }

  // One cleared, credited photo on its watch. Saving a photo through Payload asks cdn.shopify.com whether the link is a
  // real image (src/hooks/check-image-link.ts), which a made-up link is not; so this fixture row is put into the test
  // database below the save rules. The take-down in the test goes through the normal API and its rules.
  const photoWatch = ids.get(PHOTO) as number | string
  const photo = { watch: photoWatch, brand: brand.id, url: PHOTO_URL, position: 0, alt: 'Made-up photo', credit: 'E2E Studio', sourceUrl: 'https://example.com/e2e-photo', permission: 'public_credited' }
  const oldPhoto = (await payload.find({ collection: 'images', where: { url: { equals: PHOTO_URL } }, limit: 1, depth: 0 })).docs[0]
  if (oldPhoto) await payload.db.updateOne({ collection: 'images', where: { id: { equals: oldPhoto.id } }, data: photo })
  else await payload.db.create({ collection: 'images', data: photo })

  // The last rate the source gave, days ago: the daily job could not reach the source since (A-2.8 keeps it, marked).
  // Its confirmation time is set in the past below the save rules, as a source that has been down for days leaves it.
  const old = new Date(`${OLD_RATE_DAY}T12:00:00.000Z`).toISOString()
  const rate = { currency: TEST_CURRENCY, date: old, perUsd: 0.5, source: 'e2e-resilience', createdAt: old, updatedAt: old }
  const oldRate = (await payload.find({ collection: 'fx-rates', where: { currency: { equals: TEST_CURRENCY } }, limit: 1, depth: 0 })).docs[0]
  if (oldRate) await payload.db.updateOne({ collection: 'fx-rates', where: { id: { equals: oldRate.id } }, data: rate })
  else await payload.db.create({ collection: 'fx-rates', data: rate })
  const storedRate = (await payload.find({ collection: 'fx-rates', where: { currency: { equals: TEST_CURRENCY } }, limit: 1, depth: 0 })).docs[0]
  expect(storedRate.updatedAt.slice(0, 10), 'the stored rate must look days old').toBe(OLD_RATE_DAY)

  // The shared owner first, then two editors with a new made-up password each run; any lock an earlier run left on the
  // locked watch is cleared.
  const owner = (await payload.find({ collection: 'users', where: { email: { equals: SHARED_OWNER.email } }, limit: 1 })).docs[0]
  if (!owner) await payload.create({ collection: 'users', data: { ...SHARED_OWNER, role: 'owner' } })
  for (const email of EDITORS) {
    const user = (await payload.find({ collection: 'users', where: { email: { equals: email } }, limit: 1 })).docs[0]
    const data = { email, password: PASSWORD, role: 'editor' as const, loginAttempts: 0, lockUntil: null }
    if (user) await payload.update({ collection: 'users', id: user.id, data })
    else await payload.create({ collection: 'users', data })
  }
  await payload.delete({
    collection: 'payload-locked-documents',
    where: { and: [{ 'document.relationTo': { equals: 'watches' } }, { 'document.value': { equals: ids.get(LOCKED) } }] },
  })

  // Each page is compiled once before the first test.
  const warm = await playwright.request.newContext({ baseURL: `http://127.0.0.1:${E2E_PORT}` })
  for (const path of [`/brands/${BRAND}`, watchPath(EDITED), '/admin/login']) await warm.get(path, { timeout: 240_000 })
  // The resets above were written by this process, which holds no page cache. Saved once more through the server, they
  // purge the pages a run in the last 5 minutes left cached (the edited title, the taken-down photo).
  await signIn(warm, EDITORS[0])
  const photoId = (await payload.find({ collection: 'images', where: { url: { equals: PHOTO_URL } }, limit: 1, depth: 0 })).docs[0].id
  for (const [path, data] of [
    [`/api/watches/${ids.get(EDITED)}`, { title: titleOf(EDITED) }],
    [`/api/images/${photoId}`, { permission: 'public_credited' }],
  ] as const) {
    const reset = await warm.patch(path, { ...SAME_ORIGIN, data })
    expect(reset.ok(), `reset through the server: ${await answerOf(reset)}`).toBe(true)
  }
  await warm.dispose()
})

test('G2.8: the big brand page shows one page of cards, and its search finds a reference beyond the first page', async ({ page }) => {
  await page.goto(`/brands/${BRAND}`)
  await expect(page.getByRole('heading', { level: 2, name: titleOf(1), exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { level: 2, name: titleOf(LAST), exact: true })).toHaveCount(0)
  await expect(page.locator('h2', { hasText: /^Model \d{3}$/ })).toHaveCount(BRAND_PAGE_SIZE)

  await page.goto(`/brands/${BRAND}?q=${referenceOf(LAST)}`)
  await expect(page.getByRole('heading', { level: 2, name: titleOf(LAST), exact: true })).toBeVisible()
  // Only that watch's card answers the search (its heading may be drawn more than once by the layout).
  const found = await page.locator('h2', { hasText: /^Model \d{3}$/ }).allTextContents()
  console.log(`G2.8 search ${referenceOf(LAST)} found: ${JSON.stringify(found)}`)
  expect([...new Set(found)], 'the search finds that one watch only').toEqual([titleOf(LAST)])
})

test('G2.9: an edit made by an editor shows on the public page well within 5 minutes', async ({ page, browser }) => {
  await page.goto(watchPath(EDITED))
  await expect(page.locator('h1')).toContainText(titleOf(EDITED))

  const editor = await editorBrowser(browser, EDITORS[0])
  const newTitle = `${titleOf(EDITED)} Edited ${randomBytes(3).toString('hex')}`
  const saved = await editor.request.patch(`/api/watches/${ids.get(EDITED)}`, { ...SAME_ORIGIN, data: { title: newTitle } })
  expect(saved.ok(), `the editor may save the watch: ${await answerOf(saved)}`).toBe(true)
  await editor.close()

  const start = Date.now()
  await expect(async () => {
    await page.reload()
    await expect(page.locator('h1')).toContainText(newTitle, { timeout: 2_000 })
  }).toPass({ timeout: 300_000 })
  console.log(`[G2.9] the edit showed after ${Math.round((Date.now() - start) / 1000)} s (the limit is 300 s)`)
})

test('G2.9: a photo take-down shows on the public page well within 5 minutes', async ({ page, browser }) => {
  await page.goto(watchPath(PHOTO))
  await expect(page.locator(`img[src="${PHOTO_URL}"]`)).toHaveCount(1)

  const editor = await editorBrowser(browser, EDITORS[0])
  const photos = await editor.request.get(`/api/images?where[url][equals]=${encodeURIComponent(PHOTO_URL)}&depth=0`, SAME_ORIGIN)
  const photoId = (await photos.json()).docs[0].id
  const takenDown = await editor.request.patch(`/api/images/${photoId}`, { ...SAME_ORIGIN, data: { permission: 'removed_on_request' } })
  expect(takenDown.ok(), `the editor may take the photo down: ${await answerOf(takenDown)}`).toBe(true)
  await editor.close()

  const start = Date.now()
  await expect(async () => {
    await page.reload()
    await expect(page.locator(`img[src="${PHOTO_URL}"]`)).toHaveCount(0, { timeout: 2_000 })
  }).toPass({ timeout: 300_000 })
  console.log(`[G2.9] the take-down showed after ${Math.round((Date.now() - start) / 1000)} s (the limit is 300 s)`)
})

test('P2-39: with the rate source down, the last dated rate shows and says it is the last one', async ({ page }) => {
  await page.goto(watchPath(EDITED))
  const menu = page.getByLabel('Currency').first()
  // The pages keep the rate list for an hour (src/features/currency-switcher/load-rates.ts): a list read before this
  // file stored its test rate does not offer it yet.
  await expect(
    menu.locator(`option[value="${TEST_CURRENCY}"]`),
    `${TEST_CURRENCY} is not offered: the server still has a rate list from before this run (kept up to an hour); run again later`,
  ).toHaveCount(1)
  const note = page.locator('[data-currency]').first()
  // Chosen again until the page has started (the development server can answer before the page reacts).
  await expect(async () => {
    await menu.selectOption(TEST_CURRENCY)
    await expect(note).toContainText('converted from US dollars at the rate of 15 January 2026,', { timeout: 2_000 })
  }).toPass({ timeout: 60_000 })
  await expect(note).toContainText('This is the last rate we could get.')
})

test('P2-39: two editors open the same watch; the second cannot save while the first has it open', async ({ browser }) => {
  const payload = await payloadOfTestDatabase()
  const id = ids.get(LOCKED) as number | string
  const first = await editorBrowser(browser, EDITORS[0])
  const second = await editorBrowser(browser, EDITORS[1])
  try {
    // The first editor opens the watch in the admin and starts typing: Payload locks the document for them.
    const firstPage = await first.newPage()
    await firstPage.goto(`/admin/collections/watches/${id}`)
    const title = firstPage.locator('#field-title')
    await expect(title).toBeVisible({ timeout: 90_000 })
    // Typed again until the form has started and Payload has stored the lock.
    let typed = 0
    await expect(async () => {
      await title.fill(`${titleOf(LOCKED)} being edited ${++typed}`)
      const locks = await payload.find({
        collection: 'payload-locked-documents',
        where: { and: [{ 'document.relationTo': { equals: 'watches' } }, { 'document.value': { equals: id } }] },
        limit: 1,
      })
      expect(locks.totalDocs, 'Payload should lock the watch for the first editor').toBe(1)
    }).toPass({ timeout: 90_000, intervals: [2_000] })

    // The second editor's save is refused, and nothing changes.
    const refused = await second.request.patch(`/api/watches/${id}`, { ...SAME_ORIGIN, data: { title: `${titleOf(LOCKED)} second editor` } })
    expect(refused.status(), `the second save must be refused as locked: ${await answerOf(refused)}`).toBe(423)
    const stored = await payload.findByID({ collection: 'watches', id, depth: 0 })
    expect(stored.title).toBe(titleOf(LOCKED))

    // In the admin the second editor is told someone else is editing it.
    const secondPage = await second.newPage()
    await secondPage.goto(`/admin/collections/watches/${id}`)
    await expect(secondPage.getByText(/currently editing|is editing|locked/i).first()).toBeVisible({ timeout: 90_000 })
  } finally {
    await first.close()
    await second.close()
  }
})
