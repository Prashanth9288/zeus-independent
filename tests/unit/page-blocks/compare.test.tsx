// @vitest-environment jsdom
// B-6.9 (PRD PUB-14): compare up to three watches. The pick rules, the browser selection store, the toggle that a
// fourth watch is refused by, the tray, the compare table (empty, one, two, three, more than three), its keyboard
// use, no prices and no claims, and the page-data function getCompareWatches (stand-in). Made-up sample data only.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { WatchPage } from '@/server/queries'

const analytics = vi.hoisted(() => ({ track: vi.fn() }))
vi.mock('@/lib/analytics', () => analytics)

const rules = await import('@/domain/rules/compare')
const { addPick, cleanPicks, compareHref, formatComparePicks, MAX_COMPARE, parseComparePicks, removePick } = rules
const { Compare, CompareToggle, CompareTray, MAX_COMPARE: FEATURE_MAX } = await import('@/features/compare')
const store = await import('@/features/compare/store')
const { getCompareWatches, getWatchPage } = await import('@/server/queries')

const pick = (handle: string, brandHandle = 'sample-atelier') => ({ brandHandle, handle })
const a1 = pick('sample-atelier-001')
const a2 = pick('sample-atelier-002')
const a3 = pick('sample-atelier-003')
const m1 = pick('sample-maison-001', 'sample-maison')

const pageOf = async (p: { brandHandle: string; handle: string }): Promise<WatchPage> => (await getWatchPage(p.brandHandle, p.handle))!

beforeEach(() => {
  window.localStorage.clear()
  store.resetForTests()
})
afterEach(() => cleanup())

describe('pick rules (src/domain/rules/compare.ts)', () => {
  it('the limit is three, the same number the block exports (contract C7)', () => {
    expect(MAX_COMPARE).toBe(3)
    expect(FEATURE_MAX).toBe(3)
    // A few spare picks for watches gone inactive, but few: each one can cost a database read (security review).
    expect(rules.COMPARE_CANDIDATES_MAX).toBe(5)
  })

  it('adds one, two and three watches, and refuses a fourth without changing the list', () => {
    let list = addPick([], a1).list
    list = addPick(list, a2).list
    const third = addPick(list, a3)
    expect(third.outcome).toBe('added')
    expect(third.list).toEqual([a1, a2, a3])
    const fourth = addPick(third.list, m1)
    expect(fourth.outcome).toBe('full')
    expect(fourth.list).toEqual([a1, a2, a3])
  })

  it('a watch already chosen is not added twice; an invalid one is refused', () => {
    expect(addPick([a1], { ...a1 })).toEqual({ list: [a1], outcome: 'already' })
    expect(addPick([a1], { brandHandle: 'Bad Brand', handle: 'x' }).outcome).toBe('invalid')
    expect(addPick([a1], { brandHandle: 'sample-atelier' }).outcome).toBe('invalid')
    expect(addPick([a1], null).outcome).toBe('invalid')
  })

  it('removes a watch, and cleans any list to valid, distinct picks, at most three', () => {
    expect(removePick([a1, a2, a3], a2)).toEqual([a1, a3])
    expect(cleanPicks([a1, a1, { brandHandle: '../x', handle: 'y' }, a2, a3, m1])).toEqual([a1, a2, a3])
    expect(cleanPicks('not a list')).toEqual([])
  })

  it('reads the compare address value, keeping only valid handles, each once', () => {
    expect(parseComparePicks('sample-atelier/sample-atelier-001,sample-maison/sample-maison-001')).toEqual([a1, m1])
    expect(parseComparePicks(' sample-atelier/sample-atelier-001 , sample-atelier/sample-atelier-001')).toEqual([a1])
    expect(parseComparePicks('a/b/c,UPPER/case,/missing,<script>/x,sample-atelier/sample-atelier-002')).toEqual([a2])
    expect(parseComparePicks(['sample-atelier/sample-atelier-003', 'sample-atelier/sample-atelier-001'])).toEqual([a3])
    expect(parseComparePicks(undefined)).toEqual([])
    expect(parseComparePicks(42)).toEqual([])
  })

  it('reads at most a few candidates, and ignores anything past the length limit', () => {
    const many = Array.from({ length: 30 }, (_, n) => `sample-atelier/sample-atelier-${String(n + 1).padStart(3, '0')}`).join(',')
    expect(parseComparePicks(many).length).toBeLessThanOrEqual(rules.COMPARE_CANDIDATES_MAX)
    expect(parseComparePicks(many, 3)).toEqual([a1, a2, a3])
    expect(parseComparePicks(`${'x'.repeat(rules.COMPARE_PARAM_MAX)},sample-atelier/sample-atelier-001`)).toEqual([])
  })

  it('writes the address and reads it back', () => {
    expect(formatComparePicks([a1, m1])).toBe('sample-atelier/sample-atelier-001,sample-maison/sample-maison-001')
    expect(compareHref([])).toBe('/compare')
    const href = compareHref([a1, m1])
    expect(href).toBe(`/compare?w=${encodeURIComponent('sample-atelier/sample-atelier-001,sample-maison/sample-maison-001')}`)
    expect(parseComparePicks(new URL(href, 'https://example.test').searchParams.get('w'))).toEqual([a1, m1])
  })

  it('loadCompare: three good picks cost three reads; a missing one is filled from the next; never more than three', async () => {
    const reads: string[] = []
    const load = async (brandHandle: string, handle: string) => {
      reads.push(handle)
      return handle === 'gone' ? null : `${brandHandle}/${handle}`
    }
    const b = (handle: string) => pick(handle, 'b')
    expect(await rules.loadCompare([b('one'), b('two'), b('three'), b('four')], load)).toEqual(['b/one', 'b/two', 'b/three'])
    expect(reads).toEqual(['one', 'two', 'three'])
    reads.length = 0
    expect(await rules.loadCompare([b('one'), b('gone'), b('three'), b('four'), b('five')], load)).toEqual([
      'b/one',
      'b/three',
      'b/four',
    ])
    expect(reads).toEqual(['one', 'gone', 'three', 'four'])
    reads.length = 0
    expect(await rules.loadCompare([b('one'), b('one'), { brandHandle: 'B', handle: 'x' }], load)).toEqual(['b/one'])
    expect(reads).toEqual(['one'])
    expect(await rules.loadCompare([], load)).toEqual([])
  })
})

