// @vitest-environment jsdom
// A-2.4 (PRD PUB-2, PUB-3, PUB-9): the brand page. The route runs on a made-up brand with 60 references (more than two
// pages of 24), served by a stand-in that searches and pages the way the real query does.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'

const events = vi.hoisted(() => ({ track: vi.fn() }))
vi.mock('@/lib/analytics', async (original) => ({ ...(await original<object>()), track: events.track }))

const asked = vi.hoisted(() => ({ queries: [] as unknown[] }))
vi.mock('@/server/queries', async (original) => {
  const real = await original<typeof import('@/server/queries')>()
  return {
    ...real,
    getBrandPage: async (handle: string, query: import('@/server/queries').BrandPageQuery = {}) => {
      asked.queries.push(query)
      if (handle !== 'sample-atelier') return real.getBrandPage(handle, query)
      const page = (await real.getBrandPage(handle))!
      const all = Array.from({ length: 60 }, (_, i) => {
        const reference = `SA-${String(i + 1).padStart(3, '0')}`
        return { ...page.items[0], handle: reference.toLowerCase(), title: `Piece ${i + 1}`, reference }
      })
      const found = all.filter((w) => !query.search || w.reference.toLowerCase().includes(query.search.toLowerCase()))
      const number = query.page ?? 1
      return { ...page, items: found.slice((number - 1) * 24, number * 24), total: found.length, page: number }
    },
  }
})

import BrandRoute from '@/app/(frontend)/brands/[brand]/page'
import SheetRoute from '@/app/(frontend)/brands/[brand]/@sheet/(.)[watch]/page'
import { BrandGallery, BrandViewTracker, photoSources, readBrandQuery, underRetailLine } from '@/features/brand-gallery'
import { WatchSheet } from '@/features/watch-detail'
import type { BrandPage, WatchCard } from '@/server/queries'

const card = (n: number, over: Partial<WatchCard> = {}): WatchCard => ({
  handle: `w-${n}`,
  brandHandle: 'sample-atelier',
  brandName: 'Sample Atelier',
  title: `Piece ${n}`,
  subtitle: null,
  reference: `R-${n}`,
  collectionHandle: null,
  editionType: 'regular',
  productionStatus: 'in_production',
  audience: 'unspecified',
  photo: {
    url: `https://cdn.shopify.com/s/files/1/w-${n}.jpg?v=1`,
    alt: `Sample piece ${n}`,
    credit: 'Sample Atelier',
    sourceUrl: `https://example.com/p/${n}`,
    position: 0,
    fillFrame: false,
  },
  ...over,
})
const brandPage = (over: Partial<BrandPage> = {}, brand: Partial<BrandPage['brand']> = {}): BrandPage => ({
  brand: {
    handle: 'sample-atelier',
    name: 'Sample Atelier',
    country: 'Switzerland',
    tier: 'Independent',
    story: 'A made-up brand.',
    website: null,
    instagramHandle: null,
    seoTitle: null,
    seoDescription: null,
    referenceCount: 6,
    ...brand,
  },
  collections: [
    { handle: 'heritage', name: 'Heritage' },
    { handle: 'sport', name: 'Sport' },
  ],
  items: [1, 2, 3, 4, 5, 6].map((n) => card(n)),
  total: 6,
  page: 1,
  pageSize: 24,
  ...over,
})

const draw = (element: React.ReactElement) => {
  const page = document.createElement('div')
  page.innerHTML = renderToStaticMarkup(element)
  return page
}
const gallery = (page = brandPage(), query = {}) => draw(<BrandGallery page={page} query={query} />)
const cards = (page: HTMLElement) => [...page.querySelectorAll('[data-watch-card]')]
const link = (page: HTMLElement, text: string) => [...page.querySelectorAll('a')].find((a) => a.textContent === text)
const open = async (params: Record<string, string>, brand = 'sample-atelier') =>
  draw(await BrandRoute({ params: Promise.resolve({ brand }), searchParams: Promise.resolve(params) }))

