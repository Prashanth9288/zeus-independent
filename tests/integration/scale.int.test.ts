import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import config from '@payload-config'
import { getPayload } from 'payload'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import type { User } from '@/payload-types'
import { DAILY_QUOTA, payloadMarketStore, planToday } from '@/server/market'
import { decryptFile, encryptFile, runBackup, runRestoreTest, sha256Of, type JobDeps } from '../../scripts/backup-production'
import { childEnv, COUNT_SQL, pgTools, type Counts } from '../../scripts/check-backup'

// B-6.4 (P6-16, quality "Scale"): does the design hold at 500 brands and 50,000 watches, the largest brand with 2,000+
// references, without a redesign? Made-up rows only, on the disposable test database (the guard in setup.ts decides
// which database that is; this file never chooses one). The rows go in with plain SQL after Payload has built the
// tables, because 50,000 saves through the API would take hours; the page-data functions, the admin lists, the daily
// market batch and the backups then read them exactly as they do in the app.
//
// Two sizes. The default ("small": 20 brands, 4,000 watches, the largest brand still 2,200) runs in every
// `pnpm test:int` and on GitHub. ZI_SCALE=full is the real test (500 brands, 50,000 watches); run it alone, holding the
// heavy lock, with ZI_PG_BIN set (the full run fails without it, so the backups are always measured). In PowerShell:
// `$env:ZI_SCALE='full'; $env:ZI_SCALE_REPORT='<file>'; pnpm test:int tests/integration/scale.int.test.ts`.
// ZI_SCALE_REPORT writes every number measured to that file as JSON, for ops/checks/scale-test.md.
//
// Next's cache is not running in a test, so every read here is the uncached worst case (the first visit after a
// purge); in the app the page-data functions are cached for CACHE_SECONDS.
const cache = vi.hoisted(() => ({ wrapped: 0 }))
vi.mock('next/cache', () => ({
  unstable_cache:
    (fn: (...args: unknown[]) => unknown) =>
    (...args: unknown[]) => {
      cache.wrapped += 1
      return fn(...args)
    },
  revalidateTag: () => {},
}))

const { getBrandPage, getHub, getSitemapEntries, getWatchPage } = await import('@/server/queries')

const SIZES = {
  small: { brands: 20, watches: 4_000, largest: 2_200 },
  full: { brands: 500, watches: 50_000, largest: 2_200 },
} as const
const size = process.env.ZI_SCALE === 'full' ? SIZES.full : SIZES.small
const profile = process.env.ZI_SCALE === 'full' ? 'full' : 'small'

/** The budgets each number is held to. Times are the median of RUNS reads, uncached, on this computer. */
const TARGETS = {
  pageReadMs: 1_000, // hub, brand page (first and last page, search, filter), watch page
  brandPageBytes: 100 * 1024, // the brand page's data, before images (the 100 KB first-view budget, section 9.2)
  hubBytes: 100 * 1024,
  sitemapReadMs: 5_000,
  adminListMs: 1_000, // the staff lists in /admin: a page of 100 rows, a deep page, a search, the count
  dailyBatchMs: 30_000, // the market job's queue for the day (planToday), over every active watch
  backupMs: 10 * 60_000, // one encrypted copy plus the restore test
} as const
const SITEMAP_FILE_LIMIT = 50_000 // addresses in one sitemap file (sitemaps.org)
const RUNS = 5
/** Generous, so a run that meets every budget is never cut short by vitest's 30 s default and its numbers lost. */
const MEASURE_TIMEOUT = 10 * 60_000

const PASSWORD = ['scale', 'test', 'only', 'password', '1'].join('-')
const payload = await getPayload({ config })
const url = process.env.DATABASE_URL!
let client: pg.Client
let owner: User & { collection: 'users' }
const results: Record<string, unknown> = { profile, size, targets: TARGETS, runs: RUNS }

const largestHandle = 'scale-b001'

async function timed<T>(name: string, read: () => Promise<T>): Promise<{ value: T; medianMs: number; maxMs: number }> {
  let value = await read() // one warm-up read: the first query of a kind also plans it
  const times: number[] = []
  for (let i = 0; i < RUNS; i += 1) {
    const start = performance.now()
    value = await read()
    times.push(performance.now() - start)
  }
  times.sort((a, b) => a - b)
  const out = { medianMs: Math.round(times[Math.floor(RUNS / 2)]), maxMs: Math.round(times[RUNS - 1]) }
  results[name] = out
  return { value, ...out }
}
const bytesOf = (value: unknown) => Buffer.byteLength(JSON.stringify(value), 'utf8')