describe('selection store (browser)', () => {
  it('starts empty and keeps the choice in the browser', () => {
    expect(store.readSelection()).toEqual([])
    expect(store.addToCompare(a1)).toBe('added')
    expect(JSON.parse(window.localStorage.getItem(store.STORAGE_KEY)!)).toEqual([a1])
    store.resetForTests()
    expect(store.readSelection()).toEqual([a1])
  })

  it('refuses a fourth watch', () => {
    for (const p of [a1, a2, a3]) expect(store.addToCompare(p)).toBe('added')
    expect(store.addToCompare(m1)).toBe('full')
    expect(store.readSelection()).toEqual([a1, a2, a3])
  })

  it('ignores a stored value that is not a list of valid picks', () => {
    window.localStorage.setItem(store.STORAGE_KEY, '{not json')
    store.resetForTests()
    expect(store.readSelection()).toEqual([])
    window.localStorage.setItem(store.STORAGE_KEY, JSON.stringify([a1, { brandHandle: 'x', handle: '<b>' }, a2, a3, m1]))
    store.resetForTests()
    expect(store.readSelection()).toEqual([a1, a2, a3])
  })

  it('keeps working when the browser refuses storage', () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    const getItem = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    try {
      store.resetForTests()
      expect(store.readSelection()).toEqual([])
      expect(store.addToCompare(a1)).toBe('added')
      expect(store.readSelection()).toEqual([a1])
    } finally {
      setItem.mockRestore()
      getItem.mockRestore()
    }
  })

  it('follows a change made in another tab', () => {
    render(<CompareTray />)
    expect(screen.queryByRole('link')).toBeNull()
    act(() => {
      window.localStorage.setItem(store.STORAGE_KEY, JSON.stringify([a1, a2]))
      window.dispatchEvent(new StorageEvent('storage', { key: store.STORAGE_KEY }))
    })
    expect(screen.getByText('2 of 3 watches chosen')).toBeTruthy()
    // Its own landmark name, so it never repeats the compare page's section name.
    expect(screen.getByRole('navigation', { name: 'Chosen watches' })).toBeTruthy()
  })
})

