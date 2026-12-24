import { existsSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  backupFolder,
  checkBackup,
  childEnv,
  interruptHandler,
  COUNT_SQL,
  CLEAR_FOR_RESTORE_SQL,
  EMPTY_TEST_SQL,
  parseOptions,
  pgTools,
  renderCounts,
  scrub,
  splitPassword,
  toolMessage,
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
// Made-up values, also built from parts so no line looks like a password to a secret scanner.
const SOURCE_PW = ['source', 'secret'].join('-')
const TEST_PW = ['test', 'secret'].join('-')
const SOURCE = address('zi_app', SOURCE_PW, '127.0.0.1:5432/zi_dev')
const TEST = address('zi_tester', TEST_PW, '127.0.0.1:55433/zi_check_test')
const UNAPPROVED = address('zi_tester', TEST_PW, '127.0.0.1:55434/zi_other_test')
approveReset(TEST)

const tools = { pgDump: 'C:/pg/bin/pg_dump.exe', pgRestore: 'C:/pg/bin/pg_restore.exe' }
const folder = path.resolve('/zi-root/data/backups')
const now = new Date('2026-12-23T10:00:00.000Z')
const counts: Counts = { brands: 3, watches: 40, photos: 12, users: 2 }

function fake(over: Partial<Deps> & { fail?: string; restored?: Counts; sourceAfter?: Counts } = {}) {
  const steps: string[] = []
  const calls: { program: string; args: string[]; env: Record<string, string> }[] = []
  const deps: Deps = {
    runTool: (program, args, env) => {
      calls.push({ program, args, env })
      const name = path.basename(program)
      steps.push(name)
      if (over.fail === name) return { status: 1, stdout: '', stderr: `${name.replace('.exe', '')}: error: could not connect to ${SOURCE} password ${SOURCE_PW}` }
      return { status: 0, stdout: '', stderr: '' }
    },
    listCopies: () => {
      steps.push('list copies')
      return []
    },
    countSource: async () => {
      steps.push('count source')
      return over.sourceAfter && steps.filter((s) => s === 'count source').length > 1 ? over.sourceAfter : counts
    },
    queryTest: async (sql) => {
      steps.push(sql === EMPTY_TEST_SQL ? 'empty test' : sql === CLEAR_FOR_RESTORE_SQL ? 'clear test' : sql)
      if (over.fail === 'empty' && sql === CLEAR_FOR_RESTORE_SQL) throw Object.assign(new Error('x'), { code: '42501' })
      if (over.fail === 'empty again' && sql === EMPTY_TEST_SQL) throw Object.assign(new Error('x'), { code: '57P01' })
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
      'list copies',
      'count source',
      'pg_dump.exe',
      'count source',
      'clear test',
      'pg_restore.exe',
      'count test',
      `remove ${path.basename(file)}`,
      'empty test',
    ])
    expect(calls[1].args).toEqual(restoreArgs(TEST, file).args)
  })

  it('gives pg_restore the test address without its password; the password goes in PGPASSWORD only', async () => {
    const { deps, calls } = fake()
    await checkBackup(deps, run())
    const restore = calls[1]
    expect(restore.args.join(' ')).not.toContain(TEST_PW)
    expect(restore.args).toContain('--no-password')
    expect(restore.args.find((a) => a.startsWith('--dbname='))).toBe('--dbname=postgres://zi_tester@127.0.0.1:55433/zi_check_test')
    expect(restore.env).toEqual({ PGPASSWORD: TEST_PW })
  })

  it('gives pg_dump the source address without its password; the password goes in PGPASSWORD only', async () => {
    const { deps, calls } = fake()
    await checkBackup(deps, run())
    const dump = calls[0]
    expect(dump.args.join(' ')).not.toContain(SOURCE_PW)
    expect(dump.args).toContain('--format=custom')
    expect(dump.args).toContain('--schema=public')
    expect(dump.args).toContain('--no-password')
    expect(dump.args.find((a) => a.startsWith('--dbname='))).toBe('--dbname=postgres://zi_app@127.0.0.1:5432/zi_dev')
    expect(dump.env).toEqual({ PGPASSWORD: SOURCE_PW })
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
      expect((error as Error).message).not.toContain(SOURCE_PW)
      expect((error as Error).message).not.toContain('127.0.0.1')
      expect((error as Error).message).toMatch(/error: could not connect to <(hidden|value|address)> password <hidden>/)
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

  it('names the clear before the restore by its code when it fails', async () => {
    const { deps } = fake({ fail: 'empty' })
    await expect(checkBackup(deps, run())).rejects.toThrow('the test database could not be emptied (42501)')
  })

  it('keeps the first error and still reports every failed clean-up after it', async () => {
    const { deps } = fake({
      fail: 'empty again',
      runTool: (program) => (path.basename(program) === 'pg_restore.exe' ? { status: 1, stdout: '', stderr: 'pg_restore: error: x' } : { status: 0, stdout: '', stderr: '' }),
      removeFile: () => {
        throw Object.assign(new Error('busy'), { code: 'EBUSY' })
      },
    })
    const message = ((await checkBackup(deps, run()).catch((e: Error) => e)) as Error).message
    expect(message).toMatch(/^pg_restore failed \(exit 1\)/)
    expect(message).toMatch(/delete check-backup-.*\.dump in data\/backups by hand \(EBUSY\)/)
    expect(message).toMatch(/the test database could not be emptied again \(57P01\): it may still hold the restored rows/)
  })

  it('deletes a copy left by an earlier, interrupted run first', async () => {
    const old = path.join(folder, 'check-backup-old.dump')
    const { deps, steps } = fake({ listCopies: () => [old] })
    await checkBackup(deps, run())
    expect(steps.slice(0, 3)).toEqual(['remove check-backup-old.dump', 'count source', 'pg_dump.exe'])
  })

  it('refuses before the copy when a leftover copy cannot be deleted', async () => {
    const { deps, steps } = fake({
      listCopies: () => [path.join(folder, 'check-backup-old.dump')],
      removeFile: () => {
        throw Object.assign(new Error('busy'), { code: 'EBUSY' })
      },
    })
    await expect(checkBackup(deps, run())).rejects.toThrow(/delete check-backup-old\.dump in data\/backups by hand \(EBUSY\)/)
    expect(steps).not.toContain('pg_dump.exe')
  })

  it('fails when the source changed while the copy was taken, and still cleans up', async () => {
    const { deps, steps } = fake({ sourceAfter: { ...counts, watches: 41 } })
    await expect(checkBackup(deps, run())).rejects.toThrow(/source changed while the copy was taken/)
    expect(steps).not.toContain('pg_restore.exe')
    expect(steps.slice(-2)).toEqual([expect.stringMatching(/^remove /), 'empty test'])
  })

  it('names a failed count by its step and code only', async () => {
    const { deps } = fake({
      countSource: async () => {
        throw Object.assign(new Error('terminating connection at 127.0.0.1'), { code: '57P01' })
      },
    })
    const message = ((await checkBackup(deps, run()).catch((e: Error) => e)) as Error).message
    expect(message).toMatch(/^counting the source failed \(57P01\)/)
    expect(message).not.toContain('127.0.0.1')
  })
})