/**
 * The made-up catalogue. Brand 1 holds `largest` watches, the rest share the others evenly. Every watch has a collection
 * (10 per brand), a model key (in the largest brand each key is shared by about 20 watches), 3 photos (one of them not cleared, so rule R9
 * has something to hide), a market note and two yearly prices; 1 in 20 watches is a draft. 20,000 enquiry clicks of
 * the last 30 days feed the daily batch's popularity order.
 */
async function seed(sql: pg.Client) {
  const { brands, watches, largest } = size
  const others = brands - 1
  await sql.query('BEGIN')
  try {
    await insertRows(sql, brands, watches, largest, others)
    await sql.query('COMMIT')
  } catch (error) {
    // Without this the open, failed transaction would make every later query fail and hide the cause.
    await sql.query('ROLLBACK').catch(() => {})
    throw error
  }
  await sql.query('ANALYZE brands, watch_collections, watches, images, market_notes, value_history, leads')
}

async function insertRows(sql: pg.Client, brands: number, watches: number, largest: number, others: number) {
  await sql.query(
    `INSERT INTO brands (handle, name, status, country, tier)
     SELECT 'scale-b' || lpad(n::text, 3, '0'), 'Scale Brand ' || n, 'active', 'Switzerland', 'independent'
     FROM generate_series(1, $1) AS n`,
    [brands],
  )
  await sql.query(
    `INSERT INTO watch_collections (brand_id, name, handle)
     SELECT b.id, 'Line ' || c, b.handle || '-line-' || c FROM brands b CROSS JOIN generate_series(1, 10) AS c`,
  )
  await sql.query(
    `WITH numbered AS (
       SELECT n, CASE WHEN n <= $2 THEN 1 ELSE 2 + ((n - $2 - 1) % $3) END AS brand_no FROM generate_series(1, $1) AS n
     )
     INSERT INTO watches (handle, brand_id, watch_collection_id, title, subtitle, reference, model_key, status,
       audience, production_status, edition_type, source_url, case_material, movement, retail_price_usd, retail_source_url)
     SELECT b.handle || '-w' || lpad(x.n::text, 5, '0'), b.id, wc.id,
       'Model ' || x.n, 'Made-up piece ' || x.n, 'REF-' || x.n, b.handle || '-m' || (x.n % 100),
       (CASE WHEN x.n % 20 = 0 THEN 'draft' ELSE 'active' END)::enum_watches_status,
       (CASE x.n % 4 WHEN 0 THEN 'men' WHEN 1 THEN 'ladies' WHEN 2 THEN 'unisex' ELSE 'unspecified' END)::enum_watches_audience,
       (CASE WHEN x.n % 3 = 0 THEN 'discontinued' ELSE 'in_production' END)::enum_watches_production_status,
       'regular'::enum_watches_edition_type,
       'https://example.com/watch/' || x.n, 'Steel', 'Manual winding', 10000 + x.n, 'https://example.com/retail/' || x.n
     FROM numbered x
     JOIN brands b ON b.handle = 'scale-b' || lpad(x.brand_no::text, 3, '0')
     JOIN watch_collections wc ON wc.handle = b.handle || '-line-' || (1 + x.n % 10)`,
    [watches, largest, others],
  )
  await sql.query(
    `INSERT INTO images (watch_id, brand_id, url, position, permission, credit, source_url, alt, fill_frame)
     SELECT w.id, w.brand_id, 'https://cdn.shopify.com/s/files/1/0001/scale-' || w.id || '-' || p || '.jpg', p,
       (CASE WHEN p = 2 THEN 'not_cleared' ELSE 'cleared' END)::enum_images_permission,
       'Brand archive', 'https://example.com/photo/' || w.id, 'A made-up photo', false
     FROM watches w CROSS JOIN generate_series(0, 2) AS p`,
  )
  await sql.query(
    `INSERT INTO market_notes (watch_id, low_usd, high_usd, date, basis)
     SELECT id, 9000, 12000, now() - interval '3 days', 'dealer_listings'::enum_market_notes_basis FROM watches`,
  )
  await sql.query(
    `INSERT INTO value_history (watch_id, year, usd, source)
     SELECT w.id, y, 9000 + y, 'https://example.com/price/' || w.id FROM watches w CROSS JOIN generate_series(2024, 2025) AS y`,
  )
  await sql.query(
    `INSERT INTO leads (type, code, watch_id, brand_id, page, created_at)
     SELECT 'enquiry'::enum_leads_type, 'ZX' || lpad(n::text, 6, '0'), w.id, w.brand_id, 'watch', now() - (n % 30) * interval '1 day'
     FROM generate_series(1, 20000) AS n JOIN watches w ON w.id = (SELECT min(id) FROM watches) + (n * 7919) % $1`,
    [watches],
  )
}