describe('CompareToggle and CompareTray', () => {
  const watch = (p: { brandHandle: string; handle: string }, title: string) => ({ ...p, title })

  it('is a real button, reachable by keyboard, that says whether the watch is chosen', () => {
    render(<CompareToggle watch={watch(a1, 'Heritage No. 1')} />)
    // One name in both states (WAI-ARIA toggle button): aria-pressed alone says whether the watch is chosen.
    const button = screen.getByRole('button', { name: 'Compare Heritage No. 1' })
    expect(button.tagName).toBe('BUTTON')
    expect(button.getAttribute('type')).toBe('button')
    expect(button.getAttribute('tabindex')).toBeNull()
    expect(button.getAttribute('aria-pressed')).toBe('false')
    expect(button.getAttribute('aria-label')).toContain('Heritage No. 1')
    button.focus()
    expect(document.activeElement).toBe(button)
    fireEvent.click(button)
    expect(button.getAttribute('aria-pressed')).toBe('true')
    expect(button.getAttribute('aria-label')).toBe('Compare Heritage No. 1')
    expect(document.activeElement).toBe(button)
    fireEvent.click(button)
    expect(button.getAttribute('aria-pressed')).toBe('false')
    expect(store.readSelection()).toEqual([])
  })

  it('refuses a fourth watch and says why in a status message', () => {
    render(
      <>
        <CompareToggle watch={watch(a1, 'One')} />
        <CompareToggle watch={watch(a2, 'Two')} />
        <CompareToggle watch={watch(a3, 'Three')} />
        <CompareToggle watch={watch(m1, 'Four')} />
      </>,
    )
    for (const name of ['One', 'Two', 'Three']) fireEvent.click(screen.getByRole('button', { name: new RegExp(name) }))
    const fourth = screen.getByRole('button', { name: /Four/ })
    fireEvent.click(fourth)
    expect(fourth.getAttribute('aria-pressed')).toBe('false')
    expect(store.readSelection()).toEqual([a1, a2, a3])
    const statuses = screen.getAllByRole('status').map((s) => s.textContent)
    expect(statuses).toContain('You can compare up to three watches. Remove one to add this one.')
    // Removing one makes room again, and the message goes.
    fireEvent.click(screen.getByRole('button', { name: /Two/ }))
    fireEvent.click(fourth)
    expect(fourth.getAttribute('aria-pressed')).toBe('true')
    expect(screen.getAllByRole('status').map((s) => s.textContent)).not.toContain(
      'You can compare up to three watches. Remove one to add this one.',
    )
  })

  it('the tray shows nothing while empty, then the count and a link to the compare page', () => {
    render(
      <>
        <CompareToggle watch={watch(a1, 'One')} />
        <CompareToggle watch={watch(m1, 'Two')} />
        <CompareTray />
      </>,
    )
    expect(screen.queryByRole('link')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /One/ }))
    expect(screen.getByText('1 of 3 watches chosen')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Two/ }))
    expect(screen.getByRole('link', { name: 'Compare 2 watches' }).getAttribute('href')).toBe(compareHref([a1, m1]))
    fireEvent.click(screen.getByRole('button', { name: 'Clear the comparison' }))
    expect(store.readSelection()).toEqual([])
    expect(screen.queryByRole('link')).toBeNull()
  })
})

