import path from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  checkBackup,
  COUNT_SQL,
  CLEAR_FOR_RESTORE_SQL,
  EMPTY_TEST_SQL,
  parseOptions,
  pgTools,
  renderCounts,
  scrub,
  splitPassword,
  type Counts,
  type Deps,
} from '../../scripts/check-backup'
import { restoreArgs } from '@/lib/restore'
import { approveReset } from '@/lib/test-database'
import { OWNER_PRESENT_SWITCH } from '@/lib/source-database'

// B-1.14: copy the source database, restore it into the test database with exactly restoreArgs (B-1.10), compare four
// counts, then delete the copy and empty the test database again, whatever happened. Here every tool and database is a
// stand-in: nothing runs. Made-up addresses, built from parts so no file holds a whole address with a password.
const address = (user: string, secret: string, rest: string) => ['postgres://', user, ':', secret, '@', rest].join('')
const SOURCE = address('zi_app', 'source-secret', '127.0.0.1:5432/zi_dev')
const TEST = address('zi_tester', 'test-secret', '127.0.0.1:55433/zi_check_test')
const UNAPPROVED = address('zi_tester', 'test-secret', '127.0.0.1:55434/zi_other_test')
approveReset(TEST)

const tools = { pgDump: 'C:/pg/bin/pg_dump.exe', pgRestore: 'C:/pg/bin/pg_restore.exe' }
const folder = path.resolve('/zi-root/data/backups')
const now = new Date('2026-12-23T10:00:00.000Z')
const counts: Counts = { brands: 3, watches: 40, photos: 12, users: 2 }

function fake(over: Partial<Deps> & { fail?: string; restored?: Counts } = {}) {
  const steps: string[] = []
  const calls: { program: string; args: string[]; env: Record<string, string> }[] = []
  const deps: Deps = {
    runTool: (program, args, env) => {
      calls.push({ program, args, env })
      const name = path.basename(program)
      steps.push(name)
      if (over.fail === name) return { status: 1, stdout: '', stderr: `could not connect to ${SOURCE} password source-secret` }
      return { status: 0, stdout: '', stderr: '' }
    },
    countSource: async () => {
      steps.push('count source')
      return counts
    },
    queryTest: async (sql) => {
      steps.push(sql === EMPTY_TEST_SQL ? 'empty test' : sql === CLEAR_FOR_RESTORE_SQL ? 'clear test' : sql)
      if (over.fail === 'empty' && sql === CLEAR_FOR_RESTORE_SQL) throw Object.assign(new Error('x'), { code: '42501' })
    },
    countTest: async () => {
      steps.push('count test')
      return over.restored ?? counts
    },
    removeFile: (file) => {
      steps.push(`remove ${path.basename(file)}`)
    },
    log: () => {},
    ...over,
  }
  return { deps, steps, calls }
}
const run = (testUrl = TEST) => ({ sourceUrl: SOURCE, testUrl, folder, now, tools })

describe('checkBackup', () => {
  it('copies, empties, restores with exactly restoreArgs, counts, then deletes the copy and empties again', async () => {
    const { deps, steps, calls } = fake()
    const outcome = await checkBackup(deps, run())
    expect(outcome).toEqual({ source: counts, restored: counts, match: true })
    const file = path.join(folder, 'check-backup-2026-12-23T10-00-00-000Z.dump')
    expect(steps).toEqual([
      'count source',
      'pg_dump.exe',
      'clear test',
      'pg_restore.exe',
      'count test',
      `remove ${path.basename(file)}`,
      'empty test',
    ])
    expect(calls[1].args).toEqual(restoreArgs(TEST, file))
  })

  it('gives pg_dump the source address without its password; the password goes in PGPASSWORD only', async () => {
    const { deps, calls } = fake()
    await checkBackup(deps, run())
    const dump = calls[0]
    expect(dump.args.join(' ')).not.toContain('source-secret')
    expect(dump.args).toContain('--format=custom')
    expect(dump.args).toContain('--schema=public')
    expect(dump.args.find((a) => a.startsWith('--dbname='))).toBe('--dbname=postgres://zi_app@127.0.0.1:5432/zi_dev')
    expect(dump.env).toEqual({ PGPASSWORD: 'source-secret' })
  })

  it('refuses before anything when the test database has not passed the check', async () => {
    const { deps, steps } = fake()
    await expect(checkBackup(deps, run(UNAPPROVED))).rejects.toThrow(/test database/)
    expect(steps).toEqual([])
  })

  it('reports different counts as no match, and still cleans up', async () => {
    const { deps, steps } = fake({ restored: { ...counts, users: 1 } })
    const outcome = await checkBackup(deps, run())
    expect(outcome.match).toBe(false)
    expect(steps.slice(-2)).toEqual([expect.stringMatching(/^remove /), 'empty test'])
    expect(renderCounts(outcome)).toContain('| users | 2 | 1 | NO |')
    expect(renderCounts(outcome)).toContain('The counts DO NOT match.')
  })

  for (const failing of ['pg_dump.exe', 'pg_restore.exe']) {
    it(`deletes the copy and empties the test database when ${failing} fails, and hides the address`, async () => {
      const { deps, steps } = fake({ fail: failing })
      const error = await checkBackup(deps, run()).catch((e: Error) => e)
      expect(error).toBeInstanceOf(Error)
      expect((error as Error).message).toMatch(/failed \(exit 1\)/)
      expect((error as Error).message).not.toContain('source-secret')
      expect((error as Error).message).not.toContain('127.0.0.1')
      expect(steps.slice(-2)).toEqual([expect.stringMatching(/^remove /), 'empty test'])
    })
  }

  it('says so when the copy cannot be deleted, and still empties the test database', async () => {
    const { deps, steps } = fake({
      removeFile: () => {
        throw Object.assign(new Error('busy'), { code: 'EBUSY' })
      },
    })
    await expect(checkBackup(deps, run())).rejects.toThrow(/could not be deleted: delete check-backup-.*\.dump in data\/backups by hand \(EBUSY\)/)
    expect(steps.at(-1)).toBe('empty test')
  })

  it('keeps the first error when emptying fails as well', async () => {
    const { deps } = fake({ fail: 'empty' })
    await expect(checkBackup(deps, run())).rejects.toThrow('the test database could not be emptied (42501)')
  })
})

