// @vitest-environment jsdom
// B-2.6 (PRD PUB-4, PUB-6): the watch page and its detail sheet. Real HTML text, specs, photos with credit, the market
// chip, the estimate line, the retail price with its date, the value chart from real yearly points only, no stock
// link for Patek Philippe and Audemars Piguet, other versions by modelKey, the "Under retail" line from Person A's
// underRetailLine (C15), and zi_open_watch once per opening. Made-up sample data only.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { WatchPage } from '@/server/queries'

const analytics = vi.hoisted(() => ({ track: vi.fn() }))
vi.mock('@/lib/analytics', () => analytics)
const gallery = vi.hoisted(() => ({ underRetailLine: vi.fn((): string | null => null) }))
vi.mock('@/features/brand-gallery', () => gallery)

// Prices are written with a non-breaking space (USD\u00a012,500); compare with plain spaces.
const text = (value: string | null | undefined) => (value ?? '').replace(/\s/g, ' ')

const { MODEL_SCOPE_LABEL, ValueChart, WatchDetail, WatchSheet, valueChartPoints } = await import('@/features/watch-detail')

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

beforeEach(() => {
  analytics.track.mockClear()
  gallery.underRetailLine.mockClear()
  gallery.underRetailLine.mockReturnValue(null)
  window.history.replaceState(null, '', '/brands/sample-atelier')
})
afterEach(() => cleanup())

describe('the watch page', () => {
  it('is real HTML text on the server: the name, reference, specs and description are in the markup', () => {
    const html = renderToStaticMarkup(<WatchDetail page={page()} />)
    for (const text of ['Sample Atelier Heritage No. 1', 'SA-001', 'Steel', '39 mm', '72 hours', '50 m', 'A made-up watch for the tests.'])
      expect(html).toContain(text)
  })

  it('shows each photo with its credit line', () => {
    render(<WatchDetail page={page()} />)
    expect(screen.getByRole('img', { name: photo.alt })).toHaveProperty('src', photo.url)
    expect(screen.getByText(/Photo: Sample Atelier archive/)).toBeTruthy()
  })

  it('shows the retail price with its date and source', () => {
    render(<WatchDetail page={page()} />)
    const line = screen.getByText(/Retail price/).closest('p')!
    expect(text(line.textContent)).toContain('USD 12,500')
    expect(line.textContent).toContain('March 2026')
    expect(line.querySelector('a')?.getAttribute('href')).toBe('https://example.com/retail')
  })

  it('has the Enquire and Sell buttons', () => {
    render(<WatchDetail page={page()} />)
    expect(screen.getByRole('link', { name: /Enquire on WhatsApp/ })).toBeTruthy()
    expect(screen.getByRole('link', { name: /Sell or trade/i })).toBeTruthy()
  })
})

describe('the estimate line and the market chip', () => {
  it('shows the range, the basis in words and the date', () => {
    render(<WatchDetail page={page()} />)
    const line = text(screen.getByTestId('estimate-line').textContent)
    expect(line).toContain('USD 31,600')
    expect(line).toContain('USD 44,000')
    expect(line).toContain('dealer listings')
    expect(line).toContain('2 December 2026')
    expect(line).not.toContain(MODEL_SCOPE_LABEL)
  })

  it('adds "for this model in all versions" when the note covers the whole model', () => {
    expect(MODEL_SCOPE_LABEL).toBe('for this model in all versions')
    const note = { ...page().marketNote!, scope: 'model' as const }
    render(<WatchDetail page={page({ marketNote: note })} />)
    expect(screen.getByTestId('estimate-line').textContent).toContain(MODEL_SCOPE_LABEL)
  })

  it.each([
    ['brand_list_price', 'brand list price'],
    ['auction_results', 'auction results'],
    ['mixed', 'mixed'],
  ] as const)('reads the basis %s as "%s"', (basis, words) => {
    render(<WatchDetail page={page({ marketNote: { ...page().marketNote!, basis } })} />)
    expect(screen.getByTestId('estimate-line').textContent).toContain(words)
  })

  it('one end of the range is enough', () => {
    render(<WatchDetail page={page({ marketNote: { ...page().marketNote!, lowUsd: null } })} />)
    expect(text(screen.getByTestId('estimate-line').textContent)).toMatch(/up to USD 44,000/)
  })

  it('shows the market chip from the note, and no chip or line without a note', () => {
    render(<WatchDetail page={page()} />)
    expect(screen.getByTestId('market-chip').textContent).toMatch(/above/i)
    cleanup()
    render(<WatchDetail page={page({ marketNote: null })} />)
    expect(screen.queryByTestId('market-chip')).toBeNull()
    expect(screen.queryByTestId('estimate-line')).toBeNull()
  })
})