describe('toolMessage', () => {
  it('hides the quoted values of a FATAL line too (a refused login names the user)', () => {
    const shown = toolMessage('pg_dump: error: connection to server at "db.local" failed: FATAL:  password authentication failed for user "zi_hidden_login"', [])
    expect(shown).not.toContain('zi_hidden_login')
    expect(shown).toMatch(/FATAL: {2}password authentication failed for user "<value>"/)
  })
  it('keeps only the error lines: never a row, a command or a context line', () => {
    const stderr = [
      'pg_restore: error: COPY failed for table "users": ERROR:  invalid input syntax',
      'CONTEXT:  COPY users, line 1: "7\towner@example.test\t9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08"',
      'pg_restore: detail: Command was: COPY public.users (id, email) FROM stdin;',
      'DETAIL:  Key (email)=(owner@example.test) already exists.',
    ].join('\n')
    const out = toolMessage(stderr, [SOURCE, TEST])
    expect(out).toContain('pg_restore: error: COPY failed for table "users"')
    expect(out).not.toMatch(/CONTEXT|Command was|DETAIL|example\.test|9f86d0/)
  })
  it('hides an address, an e-mail, a long hash and every IP address in an error line', () => {
    const out = toolMessage(
      `pg_dump: error: connection to server at "localhost" (::1), port 5432 failed; also 10.1.2.3 and [fe80::1] for a@b.test with ${'ab'.repeat(20)} at ${SOURCE}`,
      [SOURCE, TEST],
    )
    expect(out).not.toMatch(/::1|10\.1\.2\.3|fe80|a@b\.test|abab|postgres:\/\//)
    expect(out).not.toContain(SOURCE_PW)
  })
  it('hides every quoted value after ERROR:, also a short one, and keeps the table name', () => {
    const out = toolMessage('pg_restore: error: COPY failed for table "users": ERROR:  invalid input syntax for type integer: "+44 7700 900123"', [SOURCE])
    expect(out).not.toMatch(/7700/)
    expect(out).toContain('COPY failed for table "users"')
    expect(toolMessage(`pg_restore: error: could not execute query: ERROR:  value 'Ann Smith' is wrong (x=Ann)`, [SOURCE])).not.toMatch(/Ann/)
  })
  it('says so when the tool wrote no error line', () => {
    expect(toolMessage('CONTEXT: COPY users, line 1: row', [SOURCE])).toMatch(/no error line/)
  })
})

describe('interruptHandler', () => {
  function setup(over: { removeFails?: boolean; emptyFails?: boolean } = {}) {
    const steps: string[] = []
    const lines: string[] = []
    let release: () => void = () => {}
    const handler = interruptHandler({
      copies: () => [path.join(folder, 'check-backup-a.dump')],
      removeFile: (file) => {
        steps.push(`remove ${path.basename(file)}`)
        if (over.removeFails) throw Object.assign(new Error('busy'), { code: 'EBUSY' })
      },
      emptyTest: async () => {
        steps.push('empty test')
        if (over.emptyFails) throw new Error('down')
      },
      log: (line) => lines.push(line),
      exit: (code) => {
        steps.push(`exit ${code}`)
        release()
      },
    })
    const exited = new Promise<void>((resolve) => (release = resolve))
    return { handler, steps, lines, exited }
  }
  it('deletes the copy, empties the test database, then ends with 130; a second Ctrl-C changes nothing', async () => {
    const { handler, steps, exited } = setup()
    handler('SIGINT')
    handler('SIGINT')
    await exited
    expect(steps).toEqual(['remove check-backup-a.dump', 'empty test', 'exit 130'])
  })
  it('still empties the test database when the copy cannot be deleted, and says how to delete it by hand', async () => {
    const { handler, steps, lines, exited } = setup({ removeFails: true })
    handler('SIGTERM')
    await exited
    expect(steps).toEqual(['remove check-backup-a.dump', 'empty test', 'exit 130'])
    expect(lines.join('\n')).toMatch(/delete check-backup-a\.dump in data\/backups by hand \(EBUSY\)/)
  })
  it('says what to run when the test database cannot be emptied', async () => {
    const { handler, lines, exited } = setup({ emptyFails: true })
    handler('SIGHUP')
    await exited
    expect(lines.join('\n')).toMatch(/may still hold the restored rows.*run this script again or pnpm test:int/)
  })
})

describe('childEnv', () => {
  it('gives a tool only what it needs: no PG* setting, no address, no secret', () => {
    const env = childEnv(
      { PATH: 'C:/bin', SystemRoot: 'C:/Windows', TEMP: 'C:/t', PGHOST: 'far', PGPASSFILE: 'x', DATABASE_URL: SOURCE, PAYLOAD_SECRET: 's', RESEND_API_KEY: 'k' },
      { PGPASSWORD: SOURCE_PW },
    )
    expect(env).toEqual({ PATH: 'C:/bin', SystemRoot: 'C:/Windows', TEMP: 'C:/t', PGPASSWORD: SOURCE_PW })
  })
})

describe('backupFolder', () => {
  it('makes data/backups inside the given folder', () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'zi-bf-'))
    try {
      expect(backupFolder(root)).toBe(path.join(root, 'data', 'backups'))
      expect(existsSync(path.join(root, 'data', 'backups'))).toBe(true)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
  it('refuses a linked data folder before it makes anything at the far end', () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'zi-bf-'))
    const far = mkdtempSync(path.join(os.tmpdir(), 'zi-bf-far-'))
    try {
      symlinkSync(far, path.join(root, 'data'), 'junction')
      expect(() => backupFolder(root)).toThrow(/data is a link/)
      expect(existsSync(path.join(far, 'backups'))).toBe(false)
    } finally {
      rmSync(root, { recursive: true, force: true })
      rmSync(far, { recursive: true, force: true })
    }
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
    expect(splitPassword(address('u', ['p', 'ss'].join('%40'), 'localhost/db'))).toEqual({ address: 'postgres://u@localhost/db', password: ['p', 'ss'].join('@') })
  })
  it('scrub hides addresses, hosts and passwords', () => {
    const out = scrub(`error at ${SOURCE}: host 127.0.0.1 password ${SOURCE_PW}`, [SOURCE, TEST])
    expect(out).not.toContain(SOURCE_PW)
    expect(out).not.toMatch(/127\.0\.0\.1|postgres:\/\//)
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
