// @vitest-environment jsdom
// B-5.3 (PRD ADM-5): the market-note queue screen at /admin/market-queue. It shows what is due (in the daily job's own
// order, today's 40 marked), what failed, what has no data, the exhausted brands (B-5.2's rule) and the coverage by
// brand, and lets a person who may change the catalogue open a recent note to correct it. Staff with 'catalogue:read'.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { cleanup, render, screen, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { requireScreen } from '@/access/require-screen'
import { adminScreensB } from '@/admin-screens-b'
import { MarketQueueView } from '@/components/admin/MarketQueue'
import { DAILY_QUOTA, type LookupRow } from '@/server/market/schedule'
import { buildQueueView, type QueueViewInput } from '@/server/market/queue-view'

// Payload's own page around the screen loads style files that only its bundler can read.
vi.mock('@/components/admin/PayloadShell', () => ({ PayloadShell: ({ children }: { children: ReactNode }) => children }))

afterEach(cleanup)

const TODAY = '2027-03-10'

const row = (date: string, watchId: number, brandHandle: string, outcome: LookupRow['outcome'], noteWritten: boolean, reason: string | null = null): LookupRow => ({
  date,
  watchId,
  brandHandle,
  reference: null,
  modelKey: null,
  scope: 'reference',
  outcome,
  listingsFound: 0,
  listingsMatched: 0,
  listingsUsed: 0,
  dropped: [],
  nextLookupOn: null,
  noteWritten,
  reason,
})

const watch = (id: number, handle: string, brandHandle: string, extra: Partial<QueueViewInput['watches'][number]> = {}) => ({
  id,
  handle,
  title: `Title ${handle}`,
  brandHandle,
  status: 'active',
  reference: `REF-${id}`,
  modelKey: null,
  ...extra,
})

const sample: QueueViewInput = {
  today: TODAY,
  brands: [
    { handle: 'atelier', name: 'Atelier North' },
    { handle: 'maison', name: 'Maison South' },
    { handle: 'quiet', name: 'Quiet Works' },
  ],
  watches: [
    watch(1, 'a-1', 'atelier'), // never looked up: due, new
    watch(2, 'a-2', 'atelier', { nextMarketRefresh: '2027-03-01T00:00:00.000Z' }), // refresh day passed: due, market
    watch(3, 'a-3', 'atelier', { nextMarketRefresh: '2027-04-01T00:00:00.000Z' }), // not due; has a recent note
    watch(4, 'm-1', 'maison', { noDataUntil: '2027-03-20T00:00:00.000Z' }), // waiting after no data
    watch(5, 'm-2', 'maison', { nextMarketRefresh: '2027-04-04T00:00:00.000Z' }), // its last lookup failed
    watch(6, 'q-1', 'quiet'), // due, but its brand is exhausted
    watch(7, 'a-4', 'atelier', { status: 'draft' }), // not live: nowhere
  ],
  clicks: new Map([[2, 5]]),
  past: [
    row('2027-03-02', 3, 'atelier', 'range', true),
    row('2027-03-05', 5, 'maison', 'mixed_variants', false),
    row('2027-03-07', 6, 'quiet', 'retail_without_source', false),
    row('2027-03-08', 6, 'quiet', 'retail_without_source', false, 'the retail price has no source link'),
  ],
  notes: [
    { id: 11, watchId: 3, lowUsd: 10_000, highUsd: 12_000, date: '2027-03-02T00:00:00.000Z', basis: 'dealer_listings' },
    { id: 13, watchId: 2, lowUsd: 8_000, highUsd: 9_000, date: '2026-12-01T00:00:00.000Z', basis: 'mixed' },
    { id: 14, watchId: 7, lowUsd: 1_000, highUsd: 2_000, date: '2027-03-09T00:00:00.000Z', basis: 'mixed' },
  ],
  notedWatchIds: [3, 2, 7],
}

