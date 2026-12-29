// A-2.11 (PRD PUB-4, plan decision 7): a sample old #zx= link opens the right watch in a real browser. The data is made
// up and written through the API of the server this run started, which is on the test database (scripts/e2e-guard.ts).
import { expect, test, type APIRequestContext } from '@playwright/test'

import { makeOwner } from './owner'

const stamp = Date.now().toString(36)
const brand = `zx-atelier-${stamp}`
const first = `zx-first-${stamp}`
const second = `zx-second-${stamp}`
const renamed = `zx-renamed-${stamp}`

test.describe.configure({ mode: 'serial', timeout: 240_000 })
const slow = { timeout: 90_000 } // the development server builds a page the first time it is asked for

async function send(api: APIRequestContext, method: 'post' | 'patch', path: string, data: unknown) {
  const response = await api[method](path, { data })
  expect(response.ok(), `${method} ${path}: ${response.status()} ${await response.text()}`).toBeTruthy()
  return response.json()
}

test.beforeAll(async ({ playwright }) => {
  // The seeding calls come from this test, not from another website: say so, or Payload ignores the sign-in cookie.
  const api = await playwright.request.newContext({
    baseURL: test.info().project.use.baseURL,
    extraHTTPHeaders: { 'Sec-Fetch-Site': 'same-origin' },
  })
  await send(api, 'post', '/api/users/login', await makeOwner())
  const { doc: made } = await send(api, 'post', '/api/brands', {
    handle: brand, name: `Zx Atelier ${stamp}`, country: 'Switzerland', tier: 'Independent', story: 'A made-up brand.',
  })
  let secondId = 0
  for (const [handle, title, reference] of [[first, 'First Piece', 'ZX-1'], [second, 'Second Piece', 'ZX-2']]) {
    const { doc } = await send(api, 'post', '/api/watches', {
      handle, brand: made.id, title, reference, audience: 'unisex', productionStatus: 'in_production',
      editionType: 'regular', sourceUrl: 'https://www.example.com/w', caseMaterial: 'Steel', caseDiameterMm: 39,
    })
    secondId = doc.id
  }
  await send(api, 'post', '/api/activation', { brandId: made.id, mode: 'confirm' })
  await send(api, 'patch', `/api/watches/${secondId}`, { handle: renamed })
  await api.dispose()
})

test('an old link opens the right watch over the brand page, and Close goes back to the brand page', async ({ page }) => {
  await page.goto(`/brands/${brand}#zx=${first}`)
  const sheet = page.getByRole('dialog')
  await expect(sheet).toBeVisible(slow)
  await expect(sheet.getByRole('heading', { level: 1 })).toContainText('First Piece')
  await expect(page).toHaveURL(new RegExp(`/brands/${brand}/${first}$`))
  await sheet.getByRole('button', { name: 'Close' }).click()
  await expect(sheet).toBeHidden()
  await expect(page).toHaveURL(new RegExp(`/brands/${brand}$`))
})

for (const width of [375, 1280]) {
  test(`at ${width} px the pop-up is indented like the watch's own page, and Close stands in line with it`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    const left = async (box: ReturnType<typeof page.locator>) => (await box.boundingBox())!.x
    await page.goto(`/brands/${brand}/${first}`)
    // Measured at the breadcrumb: on a wide screen the title stands in the right-hand column of the watch's own page.
    const own = await left(page.getByRole('navigation', { name: 'Breadcrumb' })) - await left(page.locator('article'))
    await page.goto(`/brands/${brand}#zx=${first}`)
    const sheet = page.getByRole('dialog')
    await expect(sheet.getByRole('heading', { level: 1 })).toBeVisible(slow)
    const title = await left(sheet.getByRole('heading', { level: 1 }))
    expect(title - await left(page.locator('.zi-sheet'))).toBe(own)
    expect(await left(sheet.getByRole('button', { name: 'Close' }))).toBe(title)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  })
}

test('an old link to a watch renamed since opens it under its new address', async ({ page }) => {
  await page.goto(`/brands/${brand}#zx=${second}`)
  await expect(page.getByRole('dialog').getByRole('heading', { level: 1 })).toContainText('Second Piece', slow)
  await expect(page).toHaveURL(new RegExp(`/brands/${brand}/${renamed}$`))
})

test('any other fragment leaves the brand page as it is', async ({ page }) => {
  await page.goto(`/brands/${brand}#reviews`)
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Zx Atelier', slow)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page).toHaveURL(new RegExp(`/brands/${brand}#reviews$`))
})