describe('the brand page', () => {
  it('has the parts of the page in order: header, pills, filters, cards, sell, Instagram, legal note', () => {
    const page = gallery()
    expect(page.querySelector('h1')?.textContent).toBe('Sample Atelier')
    expect(page.textContent).toMatch(/6 references/)
    expect(page.textContent).toMatch(/2 collections/)
    expect(page.textContent).toMatch(/US dollars/) // the currency selector's line while no rate is stored
    for (const name of ['All', 'Heritage', 'Sport', 'Ladies', 'Men', 'In production', 'Discontinued']) {
      expect(link(page, name), name).toBeTruthy()
    }
    const order = [
      cards(page).at(-1)!,
      link(page, 'Sell or trade your timepiece')!,
      page.querySelector('section[aria-label="Instagram"]')!,
      page.querySelector('[data-legal-note]')!,
    ]
    order.slice(1).forEach((next, i) => {
      expect(order[i].compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    })
  })

  it('shows each card with its watch page, reference, photo, credit and removal link', () => {
    const first = cards(gallery())[0]
    expect(first.querySelector('h2 a')?.getAttribute('href')).toBe('/brands/sample-atelier/w-1')
    expect(first.textContent).toContain('R-1')
    expect(first.textContent).toContain('Photo: Sample Atelier')
    expect(link(first as HTMLElement, 'Ask us to remove it')).toBeTruthy()
  })

  it('loads the photos in sizes, and lazily below the first row', () => {
    const images = [...gallery().querySelectorAll('img')]
    expect(images[0].getAttribute('srcset')).toContain('width=240 240w')
    expect(images[0].getAttribute('sizes')).toBeTruthy()
    expect(images[0].getAttribute('width')).toBeTruthy()
    expect(images[0].getAttribute('height')).toBeTruthy()
    expect(images[0].getAttribute('loading')).toBe('eager')
    expect(images[5].getAttribute('loading')).toBe('lazy')
  })

  it('builds sizes only for a Shopify address', () => {
    expect(photoSources('https://cdn.shopify.com/s/files/1/a.jpg?v=1').srcSet).toContain('v=1&width=480 480w')
    expect(photoSources('https://img.example.com/a.jpg')).toEqual({ src: 'https://img.example.com/a.jpg' })
  })

  it('keeps the other choices when a filter or a pill is chosen, and takes a filter off again', () => {
    const page = gallery(brandPage(), { search: 'blue', audience: 'men' })
    expect(link(page, 'Sport')?.getAttribute('href')).toBe('/brands/sample-atelier?q=blue&collection=sport&for=men')
    expect(link(page, 'Men')?.getAttribute('href')).toBe('/brands/sample-atelier?q=blue')
    expect(link(page, 'Men')?.getAttribute('aria-current')).toBe('true')
    expect(page.querySelector('input[name="q"]')?.getAttribute('value')).toBe('blue')
    expect(page.querySelector('input[type="hidden"][name="for"]')?.getAttribute('value')).toBe('men')
  })

  it('reads only known choices from the address', () => {
    expect(readBrandQuery({ q: 'SA-1', for: 'ladies', status: 'discontinued', page: '3', collection: 'sport' })).toEqual({
      search: 'SA-1',
      audience: 'ladies',
      production: 'discontinued',
      page: 3,
      collection: 'sport',
    })
    expect(readBrandQuery({ for: 'dogs', status: 'x', page: '-2' })).toEqual({})
  })

  it('says so when a brand has no watch yet, and when nothing matches', () => {
    const empty = brandPage({ items: [], total: 0, collections: [] }, { referenceCount: 0 })
    expect(gallery(empty).textContent).toMatch(/No watches are listed for this brand yet/)
    expect(gallery(brandPage({ items: [], total: 0 }), { search: 'zzz' }).textContent).toMatch(/No watch matches/)
  })
})

describe('more than one page of references', () => {
  it('finds by search a reference that is on the third page', async () => {
    asked.queries.length = 0
    const all = await open({})
    expect(cards(all)).toHaveLength(24)
    expect(all.textContent).not.toContain('SA-059')
    const found = await open({ q: 'SA-059' })
    expect(cards(found)).toHaveLength(1)
    expect(cards(found)[0].textContent).toContain('SA-059')
    expect(asked.queries.at(-1)).toEqual({ search: 'SA-059' })
  })
  it('pages through them', async () => {
    const page = await open({ page: '3' })
    expect(cards(page)).toHaveLength(12)
    expect(page.textContent).toContain('Page 3 of 3')
    expect(link(page, 'Previous')?.getAttribute('href')).toBe('/brands/sample-atelier?page=2')
    expect(link(page, 'Next')).toBeUndefined()
  })
})

describe('a page number past the end', () => {
  it('says so and leads back to the first page of the same choices', () => {
    const page = gallery(brandPage({ items: [], total: 15, page: 2 }), { production: 'discontinued', page: 2 })
    expect(page.textContent).toMatch(/There is no page 2/)
    expect(link(page, 'Go to the first page')?.getAttribute('href')).toBe('/brands/sample-atelier?status=discontinued')
  })
})

describe('under retail (rule R4, decision D7)', () => {
  const on = { handle: 'sample-atelier', underRetail: true, underRetailVerified: true }
  const watch = (editionType: WatchCard['editionType'], productionStatus: WatchCard['productionStatus'] = 'in_production') => ({
    editionType,
    productionStatus,
  })

  it('shows for a regular or limited watch in production of a flagged, verified brand', () => {
    expect(underRetailLine(watch('regular'), on)).toBe('Under retail')
    expect(underRetailLine(watch('limited'), on)).toBe('Under retail')
  })
  it('never shows for a discontinued, unique or unknown edition, or a watch not in production', () => {
    for (const edition of ['discontinued', 'unique', 'unknown'] as const) {
      expect(underRetailLine(watch(edition), on), edition).toBeNull()
    }
    expect(underRetailLine(watch('regular', 'discontinued'), on)).toBeNull()
    expect(underRetailLine(watch('regular', 'not_confirmed'), on)).toBeNull()
  })
  it('is off unless the badge is on and the owner ticked its evidence', () => {
    expect(underRetailLine(watch('regular'), { handle: 'a', underRetail: true } as never)).toBeNull()
    expect(underRetailLine(watch('regular'), { handle: 'a', underRetailVerified: true } as never)).toBeNull()
    expect(underRetailLine(watch('regular'), { handle: 'a' })).toBeNull()
  })
  it('appears on the cards only then', () => {
    expect(gallery().textContent).not.toContain('Under retail')
    expect(gallery(brandPage({}, { underRetail: true, underRetailVerified: true })).textContent).toContain('Under retail')
  })
})

describe('the view event', () => {
  let root: ReturnType<typeof createRoot> | null = null
  afterEach(() => act(() => root?.unmount()))

  it('fires once for each brand page view', () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    events.track.mockClear()
    root = createRoot(document.createElement('div'))
    act(() => root!.render(<BrandViewTracker brand="sample-atelier" />))
    act(() => root!.render(<BrandViewTracker brand="sample-atelier" />))
    expect(events.track.mock.calls).toEqual([['zi_view_brand', { brand: 'sample-atelier' }]])
    act(() => root!.render(<BrandViewTracker brand="sample-maison" />))
    expect(events.track).toHaveBeenCalledTimes(2)
  })
})

describe('the detail sheet over the brand page', () => {
  it('shows the watch in a sheet laid over the page, and nothing for a watch that is not there', async () => {
    const overlay = (await SheetRoute({
      params: Promise.resolve({ brand: 'sample-atelier', watch: 'sample-atelier-001' }),
    })) as React.ReactElement<{ className: string; children: React.ReactElement<{ children: React.ReactElement }> }>
    // Person B's sheet has no styling of its own: the route lays it over the brand page.
    expect(overlay.props.className).toContain('zi:fixed')
    const sheet = overlay.props.children.props.children as React.ReactElement<{ href: string }>
    expect(sheet.type).toBe(WatchSheet)
    expect(sheet.props.href).toBe('/brands/sample-atelier/sample-atelier-001')
    expect(await SheetRoute({ params: Promise.resolve({ brand: 'sample-atelier', watch: 'no-such' }) })).toBeNull()
  })
})
