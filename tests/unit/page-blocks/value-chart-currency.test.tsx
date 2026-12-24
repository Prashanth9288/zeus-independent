// @vitest-environment jsdom
// B-2.6 follow-up (contract C15, after A-2.9): the value chart's labels and titles follow the chosen currency, like every
// other price on the page; with no provider (the server, a preview) they stay in US dollars. Made-up rates only.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { cleanup, render, screen } from '@testing-library/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Rate } from '@/domain/currency'
import { CurrencyProvider } from '@/features/currency-switcher/CurrencyProvider'

vi.mock('@/lib/analytics', () => ({ track: vi.fn() }))

const { ValueChart, valueChartPoints } = await import('@/features/watch-detail')

const RATES: Rate[] = [
  { currency: 'USD', perUsd: 1, date: '2026-12-23', stale: false },
  { currency: 'EUR', perUsd: 0.9, date: '2026-12-22', stale: false },
]
const POINTS = [
  { year: 2021, usd: 10000 },
  { year: 2025, usd: 20000 },
]
const plain = (value: string | null | undefined) => (value ?? '').replace(/\s/g, ' ')
const language = vi.spyOn(window.navigator, 'language', 'get')

beforeEach(() => {
  language.mockReturnValue('en-US')
  window.localStorage.clear()
})
afterEach(() => cleanup())

describe('the value chart and the chosen currency', () => {
  it('with no provider, labels and titles are in US dollars', () => {
    render(<ValueChart points={POINTS} />)
    expect(plain(screen.getByRole('img').getAttribute('aria-label'))).toBe('Yearly prices: 2021 USD 10,000, 2025 USD 20,000')
    expect([...document.querySelectorAll('circle title')].map((t) => plain(t.textContent))).toEqual([
      '2021: USD 10,000',
      '2025: USD 20,000',
    ])
  })

  it('with euros chosen, the label and every title are in euros', () => {
    window.localStorage.setItem('zi-currency', 'EUR')
    render(
      <CurrencyProvider rates={RATES}>
        <ValueChart points={POINTS} />
      </CurrencyProvider>,
    )
    expect(plain(screen.getByRole('img').getAttribute('aria-label'))).toBe('Yearly prices: 2021 EUR 9,000, 2025 EUR 18,000')
    expect([...document.querySelectorAll('circle title')].map((t) => plain(t.textContent))).toEqual([
      '2021: EUR 9,000',
      '2025: EUR 18,000',
    ])
  })

  it('the server markup is still the chart, in US dollars', () => {
    const html = renderToStaticMarkup(<ValueChart points={POINTS} />)
    expect(html).toContain('<svg')
    expect(plain(html)).toContain('2021: USD 10,000')
  })

  it('sends the browser only the year, the price and the position of each point', () => {
    const extra = { year: 2021, usd: 10000, sourceUrl: 'https://example.com/private', note: 'internal' }
    const [mark] = valueChartPoints([extra as unknown as { year: number; usd: number }])
    expect(Object.keys(mark).sort()).toEqual(['usd', 'x', 'y', 'year'])
  })

  it('draws no point for a negative price, so no label is left blank', () => {
    const marks = valueChartPoints([
      { year: 2021, usd: -5 },
      { year: 2025, usd: 100 },
    ])
    expect(marks.map((m) => m.year)).toEqual([2025])
    render(<ValueChart points={[{ year: 2021, usd: -5 }, { year: 2025, usd: 100 }]} />)
    expect(plain(screen.getByRole('img').getAttribute('aria-label'))).toBe('Yearly prices: 2025 USD 100')
  })

  it('the chart no longer writes US dollars itself', () => {
    const dir = join(process.cwd(), 'src', 'features', 'watch-detail')
    for (const name of ['ValueChart.tsx', 'ValueChartMarks.tsx'])
      expect(readFileSync(join(dir, name), 'utf8')).not.toMatch(/formatUsd/)
  })
})
