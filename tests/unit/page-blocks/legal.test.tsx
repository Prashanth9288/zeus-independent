// @vitest-environment jsdom
// B-2.8 (PRD PUB-13, PUB-10): every approved sentence lives in ONE file (src/features/legal/wording.ts); the watch page
// and the footer show the estimate disclaimer, the written-quote line and the duties notice; every brand and watch page
// says that we are not the brand's authorised dealer unless we say so; each retail price carries its label and date; every photo has its credit, its source link and the removal link; a taken-down photo never
// renders. Made-up sample data only.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { cleanup, render, screen, within } from '@testing-library/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { MODEL_SCOPE_LABEL as DOMAIN_MODEL_SCOPE_LABEL } from '@/domain/market-note/rules'
import { takedownUrl } from '@/domain/whatsapp/links'
import type { BrandPage, WatchPage } from '@/server/queries'
import { visiblePhotos } from '@/server/queries/shape'

vi.mock('@/lib/analytics', () => ({ track: vi.fn() }))
vi.mock('@/features/brand-gallery', () => ({ underRetailLine: () => null }))

const legal = await import('@/features/legal')
const wording = await import('@/features/legal/wording')
const { WatchDetail, MODEL_SCOPE_LABEL: WATCH_MODEL_SCOPE_LABEL } = await import('@/features/watch-detail')

const text = (value: string | null | undefined) => (value ?? '').replace(/\s/g, ' ')

const brand = {
  handle: 'sample-atelier',
  name: 'Sample Atelier',
  country: 'Switzerland',
  tier: 'Independent',
  story: null,
  website: null,
  instagramHandle: null,
  seoTitle: null,
  seoDescription: null,
  referenceCount: 3,
}
const card = (handle: string, title: string) => ({
  handle,
  brandHandle: 'sample-atelier',
  brandName: 'Sample Atelier',
  title,
  subtitle: null,
  reference: null,
  collectionHandle: null,
  editionType: 'regular' as const,
  productionStatus: 'in_production' as const,
  audience: 'unspecified' as const,
  photo: null,
})
const photo = {
  url: 'https://cdn.shopify.com/s/files/sample/one.jpg',
  alt: 'Sample Atelier Heritage, dial side',
  credit: 'Sample Atelier archive',
  sourceUrl: 'https://example.com/photos/one',
  position: 1,
  fillFrame: false,
}

function page(over: Partial<WatchPage> = {}, brandOver: Record<string, unknown> = {}): WatchPage {
  return {
    brand: { ...brand, ...brandOver },
    watch: {
      ...card('sample-atelier-001', 'Heritage No. 1'),
      reference: 'SA-001',
      photo,
      modelKey: 'SA-HERITAGE',
      lastChecked: '2026-12-01',
      caseMaterial: 'Steel',
      caseDiameterMm: 39,
      caseDiameterText: null,
      caseText: null,
      thicknessMm: 10.5,
      dialColour: 'Blue',
      strap: 'Leather',
      movement: 'Manual winding',
      calibre: 'SA-1',
      powerReserveH: 72,
      waterResistanceM: 50,
      complications: 'Small seconds',
      limitedTo: null,
      yearIntroduced: 2019,
      yearDiscontinued: null,
      yearText: null,
      description: 'A made-up watch for the tests.',
      retailPriceUsd: 12500,
      retailPriceOriginal: null,
      retailCurrency: null,
      retailPriceAsOfText: 'March 2026',
      retailSourceUrl: 'https://example.com/retail',
    },
    photos: [photo],
    otherVersions: [card('sample-atelier-002', 'Heritage No. 2')],
    marketNote: {
      lowUsd: 31600,
      highUsd: 44000,
      date: '2026-12-02',
      basis: 'dealer_listings',
      sources: ['https://example.com/a'],
      position: 'above',
      scope: 'reference',
    },
    valueHistory: [
      { year: 2021, usd: 9000 },
      { year: 2023, usd: 11000 },
      { year: 2025, usd: 14000 },
    ],
    ...over,
  }
}

afterEach(() => {
  cleanup()
  document.body.innerHTML = ''
})

