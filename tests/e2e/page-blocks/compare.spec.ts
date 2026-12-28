import { expect, test, type Page } from '@playwright/test'
import axe from 'axe-core'

import type { Watch } from '../../../src/payload-types'
import { E2E_PORT, e2eServerEnv } from '../../../scripts/e2e-guard'

// B-6.9 (PRD PUB-14): the compare page in a real browser, on the server `pnpm test:e2e` starts against the guarded
// test database (playwright.config.ts, scripts/e2e-guard.ts). Made-up watches only, created here through Payload as
// the integration tests do; nothing else in the test database is changed. Person A's route
// src/app/(frontend)/compare/page.tsx draws Person B's Compare block with getCompareWatches().

const BRAND = 'e2e-cmp-atelier'
const LIVE = ['e2e-cmp-one', 'e2e-cmp-two', 'e2e-cmp-three', 'e2e-cmp-four'] as const
const DRAFT = 'e2e-cmp-secret'
const DRAFT_TITLE = 'Unreleased Prototype'
// A made-up retail price on the first watch: the compare page must never show it.
const MADE_UP_PRICE = 97531

const title = (handle: string) => `Model ${handle.replace('e2e-cmp-', '')}`
const name = (handle: string) => `E2E Atelier ${title(handle)}`
const href = (...handles: string[]) =>
  `/compare?w=${encodeURIComponent(handles.map((h) => `${BRAND}/${h}`).join(','))}`

// The settings of the test database only, as the started server gets them: e2eServerEnv() throws unless they pass
// the integration tests' checks, and leaves out PG* settings and every setting that could erase or rebuild a database.
function useTestDatabase(): void {
  const env = e2eServerEnv(process.env)
  for (const key of Object.keys(process.env)) if (!(key in env)) delete process.env[key]
  Object.assign(process.env, env)
}

// The development server compiles each page on its first visit, which on this 8 GB computer can take longer than
// one test's 30 seconds; every test gets more time, and the pages are visited once before the first test.
test.describe.configure({ timeout: 90_000 })

test.beforeAll(async ({ playwright }) => {
  test.setTimeout(240_000)
  useTestDatabase()
  const { getPayload } = await import('payload')
  const { default: config } = await import('../../../src/payload.config')
  const payload = await getPayload({ config })
  // Nothing is deleted (catalogue records are never deleted): a record left by an earlier run is set back instead.
  const brandData = { handle: BRAND, name: 'E2E Atelier', status: 'active' as const }
  const oldBrand = (
    await payload.find({ collection: 'brands', where: { handle: { equals: BRAND } }, limit: 1 })
  ).docs[0]
  const brand = oldBrand
    ? await payload.update({ collection: 'brands', id: oldBrand.id, data: brandData })
    : await payload.create({ collection: 'brands', data: brandData })
  const save = async (data: Omit<Watch, 'id' | 'brand' | 'updatedAt' | 'createdAt'>) => {
    const full = { ...data, brand: brand.id, sourceUrl: 'https://example.com/e2e' } as Watch
    const old = (
      await payload.find({
        collection: 'watches',
        where: { handle: { equals: data.handle } },
        limit: 1,
      })
    ).docs[0]
    if (old) await payload.update({ collection: 'watches', id: old.id, data: full })
    else await payload.create({ collection: 'watches', data: full })
  }
  for (const [n, handle] of LIVE.entries()) {
    await save({
      handle,
      title: title(handle),
      status: 'active',
      reference: `E2E-${n + 1}`,
      caseDiameterMm: 38 + n,
      ...(n === 0
        ? {
            retailPriceUsd: MADE_UP_PRICE,
            retailCurrency: 'USD',
            retailSourceUrl: 'https://example.com/e2e-retail',
          }
        : {}),
    } as Watch)
  }
  await save({ handle: DRAFT, title: DRAFT_TITLE, status: 'draft' } as Watch)

  const warm = await playwright.request.newContext({ baseURL: `http://127.0.0.1:${E2E_PORT}` })
  for (const path of ['/compare', href(LIVE[0]), '/sitemap.xml'])
    await warm.get(path, { timeout: 200_000 })
  await warm.dispose()
})

