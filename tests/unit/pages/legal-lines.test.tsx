// @vitest-environment jsdom
// B-2.8 (PRD PUB-13), asked of Person A in issue 71: the site footer on every public page, the legal note beside the
// brand page's watches, and "(unverified)" after a brand story. The sentences are imported, never copied.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

// The real one reads exchange rates from the database before it draws its children.
vi.mock('@/features/currency-switcher', async (original) => ({
  ...(await original<object>()),
  CurrencyRates: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))

import RootLayout from '@/app/(frontend)/layout'
import { BrandGallery } from '@/features/brand-gallery'
import { DUTIES_NOTICE, ESTIMATE_DISCLAIMER, UNVERIFIED_MARKER, WRITTEN_QUOTE_LINE } from '@/features/legal'
import type { BrandPage } from '@/server/queries'

const LINES = [ESTIMATE_DISCLAIMER, WRITTEN_QUOTE_LINE, DUTIES_NOTICE]

const brandPage = (brand: Partial<BrandPage['brand']> = {}): BrandPage => ({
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
    referenceCount: 1,
    ...brand,
  },
  collections: [],
  items: [
    {
      handle: 'w-1',
      brandHandle: 'sample-atelier',
      brandName: 'Sample Atelier',
      title: 'Piece 1',
      subtitle: null,
      reference: 'R-1',
      collectionHandle: null,
      editionType: 'regular',
      productionStatus: 'in_production',
      audience: 'unspecified',
      photo: null,
    },
  ],
  total: 1,
  page: 1,
  pageSize: 24,
})

const gallery = (page: BrandPage = brandPage()) => {
  const root = document.createElement('div')
  root.innerHTML = renderToStaticMarkup(<BrandGallery page={page} />)
  return root
}
const follows = (first: Element, next: Element) =>
  Boolean(first.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING)

describe('the site footer', () => {
  it('shows the three lines once on every page, after the page itself and as the footer of the whole site', async () => {
    const markup = renderToStaticMarkup(await RootLayout({ children: <p>the page</p> }))
    const doc = new DOMParser().parseFromString(markup, 'text/html')
    const footers = doc.body.querySelectorAll('footer')
    expect(footers).toHaveLength(1)
    const footer = footers[0]
    expect(follows(doc.querySelector('main')!, footer)).toBe(true)
    // inside main, article, aside, nav or section it would no longer be the site's footer to a screen reader
    expect(footer.closest('main, article, aside, nav, section')).toBeNull()
    for (const line of LINES) expect(footer.textContent).toContain(line)
  })
})

describe('the brand page legal lines', () => {
  it('shows the legal note after the watches and before the sell block', () => {
    const page = gallery()
    const note = page.querySelector('section[aria-label="About prices"]')
    expect(note).not.toBeNull()
    for (const line of LINES) expect(note!.textContent).toContain(line)
    expect(follows(page.querySelector('[data-watch-card]')!, note!)).toBe(true)
    expect(follows(note!, page.querySelector('section[aria-label="Sell or trade"]')!)).toBe(true)
  })

  it('shows the legal note for a brand with no watch too', () => {
    const empty = { ...brandPage({ referenceCount: 0 }), items: [], total: 0 }
    expect(gallery(empty).querySelector('section[aria-label="About prices"]')).not.toBeNull()
  })

  it('marks a brand story as unverified, right after the story', () => {
    const story = [...gallery().querySelectorAll('p')].find((p) => p.textContent?.startsWith('A made-up brand.'))
    expect(story?.textContent).toBe(`A made-up brand. (${UNVERIFIED_MARKER})`)
  })

  it('shows no marker when the brand has no story', () => {
    expect(gallery(brandPage({ story: null })).textContent).not.toContain(`(${UNVERIFIED_MARKER})`)
  })
})
