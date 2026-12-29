// @vitest-environment jsdom
// B-2.6 follow-up (issue #130): the watch page, its pop-up and the enquiry and legal blocks wear the design system's
// own classes (no stylesheet of their own), and the market chip and estimate line follow the brand card's rule: a
// market estimate is shown only with a date and a web source (guide 8.2), so without both neither line shows.
// Made-up sample data only.
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { WatchPage } from '@/server/queries'

const analytics = vi.hoisted(() => ({ track: vi.fn() }))
vi.mock('@/lib/analytics', () => analytics)
const gallery = vi.hoisted(() => ({ underRetailLine: vi.fn((): string | null => null) }))
vi.mock('@/features/brand-gallery', () => gallery)

const { WatchDetail, WatchSheet } = await import('@/features/watch-detail')
const { EnquiryButtons, SellButton } = await import('@/features/enquiry')
const { PhotoCredit } = await import('@/features/legal')

const photo = {
  url: 'https://cdn.shopify.com/s/files/sample/one.jpg',
  alt: 'Sample Atelier Heritage, dial side',
  credit: 'Sample Atelier archive',
  sourceUrl: 'https://example.com/photos/one',
  position: 1,
  fillFrame: false,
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
const watch = {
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
}
const note = {
  lowUsd: 31600,
  highUsd: 44000,
  date: '2026-12-02',
  basis: 'dealer_listings' as const,
  sources: ['https://example.com/a'],
  position: 'above' as const,
  scope: 'reference' as const,
}

function page(over: Partial<WatchPage> = {}): WatchPage {
  return {
    brand: {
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
      stockUrl: 'https://zeuskicks.com/collections/sample-atelier',
    },
    watch,
    photos: [photo],
    otherVersions: [card('sample-atelier-002', 'Heritage No. 2')],
    marketNote: note,
    valueHistory: [],
    ...over,
  }
}

const classesOf = (el: Element | null) => [...(el?.classList ?? [])]

beforeEach(() => {
  analytics.track.mockClear()
  window.history.replaceState(null, '', '/brands/sample-atelier')
})
afterEach(() => cleanup())

describe('the watch page wears the design system classes (issue #130)', () => {
  it('the article is a padded container and a stack; the title uses the heading style; a photo has no default margin', () => {
    const { container } = render(<WatchDetail page={page()} />)
    const article = container.querySelector('article')
    expect(classesOf(article)).toEqual(expect.arrayContaining(['zi-container', 'zi-stack']))
    expect(classesOf(screen.getByRole('heading', { level: 1 }))).toContain('zi-heading')
    expect(classesOf(container.querySelector('figure'))).toContain('zi:m-0')
  })

  it('the details are a grid of label and value: each label muted, each value without the default indent', () => {
    const { container } = render(<WatchDetail page={page()} />)
    const dl = container.querySelector('dl')
    expect(classesOf(dl)).toEqual(expect.arrayContaining(['zi:grid', 'zi:gap-4', 'zi:sm:grid-cols-2']))
    const labels = [...dl!.querySelectorAll('dt')]
    const values = [...dl!.querySelectorAll('dd')]
    expect(labels.length).toBeGreaterThan(0)
    expect(values.length).toBe(labels.length)
    for (const dt of labels) expect(classesOf(dt)).toContain('zi-text-muted')
    for (const dd of values) expect(classesOf(dd)).toContain('zi:m-0')
  })

  it('every other link on the page is a design-system link', () => {
    render(<WatchDetail page={page()} />)
    const named = (name: RegExp) => screen.getAllByRole('link', { name })
    for (const link of [
      ...named(/^source/),
      ...named(/Ask us to remove it/),
      ...named(/in store/i),
      ...named(/Heritage No\. 2/),
    ])
      expect(classesOf(link), link.textContent ?? '').toContain('zi-link')
  })
})

describe('the enquiry actions are two separate buttons (issue #130)', () => {
  it('the wrapper lays them out in a row with space between, wrapping on a phone', () => {
    const { container } = render(<EnquiryButtons watch={watch} />)
    expect(classesOf(container.firstElementChild)).toEqual(expect.arrayContaining(['zi:flex', 'zi:flex-wrap', 'zi:gap-3']))
  })

  it('"Enquire on WhatsApp" is the main button, "Get a quote" an outline button, each its own link', () => {
    render(<EnquiryButtons watch={watch} />)
    const enquire = screen.getByRole('link', { name: 'Enquire on WhatsApp' })
    const quote = screen.getByRole('link', { name: 'Get a quote' })
    expect(enquire).not.toBe(quote)
    expect(classesOf(enquire)).toEqual(expect.arrayContaining(['zi-button', 'zi-button-primary']))
    expect(classesOf(quote)).toContain('zi-button')
    expect(classesOf(quote)).not.toContain('zi-button-primary')
  })

  it('"Sell or trade your timepiece" is an outline button', () => {
    render(<SellButton watch={watch} />)
    const sell = screen.getByRole('link', { name: 'Sell or trade your timepiece' })
    expect(classesOf(sell)).toContain('zi-button')
    expect(classesOf(sell)).not.toContain('zi-button-primary')
  })

  it('the photo credit links are design-system links', () => {
    render(<PhotoCredit credit="Sample archive" sourceUrl="https://example.com/p" watchHandle="sample-atelier-001" />)
    for (const link of screen.getAllByRole('link')) expect(classesOf(link)).toContain('zi-link')
  })
})

describe('the pop-up Close is an outline button that still takes the focus (issue #130)', () => {
  it('Close wears the button classes and has the focus when the pop-up opens', () => {
    render(
      <WatchSheet href="/brands/sample-atelier/sample-atelier-001" title="Heritage No. 1" onClose={() => {}}>
        <p>content</p>
      </WatchSheet>,
    )
    const close = within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' })
    expect(classesOf(close)).toContain('zi-button')
    expect(classesOf(close)).not.toContain('zi-button-primary')
    expect(document.activeElement).toBe(close)
  })
})

describe('the market chip and estimate line need a date and a web source, as on the brand card (guide 8.2)', () => {
  const shown = () => [screen.queryByTestId('market-chip'), screen.queryByTestId('estimate-line')]

  it('with a date and a web source both show', () => {
    render(<WatchDetail page={page()} />)
    expect(shown().every(Boolean)).toBe(true)
  })

  it('without a date neither shows', () => {
    render(<WatchDetail page={page({ marketNote: { ...note, date: '' } })} />)
    expect(shown()).toEqual([null, null])
  })

  it('with a date that is not a day neither shows', () => {
    render(<WatchDetail page={page({ marketNote: { ...note, date: 'soon' } })} />)
    expect(shown()).toEqual([null, null])
  })

  it('without any source neither shows', () => {
    render(<WatchDetail page={page({ marketNote: { ...note, sources: [] } })} />)
    expect(shown()).toEqual([null, null])
  })

  it('with only a source that is not a web link neither shows', () => {
    render(<WatchDetail page={page({ marketNote: { ...note, sources: ['javascript:alert(1)'] } })} />)
    expect(shown()).toEqual([null, null])
  })
})
