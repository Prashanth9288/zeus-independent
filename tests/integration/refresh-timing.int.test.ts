import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import config from '@payload-config'
import { getPayload } from 'payload'
import { afterEach, describe, expect, it } from 'vitest'

import { importerChecks } from '@/server/importer-alerts'
import { addDays, DAILY_QUOTA, payloadMarketStore, planToday, readResults, recordResults } from '@/server/market'

// A-5.8 (P5-19, decision D9): the timing of the refreshes on the real tables (the day's batch, the two-month retail
// refresh, the 30-day wait after no data), Person A's collector (A-5.2) and Person B's writer (B-5.2) held to one saved
// delivery, and the importer alerts (A-5.7) on real rows. Every watch, price and link is made up.
const payload = await getPayload({ config })
const store = payloadMarketStore(payload)

const SAMPLES = path.resolve(import.meta.dirname, '../../importers/tests/sourcing/samples/market')
const sample = async (name: string) => JSON.parse(await readFile(path.join(SAMPLES, name), 'utf8'))

async function brandOf(handle: string): Promise<number> {
  return (await payload.db.create({ collection: 'brands', data: { handle, name: handle, status: 'active' } })).id as number
}
// Straight into the table, as Person B's market tests do: the queue only reads these rows.
async function watchOf(brand: number, handle: string, more: Record<string, unknown> = {}): Promise<number> {
  const data = { handle, brand, title: handle, reference: handle.toUpperCase(), status: 'active', sourceUrl: 'https://example.com/w', ...more }
  return (await payload.db.create({ collection: 'watches', data })).id as number
}
const listing = (handle: string, n: number, more: Record<string, unknown> = {}) => ({
  reference: handle.toUpperCase(), modelKey: null, priceUsd: 10_000 + n * 1_000, url: `https://dealer.example/${handle}/${n}`, ...more,
})
const queued = async (day: string): Promise<string[]> => (await planToday(store, day)).items.map((item) => item.watch)
const lookUp = (day: string, lines: { watch: string; listings: ReturnType<typeof listing>[] }[]) =>
  recordResults(store, day, { lines, blocked: null })

describe('how many watches a day, and when each comes back', () => {
  it('takes 40 of 45 watches on the first day and the other 5 on the next', async () => {
    const brand = await brandOf('rt-batch')
    const all = Array.from({ length: 45 }, (_, n) => `rt-${String(n).padStart(2, '0')}`)
    for (const handle of all) await watchOf(brand, handle)

    const first = await queued('2026-09-01')
    expect(DAILY_QUOTA).toBe(40)
    expect(first).toEqual(all.slice(0, 40))
    const summary = await lookUp('2026-09-01', first.map((watch) => ({ watch, listings: [0, 1, 2].map((n) => listing(watch, n)) })))
    expect(summary).toMatchObject({ looked: 40, notes: 40, failed: [], ignored: [] })
    expect(await queued('2026-09-01')).toEqual([])
    expect(await queued('2026-09-02')).toEqual(all.slice(40))
    // A dealer range comes back after 30 days.
    expect(await queued('2026-09-30')).toEqual(all.slice(40))
    expect(await queued('2026-10-01')).toHaveLength(40)
  }, 60_000)

  it('refreshes a retail note after two months, not before', async () => {
    const brand = await brandOf('rt-retail')
    await watchOf(brand, 'rt-retail-1', { retailPriceUsd: 9_000, retailSourceUrl: 'https://example.com/price', retailPriceAsOfText: '2026-08-20' })
    expect(await lookUp('2026-09-03', [{ watch: 'rt-retail-1', listings: [listing('rt-retail-1', 0)] }])).toMatchObject({ looked: 1, notes: 1 })
    const watch = (await store.activeWatches()).find((w) => w.handle === 'rt-retail-1')
    expect([watch?.nextRetailRefresh?.slice(0, 10), watch?.nextMarketRefresh]).toEqual(['2026-11-02', null])
    const again = [{ watch: 'rt-retail-1', listings: [listing('rt-retail-1', 0)] }]
    expect(await lookUp('2026-11-01', again)).toMatchObject({ looked: 0, ignored: ['rt-retail-1'] })
    expect(await lookUp('2026-11-02', again)).toMatchObject({ looked: 1, notes: 1 })
  })

  it('leaves a watch with no data alone for 30 days', async () => {
    const brand = await brandOf('rt-nodata')
    await watchOf(brand, 'rt-nodata-1')
    expect(await lookUp('2026-09-04', [{ watch: 'rt-nodata-1', listings: [] }])).toMatchObject({ looked: 1, notes: 0, nothingWritten: 1 })
    const watch = (await store.activeWatches()).find((w) => w.handle === 'rt-nodata-1')
    expect(watch?.noDataUntil?.slice(0, 10)).toBe('2026-10-04')
    expect(await lookUp('2026-10-03', [{ watch: 'rt-nodata-1', listings: [] }])).toMatchObject({ looked: 0, ignored: ['rt-nodata-1'] })
    expect(await lookUp('2026-10-04', [{ watch: 'rt-nodata-1', listings: [] }])).toMatchObject({ looked: 1 })
  })
})