describe('pgTools', () => {
  const version = (text: string) => () => ({ status: 0, stdout: text, stderr: '' })
  it('needs the folder setting: it never searches for the tools', () => {
    expect(() => pgTools(undefined, version('pg_dump (PostgreSQL) 18.1'))).toThrow(/set ZI_PG_BIN/)
    expect(() => pgTools('', version('pg_dump (PostgreSQL) 18.1'))).toThrow(/set ZI_PG_BIN/)
  })
  it('accepts version 18 only', () => {
    expect(pgTools('C:/pg/bin', version('pg_dump (PostgreSQL) 18.1')).pgDump).toMatch(/pg_dump(\.exe)?$/)
    expect(() => pgTools('C:/pg/bin', version('pg_dump (PostgreSQL) 17.4'))).toThrow(/not version 18/)
    expect(() => pgTools('C:/pg/bin', version('pg_dump (PostgreSQL) 180.0'))).toThrow(/not version 18/)
    expect(() => pgTools('C:/pg/bin', () => ({ status: null, stdout: '', stderr: 'ENOENT' }))).toThrow(/did not run/)
  })
})

describe('the small helpers', () => {
  it('splitPassword keeps a percent-encoded password whole', () => {
    expect(splitPassword(address('u', 'p%40ss', 'localhost/db'))).toEqual({ address: 'postgres://u@localhost/db', password: 'p@ss' })
  })
  it('scrub hides addresses, hosts and passwords', () => {
    const out = scrub(`error at ${SOURCE}: host 127.0.0.1 password source-secret`, [SOURCE, TEST])
    expect(out).not.toMatch(/source-secret|127\.0\.0\.1|postgres:\/\//)
  })
  it('counts four tables, photos from the images table, read-only', () => {
    expect(COUNT_SQL).toMatch(/FROM brands/)
    expect(COUNT_SQL).toMatch(/FROM images\)::int AS photos/)
    expect(COUNT_SQL).not.toMatch(/\b(INSERT|UPDATE|DELETE|DROP|TRUNCATE)\b/i)
  })
  it('empties only the public schema, never the zi_guard marker', () => {
    expect(EMPTY_TEST_SQL).not.toMatch(/zi_guard/)
    expect(CLEAR_FOR_RESTORE_SQL).toBe('DROP SCHEMA IF EXISTS public CASCADE;')
    expect(EMPTY_TEST_SQL).toMatch(/DROP SCHEMA IF EXISTS public CASCADE/)
  })
  it('parseOptions takes only the owner-only switch, once', () => {
    expect(parseOptions([])).toEqual({ ownerPresent: false })
    expect(parseOptions([OWNER_PRESENT_SWITCH])).toEqual({ ownerPresent: true })
    expect(() => parseOptions([OWNER_PRESENT_SWITCH, OWNER_PRESENT_SWITCH])).toThrow(/argument 2/)
    expect(() => parseOptions(['--keep'])).toThrow(/argument 1/)
  })
})