beforeAll(async () => {
  const made = await payload.create({ collection: 'users', data: { email: 'owner-scale@example.test', password: PASSWORD, role: 'owner' } })
  owner = { ...(await payload.findByID({ collection: 'users', id: made.id })), collection: 'users' }
  client = new pg.Client({ connectionString: url })
  await client.connect()
  const start = performance.now()
  await seed(client)
  results.seedMs = Math.round(performance.now() - start)
}, 30 * 60_000)

afterAll(async () => {
  const report = process.env.ZI_SCALE_REPORT
  if (report) {
    // A new .json file only: a mistyped path never overwrites a settings file or a document.
    if (path.extname(report) !== '.json' || path.basename(report).startsWith('.env')) throw new Error('ZI_SCALE_REPORT must name a new .json file')
    writeFileSync(report, `${JSON.stringify(results, null, 2)}\n`, { flag: 'wx' })
  }
  console.info(`B-6.4 scale results (${profile}):\n${JSON.stringify(results, null, 2)}`)
  await client?.end()
})

describe(`B-6.4 scale test (${profile}: ${size.brands} brands, ${size.watches} watches)`, () => {
  it('holds the made-up catalogue it was asked for, the largest brand with 2,000+ references', async () => {
    const { rows } = await client.query<{ brands: number; watches: number; active: number; largest: number; photos: number }>(
      `SELECT (SELECT count(*) FROM brands)::int AS brands, (SELECT count(*) FROM watches)::int AS watches,
        (SELECT count(*) FROM watches WHERE status = 'active')::int AS active,
        (SELECT count(*) FROM watches w JOIN brands b ON b.id = w.brand_id WHERE b.handle = $1)::int AS largest,
        (SELECT count(*) FROM images)::int AS photos`,
      [largestHandle],
    )
    expect(rows[0]).toMatchObject({ brands: size.brands, watches: size.watches, largest: size.largest, photos: size.watches * 3 })
    expect(rows[0].largest).toBeGreaterThanOrEqual(2_000)
    results.catalogue = rows[0]
  })

  it('reads the hub within budget, with every brand and its count', async () => {
    const before = cache.wrapped
    const { value, medianMs } = await timed('hub', () => getHub())
    // The reads went through the page-data functions (contract C7), as the pages call them.
    expect(cache.wrapped - before).toBe(RUNS + 1)
    expect(value.brands).toHaveLength(size.brands)
    expect(value.brands.find((b) => b.handle === largestHandle)?.referenceCount).toBe(size.largest - Math.floor(size.largest / 20))
    results.hubBytes = bytesOf(value)
    expect(medianMs).toBeLessThanOrEqual(TARGETS.pageReadMs)
    expect(results.hubBytes).toBeLessThanOrEqual(TARGETS.hubBytes)
  }, MEASURE_TIMEOUT)

  it('reads the largest brand page within budget, one small page at a time, first and last page alike', async () => {
    const first = await timed('brandPageFirst', () => getBrandPage(largestHandle))
    const total = first.value!.total
    expect(total).toBe(size.largest - Math.floor(size.largest / 20))
    expect(first.value!.items).toHaveLength(first.value!.pageSize)
    expect(first.value!.items.every((card) => card.photo !== null)).toBe(true)
    const lastPage = Math.ceil(total / first.value!.pageSize)
    const last = await timed('brandPageLast', () => getBrandPage(largestHandle, { page: lastPage }))
    expect(last.value!.items.length).toBeGreaterThan(0)
    const search = await timed('brandPageSearch', () => getBrandPage(largestHandle, { search: 'Model 19' }))
    expect(search.value!.total).toBeGreaterThan(0)
    const filtered = await timed('brandPageFilter', () =>
      getBrandPage(largestHandle, { collection: `${largestHandle}-line-3`, audience: 'men', production: 'discontinued' }),
    )
    expect(filtered.value!.total).toBeGreaterThan(0)
    results.brandPageBytes = bytesOf(first.value)
    for (const read of [first, last, search, filtered]) expect(read.medianMs).toBeLessThanOrEqual(TARGETS.pageReadMs)
    expect(results.brandPageBytes).toBeLessThanOrEqual(TARGETS.brandPageBytes)
  }, MEASURE_TIMEOUT)

  it('reads a watch page of the largest brand within budget, with its photos, other versions, note and prices', async () => {
    const handle = `${largestHandle}-w01001`
    const { value, medianMs } = await timed('watchPage', () => getWatchPage(largestHandle, handle))
    expect(value?.watch.handle).toBe(handle)
    expect(value?.photos).toHaveLength(2) // the not-cleared photo never shows (rule R9)
    expect(value?.otherVersions.length).toBeGreaterThan(10)
    expect(value?.marketNote).not.toBeNull()
    expect(value?.valueHistory).toHaveLength(2)
    results.watchPageBytes = bytesOf(value)
    expect(medianMs).toBeLessThanOrEqual(TARGETS.pageReadMs)
    // The last active watch of the table, of a small brand.
    const far = await client.query<{ watch: string; brand: string }>(
      `SELECT w.handle AS watch, b.handle AS brand FROM watches w JOIN brands b ON b.id = w.brand_id WHERE w.status = 'active' ORDER BY w.handle DESC LIMIT 1`,
    )
    expect(far.rows[0].brand).not.toBe(largestHandle)
    const small = await timed('watchPageSmallBrand', () => getWatchPage(far.rows[0].brand, far.rows[0].watch))
    expect(small.value).not.toBeNull()
    expect(small.medianMs).toBeLessThanOrEqual(TARGETS.pageReadMs)
  }, MEASURE_TIMEOUT)

  it('lists every active brand and watch for the sitemap within budget, and records how many sitemap files that needs', async () => {
    const { value, medianMs } = await timed('sitemap', () => getSitemapEntries())
    const addresses = value.brands.length + value.watches.length
    expect(value.watches).toHaveLength(size.watches - Math.floor(size.watches / 20))
    results.sitemapAddresses = addresses
    // Over 50,000 addresses one file is not enough: A-3.7 adds generateSitemaps() (src/lib/seo/crawl.ts says so).
    results.sitemapFilesNeeded = Math.ceil(addresses / SITEMAP_FILE_LIMIT)
    expect(medianMs).toBeLessThanOrEqual(TARGETS.sitemapReadMs)
  }, MEASURE_TIMEOUT)

  it('serves the staff lists in /admin within budget: a page of 100, a deep page, a search and the count', async () => {
    const asOwner = { user: owner, overrideAccess: false, depth: 1 } as const
    const firstPage = await timed('adminWatchesFirst', () => payload.find({ collection: 'watches', limit: 100, page: 1, sort: '-updatedAt', ...asOwner }))
    expect(firstPage.value.docs).toHaveLength(100)
    expect(firstPage.value.totalDocs).toBe(size.watches)
    const deep = Math.ceil(size.watches / 100)
    const deepPage = await timed('adminWatchesDeep', () => payload.find({ collection: 'watches', limit: 100, page: deep, sort: '-updatedAt', ...asOwner }))
    expect(deepPage.value.docs.length).toBeGreaterThan(0)
    const search = await timed('adminWatchesSearch', () =>
      payload.find({ collection: 'watches', limit: 100, where: { title: { like: 'Model 1234' } }, ...asOwner }),
    )
    expect(search.value.totalDocs).toBeGreaterThan(0)
    const byBrand = await timed('adminWatchesOfLargestBrand', () =>
      payload.find({ collection: 'watches', limit: 100, where: { 'brand.handle': { equals: largestHandle } }, ...asOwner }),
    )
    expect(byBrand.value.totalDocs).toBe(size.largest)
    const count = await timed('adminWatchesCount', () => payload.count({ collection: 'watches', user: owner, overrideAccess: false }))
    expect(count.value.totalDocs).toBe(size.watches)
    const brands = await timed('adminBrands', () => payload.find({ collection: 'brands', limit: 100, sort: 'name', ...asOwner }))
    expect(brands.value.totalDocs).toBe(size.brands)
    for (const read of [firstPage, deepPage, search, byBrand, count, brands]) expect(read.medianMs).toBeLessThanOrEqual(TARGETS.adminListMs)
  }, MEASURE_TIMEOUT)

  it('plans the daily market batch over every active watch within budget, and never past the day quota', async () => {
    const store = payloadMarketStore(payload)
    const today = new Date().toISOString().slice(0, 10)
    const { value: queue, medianMs } = await timed('dailyBatch', () => planToday(store, today))
    // The server's memory in use right after (one reading, not a peak): for the hosting plan, not a budget.
    results.rssMbAfterDailyBatch = Math.round(process.memoryUsage().rss / 2 ** 20)
    expect(queue.blocked).toBe(false)
    expect(queue.items.length).toBeGreaterThan(0)
    expect(queue.items.length).toBeLessThanOrEqual(DAILY_QUOTA)
    expect(medianMs).toBeLessThanOrEqual(TARGETS.dailyBatchMs)
  }, MEASURE_TIMEOUT)

  it('records the size of every catalogue table and of the whole database', async () => {
    const { rows } = await client.query<{ name: string; mb: number }>(
      `SELECT relname AS name, round(pg_total_relation_size(c.oid) / 1048576.0, 1)::float AS mb
       FROM pg_class c JOIN pg_namespace s ON s.oid = c.relnamespace
       WHERE s.nspname = 'public' AND c.relkind = 'r' AND relname IN ('brands', 'watches', 'watch_collections', 'images', 'market_notes', 'value_history', 'leads')
       ORDER BY relname`,
    )
    const database = await client.query<{ mb: number }>(`SELECT round(pg_database_size(current_database()) / 1048576.0, 1)::float AS mb`)
    results.tableSizesMb = Object.fromEntries(rows.map((r) => [r.name, r.mb]))
    results.databaseMb = database.rows[0].mb
    expect(rows).toHaveLength(7)
  })
})

