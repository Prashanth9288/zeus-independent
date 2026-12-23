import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import config from '@payload-config'
import { getPayload } from 'payload'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { Brand, Watch } from '@/payload-types'
import type { Alert } from '@/server/monitoring/checks'
import { decryptFile, encryptFile, runBackup, runRestoreTest, sha256Of, type JobDeps } from '../../scripts/backup-production'
import { childEnv, COUNT_SQL, pgTools, type Counts } from '../../scripts/check-backup'

// B-3.8 on the test database, with made-up rows: a real encrypted backup (pg_dump 18, AES-256-GCM, manifest), then the
// restore test from the newest copy (real decrypt, real pg_restore with exactly restoreArgs, the counts compared with
// the manifest), then no unencrypted copy and an empty test database. The copy is taken from the test database itself
// (the only database a test may touch). Needs the PostgreSQL 18 client tools named in ZI_PG_BIN; without that setting
// (GitHub's checks) this file is skipped and says so.
const bin = process.env.ZI_PG_BIN
const url = process.env.DATABASE_URL!

const runTool: JobDeps['runTool'] = (program, args, env) => {
  const result = spawnSync(program, args, { env: childEnv(process.env, env) as NodeJS.ProcessEnv, encoding: 'utf8', windowsHide: true })
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' }
}

describe.skipIf(!bin)('the encrypted backup and the restore test on the test database (needs ZI_PG_BIN)', () => {
  // Made in beforeAll: vitest still runs a skipped describe's body, and that must leave nothing behind.
  let folder = ''
  let client: pg.Client
  const key = randomBytes(32)
  const alerts: Alert[] = []
  const count = async () => (await client.query<Counts>(COUNT_SQL)).rows[0]
  const deps = (): JobDeps => ({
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
      alerts.push(alert)
    },
    log: () => {},
  })

  beforeAll(async () => {
    folder = mkdtempSync(path.join(os.tmpdir(), 'zi-backups-'))
    const payload = await getPayload({ config })
    await payload.create({ collection: 'users', data: { email: 'owner-backups@example.test', password: 'long-enough-password-1', role: 'owner' } })
    for (const handle of ['bp-one', 'bp-two']) {
      const brand = await payload.create({ collection: 'brands', data: { handle, name: `Name of ${handle}`, status: 'draft' } as Brand })
      for (const n of [1, 2]) {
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

  it('takes an encrypted copy with its manifest, then restores the newest copy with the same four counts', async () => {
    const expected = { brands: 2, watches: 4, photos: 4, users: 1 }
    expect(await count()).toEqual(expected)
    const tools = pgTools(bin, runTool)
    const manifest = await runBackup(deps(), { folder, now: new Date('2026-12-23T02:00:00Z'), tools, sourceUrl: url })
    expect(manifest).not.toBe('not due')
    expect(readdirSync(folder).sort()).toEqual(['zi-backup-20261223T020000Z.dump.enc', 'zi-backup-20261223T020000Z.json'])
    const encrypted = readFileSync(path.join(folder, 'zi-backup-20261223T020000Z.dump.enc'))
    expect(encrypted.includes(Buffer.from('owner-backups@example.test'))).toBe(false)
    expect(encrypted.includes(Buffer.from('PGDMP'))).toBe(false)

    const result = await runRestoreTest(deps(), { folder, now: new Date('2026-12-23T03:00:00Z'), tools, testUrl: url })
    expect(result).toMatchObject({ manifest: { counts: expected }, restored: expected })
    expect(alerts).toEqual([])
    expect(readdirSync(folder).sort()).toEqual(['restore-test-20261223T030000Z.ok', 'zi-backup-20261223T020000Z.dump.enc', 'zi-backup-20261223T020000Z.json'])
    expect(existsSync(path.join(folder, 'zi-backup-restore-test.dump'))).toBe(false)
    const tables = await client.query(`SELECT count(*)::int AS n FROM pg_tables WHERE schemaname = 'public'`)
    expect(tables.rows[0].n).toBe(0)
    // The marker that makes this the test database is untouched.
    const marker = await client.query(`SELECT count(*)::int AS n FROM zi_guard.test_database`)
    expect(marker.rows[0].n).toBe(1)
  })
})

it.runIf(!bin)('says why the backup jobs test was skipped', () => {
  console.warn('backups.int.test.ts skipped: ZI_PG_BIN is not set (the PostgreSQL 18 client tools folder)')
})