describe('the compare table (Compare)', () => {
  it('empty: asks the visitor to choose watches, and draws no table', () => {
    render(<Compare watches={[]} />)
    expect(screen.queryByRole('table')).toBeNull()
    expect(screen.getByText(/choose up to three watches to compare/i)).toBeTruthy()
  })

  it('one watch: a one-column table and a hint to add another', async () => {
    render(<Compare watches={[await pageOf(a1)]} />)
    const table = screen.getByRole('table')
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual([
      'Specification',
      'Sample Atelier Heritage No. 1',
    ])
    expect(screen.getByText(/add another watch to compare/i)).toBeTruthy()
  })

  it('two and three watches: one column each, specs side by side in rows', async () => {
    const two = [await pageOf(a1), await pageOf(m1)]
    const { unmount } = render(<Compare watches={two} />)
    expect(screen.getAllByRole('columnheader')).toHaveLength(3)
    unmount()

    render(<Compare watches={[await pageOf(a1), await pageOf(a2), await pageOf(m1)]} />)
    const table = screen.getByRole('table')
    expect(within(table).getByText('Compare watches')).toBeTruthy()
    const heads = within(table).getAllByRole('columnheader')
    expect(heads.map((h) => h.textContent)).toEqual([
      'Specification',
      'Sample Atelier Heritage No. 1',
      'Sample Atelier Heritage No. 2',
      'Sample Maison Classic One',
    ])
    for (const head of heads.slice(1)) expect(head.getAttribute('scope')).toBe('col')
    const reference = screen.getByRole('rowheader', { name: 'Reference' })
    expect(reference.getAttribute('scope')).toBe('row')
    const cells = within(reference.closest('tr')!).getAllByRole('cell').map((c) => c.textContent)
    expect(cells).toEqual(['SA-001', 'SA-002', 'SM-001'])
    expect(screen.queryByText(/add another watch/i)).toBeNull()
  })

  it('a spec that one watch lacks shows "Not stated" in its cell, and a spec no watch has gets no row', async () => {
    const one = await pageOf(a1)
    const two = await pageOf(a2)
    const withCalibre: WatchPage = { ...one, watch: { ...one.watch, calibre: 'SA-1' } }
    render(<Compare watches={[withCalibre, two]} />)
    const calibre = screen.getByRole('rowheader', { name: 'Calibre' }).closest('tr')!
    expect(within(calibre).getAllByRole('cell').map((c) => c.textContent)).toEqual(['SA-1', 'Not stated'])
    expect(screen.queryByRole('rowheader', { name: 'Power reserve' })).toBeNull()
  })

  it('more than three: only the first three are compared, and the page says the rest were left out', async () => {
    const pages = [await pageOf(a1), await pageOf(a2), await pageOf(a3), await pageOf(m1)]
    render(<Compare watches={pages} />)
    expect(screen.getAllByRole('columnheader')).toHaveLength(1 + 3)
    expect(screen.queryByText('Sample Maison Classic One')).toBeNull()
    expect(screen.getByText('Only three watches can be compared at once; 1 more was left out.')).toBeTruthy()
  })

  it('the same watch twice is one column', async () => {
    render(<Compare watches={[await pageOf(a1), await pageOf(a1)]} />)
    expect(screen.getAllByRole('columnheader')).toHaveLength(2)
  })

  it('keyboard: each watch name is a link to its page, and each column has a remove link to the smaller comparison', async () => {
    render(<Compare watches={[await pageOf(a1), await pageOf(m1)]} />)
    expect(screen.getByRole('link', { name: 'Sample Atelier Heritage No. 1' }).getAttribute('href')).toBe(
      '/brands/sample-atelier/sample-atelier-001',
    )
    expect(screen.getByRole('link', { name: 'Remove Sample Atelier Heritage No. 1 from the comparison' }).getAttribute('href')).toBe(
      compareHref([m1]),
    )
    for (const link of screen.getAllByRole('link')) expect(link.getAttribute('tabindex')).toBeNull()
  })

  it('shows each first photo with its credit line (rule R9)', async () => {
    render(<Compare watches={[await pageOf(a1)]} />)
    const img = screen.getByRole('img')
    expect(img.getAttribute('src')).toBe('https://cdn.shopify.com/s/files/sample/sample-atelier-001.jpg')
    expect(screen.getByRole('link', { name: 'Ask us to remove it' })).toBeTruthy()
  })

  it('shows no price, no estimate and no "under retail" claim, even when the watch has them', async () => {
    const base = await pageOf(a1)
    const priced: WatchPage = {
      ...base,
      brand: { ...base.brand, underRetail: true, underRetailVerified: true },
      watch: { ...base.watch, retailPriceUsd: 12500, retailPriceAsOfText: 'December 2026', retailSourceUrl: 'https://example.com/r' },
      marketNote: { lowUsd: 10000, highUsd: 14000, date: '2026-12-01', basis: 'auction_results', sources: ['https://example.com/n'], position: 'below', scope: null },
      valueHistory: [{ year: 2024, usd: 11000 }],
    }
    const markup = renderToStaticMarkup(<Compare watches={[priced]} />)
    expect(markup).not.toMatch(/USD|\$|12,500|12500|10,000|14,000|retail|estimate|market/i)
  })

  it('renders on the server as real HTML text (contract C7 stand-in shape)', async () => {
    const markup = renderToStaticMarkup(<Compare watches={[await pageOf(a1), await pageOf(m1)]} />)
    expect(markup).toContain('<table')
    expect(markup).toContain('Heritage No. 1')
    expect(markup).toContain('Classic One')
  })

  it('opening a comparison makes the browser selection match what is shown', async () => {
    store.addToCompare(a3)
    render(<Compare watches={[await pageOf(a1), await pageOf(m1)]} />)
    expect(store.readSelection()).toEqual([a1, m1])
  })

  it('removing the last watch clears it from the browser selection, so the tray does not offer it again', async () => {
    render(<Compare watches={[await pageOf(a1)]} />)
    expect(store.readSelection()).toEqual([a1])
    const remove = screen.getByRole('link', { name: 'Remove Sample Atelier Heritage No. 1 from the comparison' })
    remove.addEventListener('click', (event) => event.preventDefault())
    fireEvent.click(remove)
    expect(store.readSelection()).toEqual([])
  })

  it('removing one of two watches leaves the other chosen', async () => {
    render(<Compare watches={[await pageOf(a1), await pageOf(m1)]} />)
    const remove = screen.getByRole('link', { name: 'Remove Sample Atelier Heritage No. 1 from the comparison' })
    remove.addEventListener('click', (event) => event.preventDefault())
    fireEvent.click(remove)
    expect(store.readSelection()).toEqual([m1])
  })

  it('an empty comparison leaves the browser selection alone', () => {
    store.addToCompare(a3)
    render(<Compare watches={[]} />)
    expect(store.readSelection()).toEqual([a3])
  })
})

