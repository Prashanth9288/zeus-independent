// @vitest-environment jsdom
// B-2.8 finish check (PRD PUB-10, rule R9): "removed photos never render", page type by page type, through the REAL
// page-data functions (src/server/queries/index.ts and read.ts, not the stand-ins). The database is a made-up stand-in
// that ignores every filter, so it hands back a taken-down and an uncleared photo as if the permission filter had
// missed them: the page data must still drop both, and no page may draw them. The retail price arrives the same way and
// is drawn with its label and date. The database itself is covered by tests/integration/queries.int.test.ts.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

const VISIBLE = 'https://cdn.shopify.com/s/files/1/0001/legal-visible.jpg'
const REMOVED = 'https://cdn.shopify.com/s/files/1/0001/legal-removed.jpg'
const NOT_CLEARED = 'https://cdn.shopify.com/s/files/1/0001/legal-not-cleared.jpg'

const rows = vi.hoisted(() => {
  const brand = { id: 1, handle: 'legal-atelier', name: 'Legal Atelier', status: 'active', story: null }
  const watch = {
    id: 10,
    handle: 'legal-one',
    brand: 1,
    title: 'One',
    reference: 'LA-1',
    status: 'active',
    editionType: 'regular',
    productionStatus: 'in_production',
    audience: 'men',
    modelKey: null,
    retailPriceUsd: 12500,
    retailPriceAsOfText: 'March 2026',
    retailSourceUrl: 'https://example.com/retail',
  }
  const image = (url: string, permission: string, position: number) => ({
    watch: 10,
    url,
    permission,
    position,
    credit: 'Legal Atelier archive',
    sourceUrl: 'https://example.com/photo',
    alt: 'A made-up photo',
    fillFrame: false,
  })
  const images = [
    image('https://cdn.shopify.com/s/files/1/0001/legal-removed.jpg', 'removed_on_request', 0),
    image('https://cdn.shopify.com/s/files/1/0001/legal-not-cleared.jpg', 'not_cleared', 0),
    image('https://cdn.shopify.com/s/files/1/0001/legal-visible.jpg', 'cleared', 1),
  ]
  const table: Record<string, unknown[]> = { brands: [brand], watches: [watch], images }
  // Every filter ignored on purpose: what the page data keeps is decided by the page data itself.
  const docs = (collection: string) => table[collection] ?? []
  return {
    payload: {
      find: async ({ collection }: { collection: string }) => {
        const found = docs(collection)
        return { docs: found, totalDocs: found.length, page: 1, totalPages: 1 }
      },
      count: async ({ collection }: { collection: string }) => ({ totalDocs: docs(collection).length }),
    },
  }
})

vi.mock('@payload-config', () => ({ default: {} }))
vi.mock('payload', () => ({ getPayload: async () => rows.payload }))
vi.mock('next/cache', () => ({
  unstable_cache:
    (fn: (...args: unknown[]) => unknown) =>
    (...args: unknown[]) =>
      fn(...args),
  revalidateTag: () => {},
}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }) }))
vi.mock('@/lib/analytics', () => ({ track: vi.fn() }))

// The real page-data functions: the unit project swaps only the exact import '@/server/queries' for the stand-ins.
const queries = await import('@/server/queries/index')
const { BrandGallery } = await import('@/features/brand-gallery')
const { WatchDetail } = await import('@/features/watch-detail')
const { Compare } = await import('@/features/compare')
const { RETAIL_PRICE_LABEL } = await import('@/features/legal')

const html = (element: React.ReactElement) => {
  const root = document.createElement('div')
  root.innerHTML = renderToStaticMarkup(element)
  return root
}
const removalLinks = (root: ParentNode) =>
  [...root.querySelectorAll('a')].filter((a) => a.textContent?.trim() === 'Ask us to remove it')

const drawn = {
  'brand page': async () => html(<BrandGallery page={(await queries.getBrandPage('legal-atelier'))!} />),
  'watch page (and its sheet, which draws the same WatchDetail)': async () =>
    html(<WatchDetail page={(await queries.getWatchPage('legal-atelier', 'legal-one'))!} />),
  'compare page': async () =>
    html(<Compare watches={await queries.getCompareWatches([{ brandHandle: 'legal-atelier', handle: 'legal-one' }])} />),
}

describe('a taken-down photo never renders (B-2.8, rule R9)', () => {
  it('the page data drops it even when the database hands it back', async () => {
    const watch = await queries.getWatchPage('legal-atelier', 'legal-one')
    expect(watch?.photos.map((p) => p.url)).toEqual([VISIBLE])
    expect(watch?.watch.photo?.url).toBe(VISIBLE)
    const brand = await queries.getBrandPage('legal-atelier')
    expect(brand?.items.map((w) => w.photo?.url)).toEqual([VISIBLE])
    const compare = await queries.getCompareWatches([{ brandHandle: 'legal-atelier', handle: 'legal-one' }])
    expect(compare.flatMap((p) => p.photos.map((photo) => photo.url))).toEqual([VISIBLE])
    const hub = JSON.stringify(await queries.getHub())
    for (const url of [VISIBLE, REMOVED, NOT_CLEARED]) expect(hub).not.toContain(url) // the hub shows no photos at all
  })

  it.each(Object.entries(drawn))('%s: draws the cleared photo with its credit and removal link, never the other two', async (_name, draw) => {
    const page = await draw()
    const markup = page.innerHTML
    expect(markup).not.toContain('legal-removed.jpg')
    expect(markup).not.toContain('legal-not-cleared.jpg')
    const images = [...page.querySelectorAll('img')]
    // The brand cards ask the Shopify CDN for a resized copy (?width=...), so the address is compared without its query.
    expect(images.map((img) => img.getAttribute('src')!.split('?')[0])).toEqual([VISIBLE])
    const box = images[0]!.closest('li, figure')!
    expect(box.textContent).toContain('Photo: Legal Atelier archive')
    expect(removalLinks(box)).toHaveLength(1)
  })
})

describe('the retail price from the page data carries its label and date (B-2.8)', () => {
  it('the watch page says what the price is and when it was true', async () => {
    const page = await drawn['watch page (and its sheet, which draws the same WatchDetail)']()
    const line = [...page.querySelectorAll('p')].find((p) => p.textContent?.startsWith('Retail price'))
    expect(line?.textContent?.replace(/\s/g, ' ')).toContain(`${RETAIL_PRICE_LABEL}, as of March 2026`)
  })

  it('the brand page and the compare page show no retail price at all', async () => {
    for (const draw of [drawn['brand page'], drawn['compare page']]) {
      const text = (await draw()).textContent ?? ''
      expect(text).not.toMatch(/12,500|12500|Retail price/)
    }
  })
})