describe('buildQueueView', () => {
  it('lists what is due in the daily job’s order (most enquired first) and marks today’s run', () => {
    expect(buildQueueView(sample).due).toEqual([
      { watchId: 2, handle: 'a-2', title: 'Title a-2', brand: 'Atelier North', due: 'market', inTodaysRun: true },
      { watchId: 1, handle: 'a-1', title: 'Title a-1', brand: 'Atelier North', due: 'new', inTodaysRun: true },
    ])
  })

  it('marks only the first 40 as in today’s run; the rest wait for another day', () => {
    const watches = Array.from({ length: DAILY_QUOTA + 2 }, (_, n) => watch(100 + n, `w-${String(n).padStart(2, '0')}`, 'atelier'))
    const view = buildQueueView({ ...sample, watches, past: [], clicks: new Map() })
    expect(view.due).toHaveLength(DAILY_QUOTA + 2)
    expect(view.due.filter((d) => d.inTodaysRun)).toHaveLength(DAILY_QUOTA)
    expect(view.due.slice(-2).map((d) => d.inTodaysRun)).toEqual([false, false])
  })

  it('lists each live watch whose latest lookup failed, newest first, with the reason', () => {
    expect(buildQueueView(sample).failed).toEqual([
      { watchId: 6, handle: 'q-1', title: 'Title q-1', brand: 'Quiet Works', date: '2027-03-08', outcome: 'retail_without_source', reason: 'the retail price has no source link' },
      { watchId: 5, handle: 'm-2', title: 'Title m-2', brand: 'Maison South', date: '2027-03-05', outcome: 'mixed_variants', reason: null },
    ])
  })

  it('drops a failure once a later lookup of the same watch worked', () => {
    const view = buildQueueView({ ...sample, past: [...sample.past, row('2027-03-09', 5, 'maison', 'range', true)] })
    expect(view.failed.map((f) => f.handle)).toEqual(['q-1'])
  })

  it('lists the watches waiting after a lookup with no data, with the day the wait ends', () => {
    expect(buildQueueView(sample).noData).toEqual([
      { watchId: 4, handle: 'm-1', title: 'Title m-1', brand: 'Maison South', until: '2027-03-20' },
    ])
  })

  it('lists the exhausted brands with the day they are looked up again', () => {
    expect(buildQueueView(sample).exhausted).toEqual([{ brand: 'quiet', name: 'Quiet Works', lookAgainOn: '2027-03-16' }])
  })

  it('leaves out a brand whose rest is over, and a no-data wait that ends today', () => {
    const view = buildQueueView({
      ...sample,
      watches: [watch(9, 'm-9', 'maison', { noDataUntil: `${TODAY}T00:00:00.000Z` })],
      past: [row('2027-02-01', 9, 'maison', 'retail_without_date', false), row('2027-02-02', 9, 'maison', 'retail_without_date', false)],
    })
    expect(view.exhausted).toEqual([])
    expect(view.noData).toEqual([])
  })

  it('counts each brand’s live watches and how many have a note', () => {
    expect(buildQueueView(sample).coverage).toEqual([
      { brand: 'atelier', name: 'Atelier North', watches: 3, withNote: 2 },
      { brand: 'maison', name: 'Maison South', watches: 2, withNote: 0 },
      { brand: 'quiet', name: 'Quiet Works', watches: 1, withNote: 0 },
    ])
    // A watch whose only note is older than the recent list still counts as covered.
    expect(buildQueueView({ ...sample, notes: [], notedWatchIds: [3, 2] }).coverage[0]).toMatchObject({ withNote: 2 })
  })

  it('lists the notes of the last 30 days on live watches, newest first', () => {
    expect(buildQueueView(sample).recentNotes).toEqual([
      { id: 11, watchId: 3, title: 'Title a-3', lowUsd: 10_000, highUsd: 12_000, date: '2027-03-02', basis: 'dealer_listings' },
    ])
  })

  it('on a day the collector stopped at a human check, says where and why, and nothing is in today’s run', () => {
    const view = buildQueueView({ ...sample, past: [...sample.past, row(TODAY, 1, 'atelier', 'blocked', false, 'human check')] })
    expect(view.blockedToday).toEqual({ handle: 'a-1', title: 'Title a-1', reason: 'human check' })
    expect(view.due.map((d) => [d.handle, d.inTodaysRun])).toEqual([
      ['a-2', false],
      ['a-1', false],
    ])
    expect(buildQueueView(sample).blockedToday).toBeNull()
  })
})

