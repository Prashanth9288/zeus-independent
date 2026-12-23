// @vitest-environment jsdom
// B-6.9 (PRD PUB-14), found in the browser check of 23 Dec 2026: getCompareWatches returns at most three watches, so
// when the address asks for a fourth the table alone cannot know it, and the note "the rest were left out" never
// showed. The compare block now reads the address in the browser and says so. Made-up sample data only.
import { act, cleanup, render, screen } from '@testing-library/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { WatchPage } from '@/server/queries'

vi.mock('@/lib/analytics', () => ({ track: vi.fn() }))

const { Compare } = await import('@/features/compare')
const store = await import('@/features/compare/store')
const { getWatchPage } = await import('@/server/queries')

const pick = (handle: string, brandHandle = 'sample-atelier') => ({ brandHandle, handle })
const a1 = pick('sample-atelier-001')
const a2 = pick('sample-atelier-002')
const a3 = pick('sample-atelier-003')
const m1 = pick('sample-maison-001', 'sample-maison')
const pageOf = async (p: { brandHandle: string; handle: string }): Promise<WatchPage> =>
  (await getWatchPage(p.brandHandle, p.handle))!

const LIMIT = 'Only three watches can be compared at once; the others were left out.'
// Written out by hand: compareHref() itself keeps three, but a visitor can type or keep any address.
const at = (picks: { brandHandle: string; handle: string }[]) =>
  window.history.replaceState(
    null,
    '',
    `/compare?w=${encodeURIComponent(picks.map((p) => `${p.brandHandle}/${p.handle}`).join(','))}`,
  )

beforeEach(() => {
  window.localStorage.clear()
  store.resetForTests()
})
afterEach(() => {
  cleanup()
  window.history.replaceState(null, '', '/')
})

describe('the compare page says when the address asked for more than three', () => {
  it('four in the address, three shown: a status line says the others were left out', async () => {
    at([a1, a2, a3, m1])
    render(<Compare watches={[await pageOf(a1), await pageOf(a2), await pageOf(a3)]} />)
    await act(async () => {})
    expect(screen.getByRole('status').textContent).toBe(LIMIT)
  })

  it('exactly the three shown in the address: no note', async () => {
    at([a1, a2, a3])
    render(<Compare watches={[await pageOf(a1), await pageOf(a2), await pageOf(a3)]} />)
    await act(async () => {})
    expect(screen.queryByText(LIMIT)).toBeNull()
  })

  it('fewer than three shown (a pick was not an active watch): no note, nothing was left out for the limit', async () => {
    at([a1, pick('sample-atelier-not-there'), a2])
    render(<Compare watches={[await pageOf(a1), await pageOf(a2)]} />)
    await act(async () => {})
    expect(screen.queryByText(LIMIT)).toBeNull()
  })

  it('the server page has no note yet (the address is read in the browser), so the first render matches', async () => {
    at([a1, a2, a3, m1])
    const html = renderToStaticMarkup(
      <Compare watches={[await pageOf(a1), await pageOf(a2), await pageOf(a3)]} />,
    )
    expect(html).not.toContain(LIMIT)
  })

  it('more than three handed to the table: the counted note only, never both', async () => {
    at([a1, a2, a3, m1])
    render(
      <Compare
        watches={[await pageOf(a1), await pageOf(a2), await pageOf(a3), await pageOf(m1)]}
      />,
    )
    await act(async () => {})
    expect(
      screen.getByText('Only three watches can be compared at once; 1 more was left out.'),
    ).toBeTruthy()
    expect(screen.queryByText(LIMIT)).toBeNull()
  })
})
