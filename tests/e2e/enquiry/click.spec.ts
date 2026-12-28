import { expect, test } from '@playwright/test'
import type { Payload } from 'payload'

import type { Watch } from '../../../src/payload-types'
import { E2E_PORT, e2eServerEnv } from '../../../scripts/e2e-guard'

// B-2.2 (PRD LEAD-1), written in the B-1.16 early pass: "Clicking Enquire stores one row". A real browser on the
// server `pnpm test:e2e` starts against the guarded test database (playwright.config.ts, scripts/e2e-guard.ts). A
// made-up brand and watch only, created through Payload as the integration tests do; WhatsApp itself is never
// reached (wa.me is answered by a stand-in page), and no catalogue record or lead row is deleted.

const BRAND = 'e2e-clk-atelier'
const WATCH = 'e2e-clk-one'
const CODE = `ZI-${WATCH}`

// The settings of the test database only, as the started server gets them: e2eServerEnv() throws unless they pass
// the integration tests' checks, and leaves out PG* settings and every setting that could erase or rebuild a database.
function useTestDatabase(): void {
  const env = e2eServerEnv(process.env)
  for (const key of Object.keys(process.env)) if (!(key in env)) delete process.env[key]
  Object.assign(process.env, env)
}

let payload: Payload
let brandId: number
let watchId: number

const clickRows = async () =>
  (
    await payload.find({
      collection: 'leads',
      where: { code: { equals: CODE }, type: { equals: 'enquiry' } },
      sort: '-createdAt',
      depth: 0,
      limit: 100,
    })
  ).docs

// The development server compiles each page on its first visit, which on this 8 GB computer can take longer than
// one test's 30 seconds; the test gets more time, and the page is visited once before it.
test.describe.configure({ timeout: 120_000 })

test.beforeAll(async ({ playwright }) => {
  test.setTimeout(300_000)
  useTestDatabase()
  const { getPayload } = await import('payload')
  const { default: config } = await import('../../../src/payload.config')
  payload = await getPayload({ config })
  // Nothing is deleted: a record left by an earlier run is set back instead.
  const brandData = { handle: BRAND, name: 'E2E Click Atelier', status: 'active' as const }
  const oldBrand = (await payload.find({ collection: 'brands', where: { handle: { equals: BRAND } }, limit: 1 }))
    .docs[0]
  const brand = oldBrand
    ? await payload.update({ collection: 'brands', id: oldBrand.id, data: brandData })
    : await payload.create({ collection: 'brands', data: brandData })
  brandId = brand.id
  const watchData = {
    handle: WATCH,
    title: 'Model Click',
    status: 'active',
    reference: 'E2E-CLK-1',
    brand: brand.id,
    sourceUrl: 'https://example.com/e2e-click',
  } as Watch
  const oldWatch = (await payload.find({ collection: 'watches', where: { handle: { equals: WATCH } }, limit: 1 }))
    .docs[0]
  const watch = oldWatch
    ? await payload.update({ collection: 'watches', id: oldWatch.id, data: watchData })
    : await payload.create({ collection: 'watches', data: watchData })
  watchId = watch.id

  const warm = await playwright.request.newContext({ baseURL: `http://127.0.0.1:${E2E_PORT}` })
  await warm.get(`/brands/${BRAND}/${WATCH}`, { timeout: 280_000 })
  await warm.dispose()
})

test('clicking Enquire on WhatsApp stores exactly one click row, with the click fields only', async ({
  page,
  context,
}) => {
  // WhatsApp is never contacted: the new tab gets a stand-in page.
  await context.route('https://wa.me/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: '<p>WhatsApp stand-in</p>' }),
  )
  const before = (await clickRows()).length

  await page.goto(`/brands/${BRAND}/${WATCH}`)
  const link = page.getByRole('link', { name: 'Enquire on WhatsApp' })
  await expect(link).toHaveAttribute('href', new RegExp(`^https://wa\\.me/.*${CODE}`))

  const sent = page.waitForRequest(
    (request) => request.method() === 'POST' && new URL(request.url()).pathname === '/api/enquiry-click',
  )
  const whatsapp = context.waitForEvent('page')
  // Focus and Enter: a mouse click on a link stalled for minutes on this machine in long runs (B-2.10 notes).
  await link.focus()
  await page.keyboard.press('Enter')
  await sent
  await (await whatsapp).close()

  await expect.poll(async () => (await clickRows()).length, { timeout: 15_000 }).toBe(before + 1)
  // One click, one row: nothing more arrives afterwards.
  await page.waitForTimeout(2_000)
  const rows = await clickRows()
  expect(rows).toHaveLength(before + 1)

  const row = rows[0]
  expect(row.type).toBe('enquiry')
  expect(row.code).toBe(CODE)
  expect(row.watch).toBe(watchId)
  expect(row.brand).toBe(brandId)
  expect(row.page).toBe(`/brands/${BRAND}/${WATCH}`)
  // A click row never holds a name or any contact detail (B-2.2).
  for (const personal of ['name', 'contact', 'whatsapp', 'email'] as const) expect(row[personal] ?? null).toBeNull()
})