describe('the value chart', () => {
  const points = [
    { year: 2025, usd: 14000 },
    { year: 2021, usd: 9000 },
    { year: 2023, usd: 11000 },
  ]

  it('places exactly one mark per stored yearly point, in year order, inside the chart', () => {
    const marks = valueChartPoints(points, { width: 300, height: 120, padding: 20 })
    expect(marks.map((m) => [m.year, m.usd])).toEqual([
      [2021, 9000],
      [2023, 11000],
      [2025, 14000],
    ])
    for (const m of marks) {
      expect(m.x).toBeGreaterThanOrEqual(20)
      expect(m.x).toBeLessThanOrEqual(280)
      expect(m.y).toBeGreaterThanOrEqual(20)
      expect(m.y).toBeLessThanOrEqual(100)
    }
    expect(marks[0].x).toBeLessThan(marks[1].x)
    expect(marks[2].y).toBeLessThan(marks[0].y) // a higher price sits higher
  })

  it('draws exactly the stored points and nothing between or beyond them (no line, no area)', () => {
    const { container } = render(<ValueChart points={points} />)
    expect(container.querySelectorAll('circle')).toHaveLength(3)
    expect(container.querySelectorAll('polyline, path, line, polygon, rect')).toHaveLength(0)
    for (const year of ['2021', '2023', '2025']) expect(container.textContent).toContain(year)
  })

  it('draws nothing for a watch with no yearly points', () => {
    expect(valueChartPoints([], { width: 300, height: 120, padding: 20 })).toEqual([])
    const { container } = render(<ValueChart points={[]} />)
    expect(container.innerHTML).toBe('')
  })

  it('a single point is drawn alone, in the middle', () => {
    const [mark] = valueChartPoints([{ year: 2024, usd: 5000 }], { width: 300, height: 120, padding: 20 })
    expect(mark.x).toBe(150)
  })
})

describe('stock link, other versions and the Under retail line', () => {
  const stockUrl = 'https://zeuskicks.com/collections/sample-atelier'

  it('shows the stock link for a brand that may have one', () => {
    render(<WatchDetail page={page({}, { stockUrl })} />)
    expect(screen.getByRole('link', { name: /in store/i }).getAttribute('href')).toBe(stockUrl)
  })

  it.each(['patek-philippe', 'audemars-piguet'])('never shows a stock link for %s, even when the data carries one', (handle) => {
    render(<WatchDetail page={page({}, { handle, stockUrl })} />)
    expect(screen.queryByRole('link', { name: /in store/i })).toBeNull()
  })

  it.each(['javascript:alert(1)', 'http://zeuskicks.com/collections/x', 'https://zeuskicks.com.evil.test/x', 'https://example.com/x', 'https://user:pw@zeuskicks.com/x'])(
    'never links a stock address that is not a page of our own store over https (%s)',
    (stockUrl) => {
      render(<WatchDetail page={page({}, { stockUrl })} />)
      expect(screen.queryByRole('link', { name: /in store/i })).toBeNull()
    },
  )

  it('lists the other versions of the model, each linking to its own page', () => {
    render(<WatchDetail page={page()} />)
    expect(screen.getByRole('link', { name: /Heritage No. 2/ }).getAttribute('href')).toBe('/brands/sample-atelier/sample-atelier-002')
    cleanup()
    render(<WatchDetail page={page({ otherVersions: [] })} />)
    expect(screen.queryByText(/Other versions of this model/)).toBeNull()
  })

  it('shows exactly what underRetailLine returns, asked with this watch and brand', () => {
    render(<WatchDetail page={page()} />)
    expect(gallery.underRetailLine).toHaveBeenCalledWith(
      expect.objectContaining({ editionType: 'regular', productionStatus: 'in_production' }),
      expect.objectContaining({ handle: 'sample-atelier' }),
    )
    expect(screen.queryByTestId('under-retail')).toBeNull()
    cleanup()
    gallery.underRetailLine.mockReturnValue('Under retail')
    render(<WatchDetail page={page()} />)
    expect(screen.getByTestId('under-retail').textContent).toBe('Under retail')
  })
})