describe('what the reviews of B-5.3 found', () => {
  it('a stop at a human check is listed as failed on its own day only', () => {
    const view = buildQueueView({ ...sample, past: [...sample.past, row('2027-03-09', 2, 'atelier', 'blocked', false, 'human check')] })
    expect(view.failed.map((f) => f.handle)).toEqual(['q-1', 'm-2'])
  })

  it('on a day with a lookup and a stop for the same watch, the lookup counts, whatever the row order', () => {
    const view = buildQueueView({
      ...sample,
      past: [...sample.past, row(TODAY, 5, 'maison', 'range', true), row(TODAY, 5, 'maison', 'blocked', false, 'human check')],
    })
    expect(view.failed.map((f) => f.handle)).toEqual(['q-1'])
    expect(view.blockedToday).toMatchObject({ handle: 'm-2' })
  })

  it('lists the live watches that can never be looked up: no reference, or no model code for a model-code brand', () => {
    const view = buildQueueView({
      ...sample,
      brands: [...sample.brands, { handle: 'f-p-journe', name: 'F.P. Journe' }],
      watches: [
        watch(20, 'a-20', 'atelier', { reference: null }),
        watch(21, 'f-21', 'f-p-journe', { reference: 'CB', modelKey: null }),
        watch(22, 'f-22', 'f-p-journe', { modelKey: 'chronometre-bleu' }),
        watch(23, 'a-23', 'atelier', { reference: '  ', status: 'draft' }),
      ],
      past: [],
    })
    expect(view.cannotLookUp).toEqual([
      { watchId: 20, handle: 'a-20', title: 'Title a-20', brand: 'Atelier North', missing: 'reference' },
      { watchId: 21, handle: 'f-21', title: 'Title f-21', brand: 'F.P. Journe', missing: 'model code' },
    ])
    expect(buildQueueView(sample).cannotLookUp).toEqual([])
  })

  it('the import map knows the screen, so a built admin can load it', () => {
    const importMap = readFileSync(join(process.cwd(), 'src/app/(payload)/admin/importMap.js'), 'utf8')
    expect(importMap).toContain('"/components/admin/MarketQueue#MarketQueue"')
  })
})

describe('MarketQueueView', () => {
  const section = (name: string) => screen.getByRole('region', { name })

  it('shows every list with its rows', () => {
    render(<MarketQueueView view={buildQueueView(sample)} canCorrect={false} />)
    expect(within(section('Due')).getAllByRole('row')).toHaveLength(3)
    expect(within(section('Due')).getByText('Title a-1')).toBeTruthy()
    expect(within(section('Failed')).getByText('the retail price has no source link')).toBeTruthy()
    expect(within(section('No data')).getByText('2027-03-20')).toBeTruthy()
    expect(within(section('Exhausted brands')).getByText('2027-03-16')).toBeTruthy()
    expect(within(section('Coverage by brand')).getByText('2 of 3')).toBeTruthy()
    expect(within(section('Recent notes')).getByText('Title a-3')).toBeTruthy()
    expect(within(section('Cannot be looked up')).getByText('Nothing here.')).toBeTruthy()
  })

  it('says so when a list is empty, and when today’s run was stopped', () => {
    const view = buildQueueView({ ...sample, past: [row(TODAY, 1, 'atelier', 'blocked', false, 'human check')], watches: [watch(1, 'a-1', 'atelier')], notes: [] })
    render(<MarketQueueView view={view} canCorrect />)
    expect(within(section('No data')).getByText('Nothing here.')).toBeTruthy()
    expect(within(section('Exhausted brands')).getByText('Nothing here.')).toBeTruthy()
    expect(within(section('Recent notes')).getByText('Nothing here.')).toBeTruthy()
    // The stopped lookup is also listed as failed, so it can be followed up.
    expect(within(section('Failed')).getByText('stopped at a human check')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toContain('Today’s run stopped at Title a-1: human check')
  })

  it('offers a link to correct a note only to a person who may change the catalogue', () => {
    render(<MarketQueueView view={buildQueueView(sample)} canCorrect />)
    expect(screen.getByRole('link', { name: 'Correct the note for Title a-3' }).getAttribute('href')).toBe('/admin/collections/market-notes/11')
    cleanup()
    render(<MarketQueueView view={buildQueueView(sample)} canCorrect={false} />)
    expect(screen.queryByRole('link', { name: /Correct the note/ })).toBeNull()
  })
})

describe('who sees the market queue screen', () => {
  it('is registered at /admin/market-queue', () => {
    expect(adminScreensB.marketQueue).toEqual({ Component: '/components/admin/MarketQueue#MarketQueue', path: '/market-queue', meta: { title: 'Market-note queue' } })
  })

  it.each([
    ['owner', 'allowed'],
    ['editor', 'allowed'],
    ['sales', 'allowed'],
    ['system', 'forbidden'],
  ] as const)('%s: %s', (role, access) => {
    expect(requireScreen({ role }, 'catalogue:read')).toBe(access)
  })

  it('a signed-out visitor is sent to sign in', () => {
    expect(requireScreen(null, 'catalogue:read')).toBe('signed-out')
  })
})
