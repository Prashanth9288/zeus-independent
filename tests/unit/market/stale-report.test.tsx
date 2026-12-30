// @vitest-environment jsdom
// B-5.4 (PRD ADM-8): the stale-data report at /admin/stale-data. It lists notes past their refresh date, photo and
// source links the link check found broken or blocked (with their status and the day they were checked), and brands
// with no anchor data: a brand none of whose watches has a dated retail price. Staff with 'catalogue:read' only.
import { cleanup, render, screen, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { requireScreen } from '@/access/require-screen'
import { StaleReportView } from '@/components/admin/StaleReport'
import { buildStaleReport, type StaleInput } from '@/server/monitoring/stale-report'

// Payload's own page around the screen loads style files that only its bundler can read.
vi.mock('@/components/admin/PayloadShell', () => ({ PayloadShell: ({ children }: { children: ReactNode }) => children }))

afterEach(cleanup)

const TODAY = '2027-03-10'

const sample: StaleInput = {
  today: TODAY,
  brands: [
    { id: 'b1', name: 'Atelier North', status: 'active' },
    { id: 'b2', name: 'Maison South', status: 'draft' },
    { id: 'b3', name: 'Old House', status: 'archived' },
    { id: 'b4', name: 'Empty Works', status: 'draft' },
  ],
  watches: [
    // Market note due yesterday; retail due tomorrow (not yet stale). Has a dated retail price on the watch itself.
    { id: 'w1', title: 'North One', brand: 'b1', status: 'active', nextMarketRefresh: '2027-03-09T00:00:00.000Z', nextRetailRefresh: '2027-03-11T00:00:00.000Z', retailPriceUsd: 12000, retailPriceAsOfText: 'January 2027' },
    // Retail due today: stale. No dated retail price anywhere.
    { id: 'w2', title: 'South Two', brand: 'b2', status: 'draft', nextRetailRefresh: `${TODAY}T00:00:00.000Z`, retailPriceUsd: 9000, retailPriceAsOfText: '' },
    // A dated list price only in price-points, and no refresh date at all: not stale.
    { id: 'w3', title: 'South Three', brand: 'b2', status: 'active' },
    // Archived: never reported, whatever its dates.
    { id: 'w4', title: 'Old Four', brand: 'b3', status: 'archived', nextMarketRefresh: '2020-01-01T00:00:00.000Z' },
  ],
  retailPricePoints: [{ watch: 'w3', date: '2026-11-01T00:00:00.000Z' }],
  linkChecks: [
    { url: 'https://cdn.shopify.com/s/files/1/0001/2345/6789/files/dead.jpg', kind: 'photo', state: 'broken', status: 404, reason: 'HTTP 404', lastChecked: '2027-03-10T03:00:00.000Z' },
    { url: 'https://www.example-auctions.com/lot/42', kind: 'source', state: 'broken', status: 410, reason: 'HTTP 410', lastChecked: '2027-03-10T03:01:00.000Z' },
    { url: 'https://www.example-dealer.com/item/7', kind: 'source', state: 'blocked', status: null, reason: 'robots.txt does not allow it', lastChecked: '2027-03-10T03:02:00.000Z' },
    { url: 'https://www.example-dealer.com/item/8', kind: 'source', state: 'ok', status: 200, reason: '', lastChecked: '2027-03-10T03:03:00.000Z' },
  ],
}

describe('buildStaleReport', () => {
  it('lists each note whose refresh date is today or earlier, oldest first, and never an archived watch', () => {
    expect(buildStaleReport(sample).notes).toEqual([
      { watch: 'w1', title: 'North One', kind: 'market', due: '2027-03-09' },
      { watch: 'w2', title: 'South Two', kind: 'retail', due: '2027-03-10' },
    ])
  })

  it('lists every broken or blocked link with its status and check date, and leaves out the links that work', () => {
    const links = buildStaleReport(sample).links
    expect(links.map((l) => [l.kind, l.state, l.status, l.lastChecked.slice(0, 10)])).toEqual([
      ['photo', 'broken', 404, TODAY],
      ['source', 'broken', 410, TODAY],
      ['source', 'blocked', null, TODAY],
    ])
  })

  it('lists brands none of whose watches has a dated retail price, including a brand with no watches', () => {
    const noAnchor = { ...sample, retailPricePoints: [] }
    expect(buildStaleReport(noAnchor).brandsWithoutAnchor).toEqual([
      { id: 'b2', name: 'Maison South', watches: 2 },
      { id: 'b4', name: 'Empty Works', watches: 0 },
    ])
    // One dated list price on one of Maison South's watches is enough.
    expect(buildStaleReport(sample).brandsWithoutAnchor).toEqual([{ id: 'b4', name: 'Empty Works', watches: 0 }])
  })

  it('does not count a retail price with no date, or a refresh date that cannot be read', () => {
    const report = buildStaleReport({
      today: TODAY,
      brands: [{ id: 'b1', name: 'Atelier North', status: 'active' }],
      watches: [{ id: 'w1', title: 'North One', brand: 'b1', status: 'active', retailPriceUsd: 12000, retailPriceAsOfText: '  ', nextMarketRefresh: 'not a date' }],
      retailPricePoints: [],
      linkChecks: [],
    })
    expect(report.notes).toEqual([])
    expect(report.brandsWithoutAnchor).toEqual([{ id: 'b1', name: 'Atelier North', watches: 1 }])
  })
})

describe('StaleReportView', () => {
  it('shows each kind of stale item on sample data', () => {
    render(<StaleReportView report={buildStaleReport({ ...sample, retailPricePoints: [] })} />)

    const notes = within(screen.getByRole('region', { name: 'Notes past their refresh date' }))
    expect(notes.getByRole('row', { name: /North One.*market.*2027-03-09/ })).toBeTruthy()
    expect(notes.getByRole('row', { name: /South Two.*retail.*2027-03-10/ })).toBeTruthy()

    const links = within(screen.getByRole('region', { name: 'Broken or blocked links' }))
    expect(links.getByRole('row', { name: /photo.*dead\.jpg.*broken.*HTTP 404.*2027-03-10/ })).toBeTruthy()
    expect(links.getByRole('row', { name: /source.*lot\/42.*broken.*HTTP 410.*2027-03-10/ })).toBeTruthy()
    expect(links.getByRole('row', { name: /source.*item\/7.*blocked.*robots\.txt does not allow it.*2027-03-10/ })).toBeTruthy()
    expect(links.queryByText(/item\/8/)).toBeNull()

    const brands = within(screen.getByRole('region', { name: 'Brands with no anchor data' }))
    expect(brands.getByRole('row', { name: /Maison South.*2/ })).toBeTruthy()
    expect(brands.getByRole('row', { name: /Empty Works.*0/ })).toBeTruthy()
  })

  it('says so when a list is empty, rather than showing an empty table', () => {
    render(<StaleReportView report={{ notes: [], links: [], brandsWithoutAnchor: [] }} />)
    expect(screen.getAllByText('Nothing here.')).toHaveLength(3)
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('shows a link as text, never as a link that opens it', () => {
    render(<StaleReportView report={buildStaleReport(sample)} />)
    expect(screen.queryByRole('link')).toBeNull()
  })
})

describe('who may see the screen', () => {
  it('owner, editor and sales may; the importer and a signed-out visitor may not', () => {
    expect(requireScreen({ role: 'owner' }, 'catalogue:read')).toBe('allowed')
    expect(requireScreen({ role: 'editor' }, 'catalogue:read')).toBe('allowed')
    expect(requireScreen({ role: 'sales' }, 'catalogue:read')).toBe('allowed')
    expect(requireScreen({ role: 'system' }, 'catalogue:read')).toBe('forbidden')
    expect(requireScreen(null, 'catalogue:read')).toBe('signed-out')
  })

  it('the screen is registered and calls requireScreen with catalogue:read', async () => {
    const { adminScreensB } = await import('@/admin-screens-b')
    expect(adminScreensB.staleData).toEqual({ Component: '/components/admin/StaleReport#StaleReport', path: '/stale-data', meta: { title: 'Stale data' } })
    const { readFileSync } = await import('node:fs')
    expect(readFileSync('src/components/admin/StaleReport.tsx', 'utf8')).toMatch(/requireScreen\([^)]*'catalogue:read'\)/)
  })
})
