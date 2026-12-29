import { describe, expect, it } from 'vitest'

import {
  createImporterChecks,
  hostUsage,
  importRunCheck,
  importerQuotaCheck,
  marketBlockCheck,
  type ImportRunSummary,
} from '@/server/importer-alerts'
import { importerChecks } from '@/server/importer-alerts'

// A-5.7 (P5-16): the importer checks the daily run calls (contract C7). Every run, site and count here is made up; no
// test opens a database, reads a real file or sends anything.

const NOW = new Date('2026-12-23T06:00:00Z')
const now = () => NOW
const run = (over: Partial<ImportRunSummary>): ImportRunSummary => ({
  id: 7,
  status: 'applied',
  brand: 'Sample Atelier',
  source: 'Sample Atelier site',
  startedAt: '2026-12-22T09:00:00.000Z',
  finishedAt: '2026-12-22T09:05:00.000Z',
  ...over,
})
const check = (runs: ImportRunSummary[]) => importRunCheck({ listRuns: async () => runs, now }).run()

describe('failed and blocked importer runs', () => {
  it('raises one critical alert for a failed run, naming the brand, the source and the run', async () => {
    const alerts = await check([run({ status: 'failed' })])
    expect(alerts).toHaveLength(1)
    expect(alerts[0]).toMatchObject({ check: 'importer-runs', severity: 'critical' })
    expect(alerts[0].title).toBe('An importer run failed: Sample Atelier')
    expect(alerts[0].detail).toContain('Sample Atelier site')
    expect(alerts[0].detail).toContain('run 7')
  })

  it('raises one warning for a blocked run: the brand needs data from the owner', async () => {
    const alerts = await check([run({ status: 'blocked' })])
    expect(alerts).toHaveLength(1)
    expect(alerts[0].severity).toBe('warning')
    expect(alerts[0].title).toBe('An importer run was blocked: Sample Atelier')
    expect(alerts[0].detail).toContain('needs data from the owner')
  })

  it('says nothing about runs that went well or are waiting for a person', async () => {
    const good = (['applied', 'approved', 'pending_approval'] as const).map((status) => run({ status }))
    expect(await check(good)).toEqual([])
  })

  it('looks at yesterday, a whole UTC day, so that a daily run tells of each failure once', async () => {
    const asked: string[] = []
    await importRunCheck({ listRuns: async (from, to) => (asked.push(from, to), []), now }).run()
    expect(asked).toEqual(['2026-12-22T00:00:00.000Z', '2026-12-23T00:00:00.000Z'])
    const outside = [
      run({ status: 'failed', finishedAt: '2026-12-21T23:59:59.000Z' }),
      run({ status: 'failed', finishedAt: '2026-12-23T00:00:00.000Z' }),
    ]
    expect(await check(outside)).toEqual([])
  })

  it('counts a run that started yesterday and never finished as failed', async () => {
    const alerts = await check([run({ status: 'running', finishedAt: null })])
    expect(alerts.map((a) => a.title)).toEqual(['An importer run never finished: Sample Atelier'])
    expect(await check([run({ status: 'running', startedAt: '2026-12-23T05:00:00.000Z', finishedAt: null })])).toEqual([])
  })
})

describe("today's requests against a site's daily limit", () => {
  const quota = (usage: { host: string; used: number; limit: number }[] | null) =>
    importerQuotaCheck({ readUsage: async () => usage }).run()

  it('raises one warning for each site that has had four fifths of its limit', async () => {
    const alerts = await quota([
      { host: 'www.sample-atelier.example.com', used: 160, limit: 200 },
      { host: 'www.other.example.com', used: 159, limit: 200 },
      { host: 'www.third.example.com', used: 60, limit: 60 },
    ])
    expect(alerts.map((a) => a.title)).toEqual([
      'Importer quota nearly used: www.sample-atelier.example.com',
      'Importer quota used up: www.third.example.com',
    ])
    expect(alerts[0]).toMatchObject({ check: 'importer-quota', severity: 'warning' })
    expect(alerts[0].detail).toContain('160 of 200')
  })

  it('says so when it cannot see the counts, rather than staying silent', async () => {
    const alerts = await quota(null)
    expect(alerts).toHaveLength(1)
    expect(alerts[0].detail).toContain('ZI_IMPORTER_THROTTLE_FILES')
  })

  const state = (day: string) => JSON.stringify({ day, counts: { 'www.a.example.com': 12, 'www.b.example.com': 3 }, last: {} })
  const sources = [
    { url: 'https://www.a.example.com/watches', dailyLimit: 40 },
    { url: 'https://www.a.example.com/archive', dailyLimit: 25 },
    { url: 'not an address', dailyLimit: 1 },
  ]

  it("takes each site's smallest listed limit, and the fetcher's 500 for a site with none", () => {
    expect(hostUsage([state('2026-12-23')], sources, NOW)).toEqual([
      { host: 'www.a.example.com', used: 12, limit: 25 },
      { host: 'www.b.example.com', used: 3, limit: 500 },
    ])
  })

  it("takes the limit the fetcher ran with, unless the source list names a smaller site limit", () => {
    const own = JSON.stringify({ day: '2026-12-23', counts: { 'www.m.example.com': 50, 'www.a.example.com': 2 }, limits: { 'www.m.example.com': 60, 'www.a.example.com': 200 } })
    expect(hostUsage([own], sources, NOW)).toEqual([
      { host: 'www.m.example.com', used: 50, limit: 60 },
      { host: 'www.a.example.com', used: 2, limit: 25 },
    ])
  })

  it("keeps yesterday's counts for the morning run and drops older ones", () => {
    expect(hostUsage([state('2026-12-22')], [], NOW)).toHaveLength(2)
    expect(hostUsage([state('2026-12-21')], [], NOW)).toEqual([])
  })

  it('adds up the counts of two state files, and refuses one it cannot read', () => {
    expect(hostUsage([state('2026-12-23'), state('2026-12-23')], [], NOW)[0]).toEqual({ host: 'www.a.example.com', used: 24, limit: 500 })
    expect(() => hostUsage(['{'], [], NOW)).toThrow(/throttle state/i)
  })
})

describe('market lookups stopped by a human check (A-5.2, B-5.2)', () => {
  it("raises one warning for yesterday's stop, with the brand and the reason", async () => {
    const asked: string[] = []
    const alerts = await marketBlockCheck({
      listBlocked: async (from, to) => (asked.push(from, to), [{ brand: 'sample-atelier', reason: 'human_check: press and hold' }]),
      now,
    }).run()
    expect(asked).toEqual(['2026-12-22T00:00:00.000Z', '2026-12-23T00:00:00.000Z'])
    expect(alerts).toHaveLength(1)
    expect(alerts[0]).toMatchObject({ check: 'importer-market', severity: 'warning' })
    expect(alerts[0].detail).toContain('sample-atelier')
    expect(alerts[0].detail).toContain('human_check: press and hold')
    expect(alerts[0].detail).toContain('never worked round')
  })

  it('says nothing on a day without a stop', async () => {
    expect(await marketBlockCheck({ listBlocked: async () => [], now }).run()).toEqual([])
  })
})

describe('the list the daily run registers (B-5.7)', () => {
  it('holds the three checks, and importing it opens nothing', () => {
    expect(importerChecks.map((c) => c.name)).toEqual(['importer-runs', 'importer-quota', 'importer-market'])
    expect(createImporterChecks({ listRuns: async () => [], readUsage: async () => [], listBlocked: async () => [], now }).map((c) => c.name)).toEqual(
      importerChecks.map((c) => c.name),
    )
  })
})