// Last, because the restore test empties the test database (it restores the copy into it, checks the counts, then drops
// it again), exactly as tests/integration/backups.int.test.ts does with four rows. Needs ZI_PG_BIN (the PostgreSQL 18
// client tools); without it (GitHub's checks) it is skipped and says so.
const bin = process.env.ZI_PG_BIN
describe.skipIf(!bin)('B-6.4 backups at scale (needs ZI_PG_BIN)', () => {
  it('takes an encrypted copy of the whole made-up catalogue and restores it with the same counts, within budget', async () => {
    const folder = mkdtempSync(path.join(os.tmpdir(), 'zi-scale-backups-'))
    const key = randomBytes(32)
    const count = async () => (await client.query<Counts>(COUNT_SQL)).rows[0]
    const runTool: JobDeps['runTool'] = (program, args, env) => {
      const result = spawnSync(program, args, { env: childEnv(process.env, env) as NodeJS.ProcessEnv, encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 2 ** 20 })
      return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' }
    }
    const deps: JobDeps = {
      list: () => readdirSync(folder),
      runTool,
      countSource: count,
      queryTest: async (sql) => {
        await client.query(sql)
      },
      countTest: count,
      encrypt: (plain, encrypted) => encryptFile(plain, encrypted, key),
      decrypt: (encrypted, plain) => decryptFile(encrypted, plain, key),
      hash: sha256Of,
      size: (file) => statSync(file).size,
      rename: (from, to) => renameSync(from, to),
      readText: (file) => readFileSync(file, 'utf8'),
      writeText: (file, text) => writeFileSync(file, text, { flag: 'wx' }),
      removeFile: (file) => rmSync(file, { force: true }),
      alert: async (alert) => {
        throw new Error(`the backup job raised an alert: ${alert.title}: ${alert.detail}`)
      },
      log: () => {},
    }
    try {
      const expected = await count()
      const tools = pgTools(bin, runTool)
      const start = performance.now()
      const manifest = await runBackup(deps, { folder, now: new Date('2026-12-26T02:00:00Z'), tools, sourceUrl: url })
      const backupMs = performance.now() - start
      expect(manifest).not.toBe('not due')
      const copy = readdirSync(folder).find((f) => f.endsWith('.dump.enc'))!
      const restoreStart = performance.now()
      const result = await runRestoreTest(deps, { folder, now: new Date('2026-12-26T03:00:00Z'), tools, testUrl: url })
      const restoreMs = performance.now() - restoreStart
      expect(result).toMatchObject({ manifest: { counts: expected }, restored: expected })
      results.backup = {
        backupMs: Math.round(backupMs),
        restoreTestMs: Math.round(restoreMs),
        encryptedCopyMb: Math.round((statSync(path.join(folder, copy)).size / 2 ** 20) * 10) / 10,
        counts: expected,
      }
      expect(backupMs + restoreMs).toBeLessThanOrEqual(TARGETS.backupMs)
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  }, 30 * 60_000)
})

// The full run is the evidence for the backups too, so there it is a failure, not a skip.
it.runIf(!bin && profile === 'full')('measures the backups in the full run (needs ZI_PG_BIN)', () => {
  throw new Error('ZI_SCALE=full needs ZI_PG_BIN (the PostgreSQL 18 client tools folder), so the backups are measured')
})

it.runIf(!bin && profile !== 'full')('says why the backups-at-scale test was skipped', () => {
  console.warn('scale.int.test.ts: the backups-at-scale test was skipped: ZI_PG_BIN is not set (the PostgreSQL 18 client tools folder)')
})