// While a page streams in behind the loading screen (loading.tsx), the browser briefly holds a second, hidden copy of
// its text outside <main>, so text is looked up inside <main> only.
const columns = (page: Page) => page.locator('main table thead th[scope="col"] a')

async function expectColumns(page: Page, handles: string[]) {
  await expect(columns(page)).toHaveText(handles.map(name))
}

// The browser's choice, once the page has saved it (CompareSync saves it after the page comes to life).
async function expectStored(page: Page, handles: string[]) {
  const picks = handles.map((handle) => ({ brandHandle: BRAND, handle }))
  await expect
    .poll(async () =>
      JSON.parse((await page.evaluate(() => window.localStorage.getItem('zi-compare'))) ?? '[]'),
    )
    .toEqual(picks)
}

test.describe('compare page', () => {
  test('nothing chosen: the empty state, no table and no tray', async ({ page }) => {
    await page.goto('/compare')
    await expect(page.getByRole('heading', { level: 1, name: 'Compare watches' })).toBeVisible()
    await expect(page.locator('main').getByText('Choose up to three watches to compare.')).toBeVisible()
    await expect(page.locator('table')).toHaveCount(0)
    await expect(page.getByRole('navigation', { name: 'Chosen watches' })).toHaveCount(0)
  })

  test('one watch: one column and the hint to add another', async ({ page }) => {
    await page.goto(href(LIVE[0]))
    await expectColumns(page, [LIVE[0]])
    await expect(page.locator('main').getByText('Add another watch to compare it side by side.')).toBeVisible()
    await expect(page.getByRole('row', { name: /Reference/ })).toContainText('E2E-1')
  })

  test('two and then three watches: side by side, in the order chosen', async ({ page }) => {
    await page.goto(href(LIVE[0], LIVE[1]))
    await expectColumns(page, [LIVE[0], LIVE[1]])
    await expect(page.getByText('Add another watch')).toHaveCount(0)

    await page.goto(href(LIVE[2], LIVE[0], LIVE[1]))
    await expectColumns(page, [LIVE[2], LIVE[0], LIVE[1]])
    await expect(page.getByRole('row', { name: /Diameter/ })).toContainText(
      ['40 mm', '38 mm', '39 mm'].join(''),
    )
    // The browser's choice follows the address.
    await expectStored(page, [LIVE[2], LIVE[0], LIVE[1]])
  })

  test('a fourth watch is refused, with a message a person can read', async ({ page }) => {
    await page.goto(href(...LIVE))
    await expectColumns(page, [LIVE[0], LIVE[1], LIVE[2]])
    // getCompareWatches returns at most three, so the page itself must notice that the address asked for more.
    // Inside <main> only: the development server's own "Compiling..." badge is a status too.
    await expect(page.locator('main').getByRole('status')).toHaveText(
      'Only three watches can be compared at once; the others were left out.',
    )
    await expectStored(page, [LIVE[0], LIVE[1], LIVE[2]])
    await expect(page.locator('main')).not.toContainText(name(LIVE[3]))
  })

  test("a draft watch's handle in the address is never shown", async ({ page }) => {
    await page.goto(href(DRAFT, LIVE[1]))
    await expectColumns(page, [LIVE[1]])
    const shown = await page.evaluate(() => ({
      text: document.body.innerText,
      links: [...document.querySelectorAll('[href],[src]')].map(
        (e) => e.getAttribute('href') ?? e.getAttribute('src'),
      ),
      title: document.title,
      stored: window.localStorage.getItem('zi-compare') ?? '',
    }))
    for (const part of [shown.text, shown.title, shown.stored, ...shown.links]) {
      expect(part).not.toContain(DRAFT)
      expect(part).not.toContain(DRAFT_TITLE)
    }
    // The draft's name is nowhere in the page sent, not even hidden.
    expect(await page.content()).not.toContain(DRAFT_TITLE)
  })

  test('no price anywhere on the page', async ({ page }) => {
    await page.goto(href(LIVE[0], LIVE[1], LIVE[2]))
    await expectColumns(page, [LIVE[0], LIVE[1], LIVE[2]])
    // The words inside <main> only: the footer's legal lines (LegalFooter, B-2.8) speak of estimates and prices.
    expect(await page.locator('main').innerText()).not.toMatch(/price|retail|estimate/i)
    // Money and the made-up price: nowhere on the whole page, footer included.
    const text = await page.locator('body').innerText()
    expect(text).not.toMatch(/\$|€|£|USD|EUR|GBP|INR|₹/i)
    expect(text).not.toMatch(/97[,.\s\u00a0\u202f]?531/)
    // Nor in the page sent, written out or as a raw value in the page's data.
    const sent = await page.content()
    expect(sent).not.toMatch(/97[,.\s\u00a0\u202f]531|[:=]\s*"?97531\b|retailPrice/)
  })

  test('keyboard only: Tab reaches every control with a visible focus, Enter and Space work', async ({
    page,
  }) => {
    await page.goto(href(LIVE[0], LIVE[1], LIVE[2]))
    await expectColumns(page, [LIVE[0], LIVE[1], LIVE[2]])
    const controls = await page.locator('main a[href], main button').count()
    expect(controls).toBe(6) // three watch links and three remove links

    const reached: string[] = []
    // A few spare presses: the development server's own overlay button (outside <main>) may take a Tab stop.
    for (let n = 0; n < controls + 6 && reached.length < controls; n++) {
      await page.keyboard.press('Tab')
      const focus = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null
        if (!el || !el.closest('main')) return null
        const style = getComputedStyle(el)
        return {
          label: el.textContent ?? '',
          visible:
            el.matches(':focus-visible') &&
            style.outlineStyle !== 'none' &&
            style.outlineWidth !== '0px',
        }
      })
      if (!focus) continue
      expect(focus.visible, `visible focus on "${focus.label}"`).toBe(true)
      reached.push(focus.label)
    }
    expect(reached).toEqual([
      ...[LIVE[0], LIVE[1], LIVE[2]].map(name),
      ...[LIVE[0], LIVE[1], LIVE[2]].map((h) => `Remove ${name(h)} from the comparison`),
    ])

    // Enter on the last remove link: the comparison without that watch.
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(href(LIVE[0], LIVE[1]))
    await expectColumns(page, [LIVE[0], LIVE[1]])
    await expectStored(page, [LIVE[0], LIVE[1]])

    // The bare compare page keeps the choice in its tray; Space on its button clears the choice.
    await page.goto('/compare')
    const tray = page.getByRole('navigation', { name: 'Chosen watches' })
    await expect(tray).toContainText('2 of 3 watches chosen')
    const clear = tray.getByRole('button', { name: 'Clear the comparison' })
    for (let n = 0; n < 5 && !(await clear.evaluate((el) => el === document.activeElement)); n++)
      await page.keyboard.press('Tab')
    await expect(clear).toBeFocused()
    await page.keyboard.press('Space')
    await expect(tray).toHaveCount(0)
    await expectStored(page, [])
  })

  test('the tray link opens the comparison with Enter', async ({ page }) => {
    await page.goto(href(LIVE[0], LIVE[1]))
    await expectColumns(page, [LIVE[0], LIVE[1]])
    await expectStored(page, [LIVE[0], LIVE[1]])
    await page.goto('/compare')
    const link = page.getByRole('link', { name: 'Compare 2 watches' })
    for (let n = 0; n < 5 && !(await link.evaluate((el) => el === document.activeElement)); n++)
      await page.keyboard.press('Tab')
    await expect(link).toBeFocused()
    await page.keyboard.press('Enter')
    await expectColumns(page, [LIVE[0], LIVE[1]])
  })

  test('never indexed: a robots noindex tag, and not in the sitemap', async ({ page, request }) => {
    await page.goto(href(LIVE[0], LIVE[1]))
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /\bnoindex\b/)
    // What a search engine's crawler gets: the tag is in the page it is sent.
    const crawler = await request.get(href(LIVE[0], LIVE[1]), {
      headers: { 'user-agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' },
    })
    expect(await crawler.text()).toMatch(/<meta name="robots" content="noindex[^"]*"/)

    // A smoke check: while indexing is off (until AP-31) the sitemap is empty whatever it would hold. The rule itself,
    // with indexing on, is Person A's unit test tests/unit/pages/compare-route.test.tsx.
    const sitemap = await request.get('/sitemap.xml')
    expect(sitemap.status()).toBe(200)
    expect(await sitemap.text()).not.toContain('/compare')
  })

  // axe-core (added by #60, A-2.12) checks every state of the page in the browser against the WCAG 2.0, 2.1 and 2.2
  // A and AA rules. A serious or critical issue fails the test and is named with the state and the element it is on.
  test('axe: no serious or critical accessibility issue', async ({ page }) => {
    // Five page states, each with the 1.4 MB axe script added and run: more time than the other tests need.
    test.setTimeout(180_000)
    const states: Array<[string, string, () => Promise<void>]> = [
      [
        'nothing chosen',
        '/compare',
        () => expect(page.locator('main').getByText('Choose up to three watches to compare.')).toBeVisible(),
      ],
      ['one watch', href(LIVE[0]), () => expectColumns(page, [LIVE[0]])],
      [
        'three watches',
        href(LIVE[0], LIVE[1], LIVE[2]),
        () => expectColumns(page, [LIVE[0], LIVE[1], LIVE[2]]),
      ],
      [
        'a fourth refused',
        href(...LIVE),
        () =>
          // The note is empty until the page comes to life, so wait for its words, not for the element.
          expect(page.locator('main').getByRole('status')).toHaveText(
            'Only three watches can be compared at once; the others were left out.',
          ),
      ],
      [
        'the tray',
        '/compare',
        () => expect(page.getByRole('navigation', { name: 'Chosen watches' })).toBeVisible(),
      ],
    ]
    const issues: string[] = []
    for (const [state, path, ready] of states) {
      await page.goto(path)
      await ready()
      await page.addScriptTag({ content: axe.source })
      const { violations } = await page.evaluate(() =>
        // Next's development overlay is not part of the page: it is left out.
        (window as unknown as { axe: typeof axe }).axe.run(
          { exclude: [['nextjs-portal']] },
          {
            runOnly: {
              type: 'tag',
              values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
            },
          },
        ),
      )
      for (const v of violations)
        if (v.impact === 'serious' || v.impact === 'critical')
          issues.push(
            `${state}: ${v.id} (${v.impact}) on ${v.nodes.map((n) => n.target.flat().join(' >>> ')).join(', ')}`,
          )
    }
    expect(issues).toEqual([])
  })

  for (const width of [375, 1280]) {
    test(`screenshots at ${width} px wide`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(href(LIVE[0], LIVE[1], LIVE[2]))
      await expectColumns(page, [LIVE[0], LIVE[1], LIVE[2]])
      await expectStored(page, [LIVE[0], LIVE[1], LIVE[2]])
      await page.screenshot({
        path: testInfo.outputPath(`compare-3-watches-${width}.png`),
        fullPage: true,
      })
      await page.goto('/compare')
      await expect(page.getByRole('navigation', { name: 'Chosen watches' })).toBeVisible()
      await page.screenshot({
        path: testInfo.outputPath(`compare-tray-${width}.png`),
        fullPage: true,
      })
    })
  }
})
