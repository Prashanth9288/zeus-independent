// A-2.10: our styles and the store theme must not change each other. It runs against the trial page (A-2.2) as the dev
// store shows it, and against the same page from the app, and is skipped unless both addresses are given:
//   ZI_TRIAL_STORE_URL   the dev store's address of the Liquid trial page, such as https://<dev store>/apps/zi/liquid
//   ZI_TRIAL_APP_URL     the app's own, such as http://127.0.0.1:3000/trial
//   ZI_TRIAL_STORE_PASSWORD   only if the dev store asks for its storefront password
import { expect, type Page, test } from '@playwright/test'

const STORE = process.env.ZI_TRIAL_STORE_URL
const APP = process.env.ZI_TRIAL_APP_URL

const OURS = 'link[rel="stylesheet"][href*="/_next/static/"]'
const THEME = ['body', 'header', 'footer', 'header a', 'footer a', 'header button', 'footer button']
const OUR_PARTS = ['.zi-root .zi-heading', '.zi-root .zi-text', '.zi-root .zi-link', '.zi-root .zi-button']
const LOOKS = [
  'color', 'background-color', 'font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing',
  'text-transform', 'text-decoration-line', 'margin-top', 'margin-bottom', 'padding-top', 'padding-left',
  'border-top-width', 'border-top-color', 'border-top-left-radius', 'box-sizing',
]

test.skip(!STORE || !APP, 'Set ZI_TRIAL_STORE_URL and ZI_TRIAL_APP_URL to run this (A-2.10).')

const looks = (page: Page, selectors: string[]) =>
  page.evaluate(
    ([wanted, properties]) =>
      Object.fromEntries(
        wanted.map((selector) => {
          const element = document.querySelector(selector)
          if (!element) return [selector, null]
          const style = getComputedStyle(element)
          return [selector, Object.fromEntries(properties.map((name) => [name, style.getPropertyValue(name)]))]
        }),
      ),
    [selectors, LOOKS],
  )

async function openStore(page: Page): Promise<void> {
  await page.goto(STORE!)
  const password = process.env.ZI_TRIAL_STORE_PASSWORD
  if (password && (await page.locator('input[type="password"]').count()) > 0) {
    await page.locator('input[type="password"]').first().fill(password)
    await page.keyboard.press('Enter')
    await page.waitForLoadState()
    await page.goto(STORE!)
  }
  await expect(page.locator('[data-zi-trial]'), 'the trial page is not at this address').toBeVisible()
}

test('the store theme looks the same with our stylesheet on and off', async ({ page }) => {
  await openStore(page)
  await expect(page.locator('header').first(), 'the store put no header around the page').toBeAttached()
  await expect(page.locator('footer').first(), 'the store put no footer around the page').toBeAttached()
  const themeOn = await looks(page, THEME)
  const oursOn = await looks(page, OUR_PARTS)
  await page.evaluate((selector) => {
    for (const link of document.querySelectorAll<HTMLLinkElement>(selector)) link.disabled = true
  }, OURS)
  // Proof that the stylesheet really was switched off.
  expect(await looks(page, OUR_PARTS)).not.toEqual(oursOn)
  expect(await looks(page, THEME)).toEqual(themeOn)
})

test('our headings, links and buttons look the same in the store as on the app’s own page', async ({ page }) => {
  await openStore(page)
  const inStore = await looks(page, OUR_PARTS)
  await page.goto(APP!)
  expect(inStore).toEqual(await looks(page, OUR_PARTS))
})

test('our stylesheet is in the store page exactly once', async ({ page }) => {
  await openStore(page)
  const hrefs = await page.locator(OURS).evaluateAll((links) => links.map((link) => link.getAttribute('href')))
  expect(hrefs).toHaveLength(1)
})