describe('zi_open_watch', () => {
  it('fires once when the watch page opens, with brand and watch, and not again on a re-render', () => {
    const { rerender } = render(<WatchDetail page={page()} />)
    rerender(<WatchDetail page={page()} />)
    expect(analytics.track).toHaveBeenCalledTimes(1)
    expect(analytics.track).toHaveBeenCalledWith('zi_open_watch', { brand: 'sample-atelier', watch: 'sample-atelier-001' })
  })

  it('fires again for each new opening', () => {
    render(<WatchDetail page={page()} />)
    cleanup()
    render(<WatchDetail page={page()} />)
    expect(analytics.track).toHaveBeenCalledTimes(2)
  })
})

describe('the detail sheet over the brand page', () => {
  it('opens as a dialog, puts the watch address in the address bar and fires zi_open_watch once', () => {
    render(
      <WatchSheet href="/brands/sample-atelier/sample-atelier-001" title="Heritage No. 1" onClose={() => {}}>
        <WatchDetail page={page()} />
      </WatchSheet>,
    )
    expect(screen.getByRole('dialog', { name: /Heritage No. 1/ })).toBeTruthy()
    expect(window.location.pathname).toBe('/brands/sample-atelier/sample-atelier-001')
    expect(analytics.track).toHaveBeenCalledTimes(1)
  })

  it('closing it (button or Escape) puts the brand address back and tells the page', async () => {
    for (const close of [() => fireEvent.click(screen.getByRole('button', { name: /close/i })), () => fireEvent.keyDown(document, { key: 'Escape' })]) {
      const onClose = vi.fn()
      render(
        <WatchSheet href="/brands/sample-atelier/sample-atelier-001" title="Heritage No. 1" onClose={onClose}>
          <p>content</p>
        </WatchSheet>,
      )
      await act(async () => {
        close()
        await new Promise((r) => setTimeout(r, 50))
      })
      expect(onClose).toHaveBeenCalledTimes(1)
      expect(window.location.pathname).toBe('/brands/sample-atelier')
      cleanup()
    }
  })

  it('the browser Back button closes it too', async () => {
    const onClose = vi.fn()
    render(
      <WatchSheet href="/brands/sample-atelier/sample-atelier-001" title="Heritage No. 1" onClose={onClose}>
        <p>content</p>
      </WatchSheet>,
    )
    await act(async () => {
      window.history.back()
      await new Promise((r) => setTimeout(r, 50))
    })
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})

describe('a watch page on the sample data (the stand-in getWatchPage)', () => {
  it('renders real HTML with the estimate line and the value chart', async () => {
    const { getWatchPage } = await import('@/server/queries')
    const sample = await getWatchPage('sample-atelier', 'sample-atelier-001')
    expect(sample?.marketNote).toBeTruthy()
    expect(sample?.valueHistory?.length).toBeGreaterThan(1)
    const html = renderToStaticMarkup(<WatchDetail page={sample!} />)
    expect(html).toContain('Sample Atelier Heritage No. 1')
    expect(html).toContain('data-testid="estimate-line"')
    expect((html.match(/<circle/g) ?? []).length).toBe(sample!.valueHistory!.length)
  })
})

describe('review findings (17 Dec 2026): reuse, closing without onClose, focus', () => {
  it('a sheet kept open and switched to another watch keeps one history entry, counts the new watch, and still closes', async () => {
    const onClose = vi.fn()
    const sheet = (handle: string) => (
      <WatchSheet href={`/brands/sample-atelier/${handle}`} title={handle} onClose={onClose}>
        <WatchDetail page={page({ watch: { ...page().watch, handle } })} />
      </WatchSheet>
    )
    const { rerender } = render(sheet('sample-atelier-001'))
    rerender(sheet('sample-atelier-002'))
    expect(window.location.pathname).toBe('/brands/sample-atelier/sample-atelier-002')
    expect(analytics.track).toHaveBeenCalledTimes(2)
    expect(analytics.track).toHaveBeenLastCalledWith('zi_open_watch', { brand: 'sample-atelier', watch: 'sample-atelier-002' })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /close/i }))
      await new Promise((r) => setTimeout(r, 50))
    })
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(window.location.pathname).toBe('/brands/sample-atelier')
  })

  it('without onClose (a sheet opened by navigating to the watch address), closing goes back to the brand page', async () => {
    window.history.pushState(null, '', '/brands/sample-atelier/sample-atelier-001')
    render(
      <WatchSheet href="/brands/sample-atelier/sample-atelier-001" title="Heritage No. 1">
        <p>content</p>
      </WatchSheet>,
    )
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /close/i }))
      await new Promise((r) => setTimeout(r, 50))
    })
    expect(window.location.pathname).toBe('/brands/sample-atelier')
  })

  it('focus stays inside the sheet with Tab, and returns to where it was when the sheet closes', async () => {
    const opener = document.createElement('button')
    opener.textContent = 'open'
    document.body.appendChild(opener)
    opener.focus()
    render(
      <WatchSheet href="/brands/sample-atelier/sample-atelier-001" title="Heritage No. 1" onClose={() => {}}>
        <a href="https://example.com/x">last link</a>
      </WatchSheet>,
    )
    const close = screen.getByRole('button', { name: /close/i })
    const last = screen.getByRole('link', { name: 'last link' })
    expect(document.activeElement).toBe(close)
    last.focus()
    fireEvent.keyDown(last, { key: 'Tab' })
    expect(document.activeElement).toBe(close)
    fireEvent.keyDown(close, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(last)
    await act(async () => {
      fireEvent.click(close)
      await new Promise((r) => setTimeout(r, 50))
    })
    expect(document.activeElement).toBe(opener)
    opener.remove()
  })

  it('an Escape already handled by a control inside the sheet does not close it', async () => {
    const onClose = vi.fn()
    render(
      <WatchSheet href="/brands/sample-atelier/sample-atelier-001" title="Heritage No. 1" onClose={onClose}>
        <input aria-label="inner" onKeyDown={(e) => e.key === 'Escape' && e.preventDefault()} />
      </WatchSheet>,
    )
    fireEvent.keyDown(screen.getByLabelText('inner'), { key: 'Escape' })
    expect(onClose).not.toHaveBeenCalled()
  })

  it('repeated years and repeated sources render without key clashes', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    render(<ValueChart points={[{ year: 2024, usd: 5 }, { year: 2024, usd: 5 }]} />)
    render(<WatchDetail page={page({ marketNote: { ...page().marketNote!, sources: ['https://example.com/a', 'https://example.com/a'] } })} />)
    expect(errors.mock.calls.filter((c) => String(c[0]).includes('same key'))).toEqual([])
    errors.mockRestore()
  })
})
