import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import config from '@payload-config'
import { getPayload } from 'payload'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { Brand, Watch } from '@/payload-types'
import { checkBackup, childEnv, copiesIn, COUNT_SQL, pgTools, type Counts, type Deps } from '../../scripts/check-backup'

// B-1.14 on the test database, with made-up rows: a real pg_dump copy, emptied test database, a real pg_restore with
// exactly restoreArgs, the four counts compared, then the copy deleted and the test database emptied again. The copy
// is taken from the test database itself (the only database a test may touch), so it proves the tools and the steps;
// the run from DATABASE_URL is the script's (evidence file). Needs the PostgreSQL 18 client tools named in ZI_PG_BIN;
// without that setting (GitHub's checks) this file is skipped and says so.
const bin = process.env.ZI_PG_BIN
const url = process.env.DATABASE_URL!

const runTool: Deps['runTool'] = (program, args, env) => {
  const result = spawnSync(program, args, { env: childEnv(process.env, env) as NodeJS.ProcessEnv, encoding: 'utf8', windowsHide: true })
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' }
}

describe.skipIf(!bin)('the backup and restore proof on the test database (needs ZI_PG_BIN)', () => {
  // Made in beforeAll: vitest still runs a skipped describe's body, and that must leave nothing behind.
  let folder = ''
  let client: pg.Client
  const count = async () => (await client.query<Counts>(COUNT_SQL)).rows[0]

  beforeAll(async () => {
    folder = mkdtempSync(path.join(os.tmpdir(), 'zi-check-backup-'))
    const payload = await getPayload({ config })
    await payload.create({ collection: 'users', data: { email: 'owner-backup@example.test', password: 'long-enough-password-1', role: 'owner' } })
    await payload.create({ collection: 'users', data: { email: 'editor-backup@example.test', password: 'long-enough-password-1', role: 'editor' } })
    for (const handle of ['bk-one', 'bk-two']) {
      const brand = await payload.create({ collection: 'brands', data: { handle, name: `Name of ${handle}`, status: 'draft' } as Brand })
      for (const n of [1, 2, 3]) {
        const watch = await payload.create({
          collection: 'watches',
          data: { handle: `${handle}-${n}`, brand: brand.id, title: `Watch ${n}`, sourceUrl: 'https://example.com/w', status: 'draft' } as Watch,
        })
        await payload.db.create({
          collection: 'images',
          data: { watch: watch.id, brand: brand.id, url: `https://cdn.shopify.com/s/files/1/0001/${handle}-${n}.jpg`, permission: 'cleared', position: 0, credit: 'Brand archive', sourceUrl: 'https://example.com/photo', alt: 'A photo', fillFrame: false },
        })
      }
    }
    client = new pg.Client({ connectionString: url })
    await client.connect()
  })

  afterAll(async () => {
    await client?.end()
    if (folder) rmSync(folder, { recursive: true, force: true })
  })

  it('restores the copy with all four counts the same, then leaves no copy and an empty test database', async () => {
    expect(await count()).toEqual({ brands: 2, watches: 6, photos: 6, users: 2 })
    const lines: string[] = []
    const outcome = await checkBackup(
      {
        runTool,
        listCopies: () => copiesIn(folder),
        countSource: count,
        queryTest: async (sql) => {
          await client.query(sql)
        },
        countTest: count,
        removeFile: (file) => rmSync(file, { force: true }),
        log: (line) => lines.push(line),
      },
      { sourceUrl: url, testUrl: url, folder, now: new Date(), tools: pgTools(bin, runTool) },
    )
    expect(outcome).toEqual({ source: { brands: 2, watches: 6, photos: 6, users: 2 }, restored: { brands: 2, watches: 6, photos: 6, users: 2 }, match: true })
    expect(lines).toContain('Restored the copy into the test database with restoreArgs.')
    expect(readdirSync(folder)).toEqual([])
    const tables = await client.query(`SELECT count(*)::int AS n FROM pg_tables WHERE schemaname = 'public'`)
    expect(tables.rows[0].n).toBe(0)
    // The marker that makes this the test database is untouched.
    const marker = await client.query(`SELECT count(*)::int AS n FROM zi_guard.test_database`)
    expect(marker.rows[0].n).toBe(1)
    expect(existsSync(folder)).toBe(true)
  })
})

it.runIf(!bin)('says why the backup proof was skipped', () => {
  console.warn('check-backup.int.test.ts skipped: ZI_PG_BIN is not set (the PostgreSQL 18 client tools folder)')
})
