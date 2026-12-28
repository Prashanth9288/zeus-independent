// @vitest-environment jsdom
// The /compare route, asked for by Person B in "[for A] route: add the /compare route (B-6.9)" (issue 48): a thin
// wrapper (guide section 4.6) around Person B's Compare. In unit tests the page-data functions are the sample
// stand-ins, so the watches below are made up.
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import ComparePage, { generateMetadata } from '@/app/(frontend)/compare/page'
import { metadata as layoutMetadata } from '@/app/(frontend)/layout'
import { COMPARE_PATH } from '@/features/compare'
import { COMPARE_EMPTY_MESSAGE } from '@/features/compare/copy'
import { buildSitemap } from '@/lib/seo'
import { comparePath } from '@/lib/seo/paths'
import { getSitemapEntries } from '@/server/queries'

const atelier = (n: string) => `sample-atelier/sample-atelier-${n}`
const maison = 'sample-maison/sample-maison-001'

/** The page as a visitor to /compare?w=... receives it. */
async function open(w?: string | string[]) {
  const element = await ComparePage({ searchParams: Promise.resolve(w === undefined ? {} : { w }) })
  const page = document.createElement('div')
  page.innerHTML = renderToStaticMarkup(element)
  return page
}
/** The watch page each column of the table links to. */
const columns = (page: HTMLElement) =>
  [...page.querySelectorAll('th[scope="col"] a[href^="/brands/"]')].map((link) => link.getAttribute('href'))

describe('the /compare page', () => {
  it('shows the watches named in ?w=, in that order', async () => {
    expect(columns(await open(`${maison},${atelier('001')}`))).toEqual([
      '/brands/sample-maison/sample-maison-001',
      '/brands/sample-atelier/sample-atelier-001',
    ])
  })

  it('never shows a draft watch, and at most three', async () => {
    const page = await open(['sample-atelier/sample-atelier-draft', atelier('001'), atelier('002'), atelier('003'), maison].join(','))
    expect(columns(page)).toEqual([
      '/brands/sample-atelier/sample-atelier-001',
      '/brands/sample-atelier/sample-atelier-002',
      '/brands/sample-atelier/sample-atelier-003',
    ])
  })

  it('with nothing chosen says so and draws no table', async () => {
    const page = await open()
    expect(page.querySelector('table')).toBeNull()
    expect(page.textContent).toContain(COMPARE_EMPTY_MESSAGE)
  })

  it('is never indexed', () => {
    expect(generateMetadata()).toMatchObject({ title: 'Compare watches', robots: { index: false, follow: true } })
  })

  it('has its own description and a canonical address on the public base, whatever watches are chosen (issue 102)', () => {
    vi.stubEnv('ZI_PUBLIC_URL', 'https://shop.example.test/apps/zi')
    try {
      const head = generateMetadata()
      expect(head.alternates).toEqual({ canonical: 'https://shop.example.test/apps/zi/compare' })
      expect(head.description).toMatch(/compare/i)
      expect(head.description).not.toBe(layoutMetadata.description)
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('has its address written down with the others', () => {
    expect(comparePath()).toBe('/compare')
    expect(comparePath()).toBe(COMPARE_PATH)
  })

  it('is left out of the sitemap, even with indexing on', async () => {
    const entries = buildSitemap(await getSitemapEntries(), { base: 'https://example.test', indexing: true })
    expect(entries.length).toBeGreaterThan(0)
    expect(entries.filter((entry) => entry.url.includes(comparePath()))).toEqual([])
  })
})