describe('wording.ts holds every approved sentence', () => {
  it('has the sentences the guide names, word for word', () => {
    expect(wording.WRITTEN_QUOTE_LINE).toBe('The final price is given in a written quote on WhatsApp.')
    expect(wording.RETAIL_PRICE_LABEL).toBe('Official brand list price for a new piece')
    expect(wording.UNVERIFIED_MARKER).toBe('unverified')
    expect(wording.MODEL_SCOPE_LABEL).toBe('for this model in all versions')
    expect(wording.DEALER_NOTICE).toBe('We are not an authorised dealer of this brand unless we say so.')
    expect(wording.DUTIES_NOTICE).toMatch(/import duties and taxes/)
    expect(wording.ESTIMATE_DISCLAIMER).toMatch(/not an offer/)
  })

  // Was: no trust promise until the owner confirms (AP-17). The owner approved two word for word on 26 Dec 2026;
  // promises-and-currency.test.tsx checks the exact sentences.
  it('lists exactly the two trust promises the owner approved (AP-17, 26 Dec 2026)', () => {
    expect(wording.TRUST_PROMISES).toHaveLength(2)
    expect(wording.TRUST_PROMISES[0]).toMatch(/^We check every watch for authenticity/)
    expect(wording.TRUST_PROMISES[1]).toMatch(/^If your watch arrives damaged/)
  })

  it('the model label is the same everywhere: the domain rule and the watch page use the wording.ts sentence', () => {
    expect(DOMAIN_MODEL_SCOPE_LABEL).toBe(wording.MODEL_SCOPE_LABEL)
    expect(WATCH_MODEL_SCOPE_LABEL).toBe(wording.MODEL_SCOPE_LABEL)
  })

  it('no other file under src/ writes these sentences itself', () => {
    const files = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => {
        const path = join(dir, name)
        if (statSync(path).isDirectory()) return name === 'migrations' ? [] : files(path)
        return /\.(tsx?|jsx?|mjs)$/.test(name) && name !== 'payload-types.ts' ? [path] : []
      })
    const src = join(process.cwd(), 'src')
    const own = join(src, 'features', 'legal', 'wording.ts')
    // The one allowed copy: domain code may not import a feature, so the market-note rule keeps its own label, and
    // the test above pins it equal to wording.ts.
    const domainLabel = join(src, 'domain', 'market-note', 'rules.ts')
    const sentences = [
      wording.WRITTEN_QUOTE_LINE,
      wording.RETAIL_PRICE_LABEL,
      wording.DEALER_NOTICE,
      wording.DUTIES_NOTICE,
      wording.ESTIMATE_DISCLAIMER,
      wording.MODEL_SCOPE_LABEL,
    ]
    const hits = files(src)
      .filter((path) => path !== own)
      .filter((path) => {
        const body = readFileSync(path, 'utf8')
        return sentences.some((s) => body.includes(s) && !(path === domainLabel && s === wording.MODEL_SCOPE_LABEL))
      })
    expect(hits).toEqual([])
  })
})

describe('LegalNotice and LegalFooter', () => {
  it('LegalNotice shows the disclaimer, the written-quote line and the duties notice as real text', () => {
    // Server markup, read back as text, so a quote mark or & in counsel's wording cannot fail the check.
    document.body.innerHTML = renderToStaticMarkup(<legal.LegalNotice />)
    for (const s of [wording.ESTIMATE_DISCLAIMER, wording.WRITTEN_QUOTE_LINE, wording.DUTIES_NOTICE])
      expect(screen.getByText(s)).toBeTruthy()
  })

  it('LegalNotice also says that we are not an authorised dealer of the brand unless we say so', () => {
    document.body.innerHTML = renderToStaticMarkup(<legal.LegalNotice />)
    expect(screen.getByText(wording.DEALER_NOTICE)).toBeTruthy()
  })

  // The footer is on the hub and the other pages that show many brands or none, where "this brand" names nothing.
  it('LegalFooter leaves the dealer line out', () => {
    render(<legal.LegalFooter />)
    expect(screen.getByRole('contentinfo').textContent).not.toMatch(/authorised dealer/)
  })

  it('LegalFooter is the page footer and carries the same three lines, then the approved trust promises as one list', () => {
    render(<legal.LegalFooter />)
    const footer = screen.getByRole('contentinfo')
    for (const s of [wording.ESTIMATE_DISCLAIMER, wording.WRITTEN_QUOTE_LINE, wording.DUTIES_NOTICE])
      expect(within(footer).getByText(s)).toBeTruthy()
    const items = within(within(footer).getByRole('list')).getAllByRole('listitem')
    expect(items.map((li) => li.textContent)).toEqual([...wording.TRUST_PROMISES])
  })

  it('UnverifiedMarker marks a brand story that is not checked', () => {
    render(<legal.UnverifiedMarker />)
    expect(screen.getByText(`(${wording.UNVERIFIED_MARKER})`)).toBeTruthy()
  })
})