describe('the collector and the writer keep to one format', () => {
  it('the queue has the fields the collector reads, and its saved delivery is taken whole', async () => {
    const queue = await sample('queue.json')
    const brands: Record<string, number> = { 'sample-atelier': await brandOf('sample-atelier'), 'f-p-journe': await brandOf('f-p-journe') }
    for (const item of queue.items) await watchOf(brands[item.brand], item.watch, { reference: item.reference, modelKey: item.modelKey })

    const real = await planToday(store, queue.date)
    const mine = new Set(queue.items.map((item: { watch: string }) => item.watch))
    const asked = real.items.filter((item) => mine.has(item.watch))
    expect(asked).toHaveLength(queue.items.length)
    for (const item of asked) expect(Object.keys(item).sort()).toEqual(Object.keys(queue.items[0]).sort())

    const read = readResults(await sample('delivery.json'))
    if (!read.ok) throw new Error(read.error)
    const summary = await recordResults(store, read.value.date, read.value)
    expect(summary).toMatchObject({ looked: 3, notes: 1, ignored: [], failed: [], blocked: true })

    const log = await payload.find({ collection: 'lookup-log', where: { date: { equals: `${queue.date}T00:00:00.000Z` } }, sort: 'id', depth: 1, overrideAccess: true })
    expect(log.docs.map((row) => [(row.watch as { handle: string }).handle, row.outcome, row.listingsMatched])).toEqual([
      ['sa-one', 'range', 2],
      ['sa-two', 'no_data', 0],
      // The listing that names the model carries the watch's key; the other one is another model.
      ['model-one', 'single_listing_no_retail', 1],
      ['sa-four', 'blocked', 0],
    ])
    expect(await planToday(store, queue.date)).toMatchObject({ blocked: true, items: [] })
    // The page that could not be read was not sent, so its watch is asked for again the next day.
    expect(await queued(addDays(queue.date, 1))).toEqual(expect.arrayContaining(['sa-three', 'sa-four', 'sa-late']))
  })
})

describe('the importer alerts on the real tables (A-5.7)', () => {
  const check = (name: string) => importerChecks.find((c) => c.name === name)!
  const yesterday = addDays(new Date().toISOString().slice(0, 10), -1)
  const setting = process.env.ZI_IMPORTER_THROTTLE_FILES
  let folder = ''
  afterEach(async () => {
    if (setting === undefined) delete process.env.ZI_IMPORTER_THROTTLE_FILES
    else process.env.ZI_IMPORTER_THROTTLE_FILES = setting
    if (folder) await rm(folder, { recursive: true, force: true })
    folder = ''
  })

  it('a failed run and a stopped market lookup of yesterday raise one alert each', async () => {
    const brand = await brandOf('rt-alerts')
    const watch = await watchOf(brand, 'rt-alerts-1')
    const source = (await payload.db.create({ collection: 'sources', data: { name: 'Sample site', url: 'https://www.sample.example.com/' } })).id
    const run = { brand, source, startedAt: `${yesterday}T09:00:00.000Z`, finishedAt: `${yesterday}T09:05:00.000Z` }
    await payload.db.create({ collection: 'import-runs', data: { ...run, status: 'failed' } })
    await payload.db.create({ collection: 'import-runs', data: { ...run, status: 'applied' } })
    const row = { watch, brandHandle: 'rt-alerts', scope: 'reference', reason: 'human_check' }
    await payload.db.create({ collection: 'lookup-log', data: { ...row, date: `${yesterday}T00:00:00.000Z`, outcome: 'blocked' } })
    await payload.db.create({ collection: 'lookup-log', data: { ...row, date: `${addDays(yesterday, -1)}T00:00:00.000Z`, outcome: 'blocked' } })

    const runs = await check('importer-runs').run()
    expect(runs.map((alert) => alert.title)).toEqual(['An importer run failed: rt-alerts'])
    const stops = await check('importer-market').run()
    expect(stops).toHaveLength(1)
    expect(stops[0].detail).toContain('rt-alerts')
  })

  it('a nearly used daily limit raises one alert, from the file the collector writes', async () => {
    folder = await mkdtemp(path.join(tmpdir(), 'zi-throttle-'))
    process.env.ZI_IMPORTER_THROTTLE_FILES = path.join(folder, 'throttle.json')
    const state = { day: new Date().toISOString().slice(0, 10), counts: { 'www.listings.example.com': 50, 'www.sample.example.com': 3 }, last: {}, limits: { 'www.listings.example.com': 60, 'www.sample.example.com': 200 } }
    await writeFile(process.env.ZI_IMPORTER_THROTTLE_FILES, JSON.stringify(state))
    expect((await check('importer-quota').run()).map((alert) => alert.title)).toEqual(['Importer quota nearly used: www.listings.example.com'])
  })
})