describe('the watch page is unchanged by the shared spec rows', () => {
  it('specRows gives every row, and the watch page still shows only the filled ones', async () => {
    const { specRows, WatchDetail } = await import('@/features/watch-detail')
    const page = await pageOf(a1)
    const all = specRows(page.watch)
    expect(all.map(([label]) => label)).toEqual([
      'Reference', 'Case', 'Diameter', 'Thickness', 'Dial', 'Strap or bracelet', 'Movement', 'Calibre',
      'Power reserve', 'Water resistance', 'Complications', 'Edition', 'Years',
    ])
    const empty = all.filter(([, value]) => value === null || value === '').map(([label]) => label)
    expect(empty.length).toBeGreaterThan(0)
    const markup = renderToStaticMarkup(<WatchDetail page={page} />)
    // Issue 130 gave the label a class, so the label is matched with or without one.
    const dt = (label: string) => new RegExp(`<dt(?: [^>]*)?>${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</dt>`)
    for (const label of empty) expect(markup, label).not.toMatch(dt(label))
    expect(markup).toMatch(dt('Reference'))
  })
})

describe('getCompareWatches (page-data function, stand-in)', () => {
  it('returns at most three active watches, in the order chosen', async () => {
    const pages = await getCompareWatches([m1, a1, a2, a3])
    expect(pages.map((p) => p.watch.handle)).toEqual(['sample-maison-001', 'sample-atelier-001', 'sample-atelier-002'])
  })

  it('skips a draft watch, a watch of a draft brand, an unknown watch and an invalid pick, and fills from the next', async () => {
    const pages = await getCompareWatches([
      pick('sample-atelier-draft'),
      pick('sample-draft-001', 'sample-draft'),
      pick('no-such-watch'),
      { brandHandle: 'Bad', handle: 'x' },
      a1,
      a1,
      m1,
    ])
    expect(pages.map((p) => p.watch.handle)).toEqual(['sample-atelier-001', 'sample-maison-001'])
  })

  it('returns nothing for nothing', async () => {
    expect(await getCompareWatches([])).toEqual([])
  })
})
