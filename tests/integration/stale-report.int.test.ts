import config from '@payload-config'
import { getPayload } from 'payload'
import { beforeAll, describe, expect, it } from 'vitest'

import type { Brand, User, Watch } from '@/payload-types'
import { linkCheckJob } from '@/server/monitoring/link-check'
import { loadStaleReport } from '@/server/monitoring/stale-report'

// B-5.4 (PRD ADM-8): the link-checks table refuses every write through the API (only the job writes it); the daily
// job stores one row per address and updates it on the next run; the report reads the tables as the signed-in person.
const payload = await getPayload({ config })
const PASSWORD = 'long-enough-password-1'
type Actor = User & { collection: 'users' }
const people = {} as Record<'owner' | 'sales' | 'system', Actor>

const DEAD = 'https://www.example-auctions.com/lot/b54-dead'
const LIVE = 'https://www.example-auctions.com/lot/b54-live'
const ROBOTS = 'https://www.example-auctions.com/robots.txt'

let brandId: number
beforeAll(async () => {
  for (const role of ['owner', 'sales', 'system'] as const) {
    const made = await payload.create({ collection: 'users', data: { email: `${role}-b54@example.test`, password: PASSWORD, role } })
    people[role] = { ...(await payload.findByID({ collection: 'users', id: made.id })), collection: 'users' }
  }
  brandId = (await payload.create({ collection: 'brands', data: { handle: 'b54-brand', name: 'B54 Atelier' } as Brand })).id
  const watchId = (
    await payload.create({
      collection: 'watches',
      data: { handle: 'b54-watch', brand: brandId, title: 'B54 Piece', nextMarketRefresh: '2020-01-01' } as Watch,
    })
  ).id
  await payload.create({ collection: 'price-points', data: { watch: watchId, kind: 'auction', amountUsd: 100, date: '2026-01-01', sourceUrl: DEAD } })
  await payload.create({ collection: 'market-notes', data: { watch: watchId, lowUsd: 1, highUsd: 2, date: '2026-01-01', basis: 'auction_results', sources: [LIVE] } })
})

const record = { url: 'https://example.com/x', kind: 'source', state: 'broken', status: 404, reason: 'HTTP 404', lastChecked: '2027-01-01T00:00:00.000Z' } as const

describe('link-checks: only the job writes it', () => {
  it.each(['owner', 'system'] as const)('the API refuses a row from %s, and an edit or delete of one', async (role) => {
    await expect(payload.create({ collection: 'link-checks', data: record, overrideAccess: false, user: people[role] })).rejects.toThrow()
    const row = await payload.create({ collection: 'link-checks', data: { ...record, url: `https://example.com/${role}` }, overrideAccess: true })
    await expect(payload.update({ collection: 'link-checks', id: row.id, data: { state: 'ok' }, overrideAccess: false, user: people[role] })).rejects.toThrow()
    await expect(payload.delete({ collection: 'link-checks', id: row.id, overrideAccess: false, user: people[role] })).rejects.toThrow()
  })

  it('staff who may read the catalogue may read it; a signed-out visitor may not', async () => {
    const sales = await payload.find({ collection: 'link-checks', overrideAccess: false, user: people.sales })
    expect(sales.totalDocs).toBeGreaterThan(0)
    await expect(payload.find({ collection: 'link-checks', overrideAccess: false })).rejects.toThrow()
  })
})

describe('the daily job and the report', () => {
  const web = (deadStatus: number) =>
    (async (input: string | URL | Request) => {
      const url = String(input)
      if (url === ROBOTS) return new Response(null, { status: 404 })
      return new Response(null, { status: url === DEAD ? deadStatus : 200 })
    }) as typeof fetch
  const quick = { resolveHost: async (_host: string): Promise<string[]> => ['93.184.216.34'], sleep: async () => {}, gapMs: 0 }

  it('stores one row per address, and the next run updates it rather than adding another', async () => {
    const first = await linkCheckJob(payload, { ...quick, send: web(404), now: () => new Date('2027-03-10T03:00:00Z') })
    expect(first.checked).toBeGreaterThanOrEqual(2)
    expect(first.failed).toBe(0)
    const dead = await payload.find({ collection: 'link-checks', where: { url: { equals: DEAD } }, overrideAccess: true })
    expect(dead.docs.map((d) => [d.state, d.status, String(d.lastChecked).slice(0, 10)])).toEqual([['broken', 404, '2027-03-10']])

    await linkCheckJob(payload, { ...quick, send: web(200), now: () => new Date('2027-03-11T03:00:00Z') })
    const again = await payload.find({ collection: 'link-checks', where: { url: { equals: DEAD } }, overrideAccess: true })
    expect(again.docs.map((d) => [d.state, d.status, String(d.lastChecked).slice(0, 10)])).toEqual([['ok', 200, '2027-03-11']])
  })

  it('removes the rows of addresses the catalogue no longer holds, and writes no audit row', async () => {
    // The rows made by hand in the access tests above hold addresses no table holds.
    const before = await payload.find({ collection: 'link-checks', where: { url: { in: ['https://example.com/owner', 'https://example.com/system'] } }, overrideAccess: true })
    expect(before.totalDocs).toBe(2)
    const result = await linkCheckJob(payload, { ...quick, send: web(404), now: () => new Date('2027-03-11T04:00:00Z') })
    expect(result.removed).toBeGreaterThanOrEqual(2)
    const after = await payload.find({ collection: 'link-checks', where: { url: { in: ['https://example.com/owner', 'https://example.com/system'] } }, overrideAccess: true })
    expect(after.totalDocs).toBe(0)
    const audited = await payload.find({ collection: 'audit-events', where: { entity: { equals: 'link-checks' } }, overrideAccess: true })
    expect(audited.totalDocs).toBe(0)
  })

  it('the report, read as a sales user, shows the due note, the broken link and the brand with no anchor data', async () => {
    await linkCheckJob(payload, { ...quick, send: web(410), now: () => new Date('2027-03-12T03:00:00Z') })
    const report = await loadStaleReport(payload, people.sales, '2027-03-12')
    expect(report.notes).toContainEqual(expect.objectContaining({ title: 'B54 Piece', kind: 'market', due: '2020-01-01' }))
    expect(report.links).toContainEqual(expect.objectContaining({ url: DEAD, state: 'broken', status: 410 }))
    expect(report.links.some((l) => l.url === LIVE)).toBe(false)
    expect(report.brandsWithoutAnchor).toContainEqual({ id: String(brandId), name: 'B54 Atelier', watches: 1 })
  })
})