describe('every brand and watch page says that we are not an authorised dealer unless we say so (PUB-13)', () => {
  it('the watch page, once, in the server markup', () => {
    document.body.innerHTML = renderToStaticMarkup(<WatchDetail page={page()} />)
    expect(screen.getAllByText(wording.DEALER_NOTICE)).toHaveLength(1)
  })

  it('the brand page, once, in the server markup, also for a brand with no watch', async () => {
    // The real brand page: this file replaces the module above, for the watch page only.
    const { BrandGallery } = await vi.importActual<typeof import('@/features/brand-gallery')>('@/features/brand-gallery')
    const withWatch: BrandPage = {
      brand,
      collections: [],
      items: [card('sample-atelier-001', 'Heritage No. 1')],
      total: 1,
      page: 1,
      pageSize: 24,
    }
    for (const data of [withWatch, { ...withWatch, items: [], total: 0 }]) {
      document.body.innerHTML = renderToStaticMarkup(<BrandGallery page={data} />)
      expect(screen.getAllByText(wording.DEALER_NOTICE), `${data.total} watches`).toHaveLength(1)
    }
  })
})

describe('the watch page', () => {
  it('shows the disclaimer, the written-quote line and the duties notice in the server markup', () => {
    document.body.innerHTML = renderToStaticMarkup(<WatchDetail page={page()} />)
    for (const s of [wording.ESTIMATE_DISCLAIMER, wording.WRITTEN_QUOTE_LINE, wording.DUTIES_NOTICE])
      expect(screen.getByText(s)).toBeTruthy()
  })

  it('labels the retail price and gives its date', () => {
    render(<WatchDetail page={page()} />)
    const line = text(screen.getByText(/Retail price/).closest('p')!.textContent)
    expect(line).toContain(wording.RETAIL_PRICE_LABEL)
    expect(line).toContain('as of March 2026')
  })

  it('says so when a retail price has no date, instead of showing it undated', () => {
    const p = page()
    render(<WatchDetail page={{ ...p, watch: { ...p.watch, retailPriceAsOfText: null } }} />)
    const line = text(screen.getByText(/Retail price/).closest('p')!.textContent)
    expect(line).toContain(wording.RETAIL_PRICE_LABEL)
    expect(line).toContain(wording.UNDATED_PRICE)
  })

  it('treats a date that is only spaces as no date', () => {
    const p = page()
    render(<WatchDetail page={{ ...p, watch: { ...p.watch, retailPriceAsOfText: '   ' } }} />)
    const line = text(screen.getByText(/Retail price/).closest('p')!.textContent)
    expect(line).toContain(wording.UNDATED_PRICE)
    expect(line).not.toContain('as of')
  })
})

describe('PhotoCredit', () => {
  it('gives the credit, a source link and the removal link built with takedownUrl()', () => {
    render(<legal.PhotoCredit credit="Sample Atelier archive" sourceUrl="https://example.com/photos/one" watchHandle="sample-atelier-001" />)
    expect(screen.getByText(/Photo: Sample Atelier archive/)).toBeTruthy()
    expect(screen.getByRole('link', { name: 'source' }).getAttribute('href')).toBe('https://example.com/photos/one')
    expect(screen.getByRole('link', { name: 'Ask us to remove it' }).getAttribute('href')).toBe(
      takedownUrl('sample-atelier-001', 'https://example.com/photos/one'),
    )
  })

  it('never links a source that is not a web link', () => {
    render(<legal.PhotoCredit credit="Archive" sourceUrl="javascript:alert(1)" watchHandle="w" />)
    expect(screen.queryByRole('link', { name: 'source' })).toBeNull()
    expect(screen.getByRole('link', { name: 'Ask us to remove it' })).toBeTruthy()
  })

  it('every photo on the watch page has its credit and removal link', () => {
    const second = { ...photo, url: 'https://cdn.shopify.com/s/files/sample/two.jpg', alt: 'Back', credit: 'Second archive', position: 2 }
    render(<WatchDetail page={page({ photos: [photo, second] })} />)
    expect(screen.getAllByText(/^Photo: /)).toHaveLength(2)
    expect(screen.getAllByRole('link', { name: 'Ask us to remove it' })).toHaveLength(2)
    expect(screen.getByText(/Photo: Second archive/)).toBeTruthy()
  })
})

describe('a taken-down photo never renders', () => {
  it('the page data drops it, so the page never gets it', () => {
    const stored = (permission: string, url: string) => ({
      url,
      alt: 'x',
      credit: 'Archive',
      sourceUrl: 'https://example.com/p',
      position: 1,
      permission,
    })
    const shown = visiblePhotos([
      stored('public_credited', 'https://cdn.shopify.com/s/files/a.jpg'),
      stored('removed_on_request', 'https://cdn.shopify.com/s/files/gone.jpg'),
    ])
    expect(shown.map((p) => p.url)).toEqual(['https://cdn.shopify.com/s/files/a.jpg'])
    const html = renderToStaticMarkup(<WatchDetail page={page({ photos: shown })} />)
    expect(html).not.toContain('gone.jpg')
  })
})
