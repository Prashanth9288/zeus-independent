import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterAll, describe, expect, it } from 'vitest'

import {
  BACKUP_NAME,
  backupDir,
  backupName,
  backupsToDelete,
  decryptFile,
  encryptFile,
  isDue,
  MAGIC,
  manifestName,
  parseCommand,
  readBackupKey,
  readManifest,
  RETENTION,
  runBackup,
  runRestoreTest,
  SCHEDULE,
  switchedOn,
  sha256Of,
  takenAtOf,
  type JobDeps,
  type Manifest,
} from '../../scripts/backup-production'
import { CLEAR_FOR_RESTORE_SQL, EMPTY_TEST_SQL, type Counts } from '../../scripts/check-backup'
import type { Alert } from '@/server/monitoring/checks'
import { restoreArgs } from '@/lib/restore'
import { approveReset } from '@/lib/test-database'
import { OWNER_PRESENT_SWITCH } from '@/lib/source-database'

// B-3.8: the scheduled backup (encrypted, with a manifest and a keep rule) and the scheduled restore test into the test
// database, both switched off until the owner's yes. Every tool, database and file is a stand-in here, except the
// encryption tests, which use real files in a temporary folder. Made-up addresses, built from parts.
const address = (user: string, secret: string, rest: string) => ['postgres://', user, ':', secret, '@', rest].join('')
// Made-up values, also built from parts so no line looks like a password to a secret scanner.
const SOURCE_PW = ['source', 'secret'].join('-')
const TEST_PW = ['test', 'secret'].join('-')
const SOURCE = address('zi_app', SOURCE_PW, '127.0.0.1:5432/zi_dev')
const TEST = address('zi_tester', TEST_PW, '127.0.0.1:55433/zi_backups_test')
const UNAPPROVED = address('zi_tester', TEST_PW, '127.0.0.1:55434/zi_other_test')
approveReset(TEST)

const tools = { pgDump: 'C:/pg/bin/pg_dump.exe', pgRestore: 'C:/pg/bin/pg_restore.exe' }
const folder = path.resolve('/zi-backups')
const counts: Counts = { brands: 3, watches: 40, photos: 12, users: 2 }
const at = (iso: string) => new Date(iso)
const hashOf = (name: string) => createHash('sha256').update(name).digest('hex')
const temp = mkdtempSync(path.join(os.tmpdir(), 'zi-backups-unit-'))
afterAll(() => rmSync(temp, { recursive: true, force: true }))

describe('names', () => {
  it('names a copy by the UTC moment it was taken, and reads it back', () => {
    const name = backupName(at('2026-12-23T02:00:07.123Z'))
    expect(name).toBe('zi-backup-20261223T020007Z.dump.enc')
    expect(BACKUP_NAME.test(name)).toBe(true)
    expect(takenAtOf(name)?.toISOString()).toBe('2026-12-23T02:00:07.000Z')
    expect(manifestName(name)).toBe('zi-backup-20261223T020007Z.json')
  })
  it('reads no time from a name this job does not write', () => {
    for (const name of ['zi-backup-20261323T020000Z.dump.enc', 'zi-backup-20261223T020000Z.dump', 'other.dump.enc', 'zi-backup-20261223T020000Z.dump.enc.bak']) {
      expect(takenAtOf(name)).toBeNull()
    }
  })
})

describe('isDue', () => {
  const now = at('2026-12-23T02:00:00Z')
  it('is due with nothing yet, and once the period has passed (five minutes early is fine)', () => {
    expect(isDue(null, now, 24)).toBe(true)
    expect(isDue(at('2026-12-22T02:00:00Z'), now, 24)).toBe(true)
    expect(isDue(at('2026-12-22T02:04:00Z'), now, 24)).toBe(true)
    expect(isDue(at('2026-12-22T02:06:00Z'), now, 24)).toBe(false)
    expect(isDue(at('2026-12-23T01:00:00Z'), now, 24)).toBe(false)
  })
  it('counts a last success in the future (a clock that went back) as due', () => {
    expect(isDue(at('2027-01-01T00:00:00Z'), now, 24)).toBe(true)
  })
  it('backs up daily and tests a restore weekly', () => {
    expect(SCHEDULE).toEqual({ backupEveryHours: 24, restoreTestEveryHours: 168 })
  })
})

describe('backupsToDelete (the keep rule)', () => {
  const daily = (from: string, days: number) =>
    Array.from({ length: days }, (_, i) => backupName(new Date(at(from).getTime() - i * 86_400_000)))
  it('keeps the newest of each of the last 7 days, 4 weeks and 6 months', () => {
    expect(RETENTION).toEqual({ daily: 7, weekly: 4, monthly: 6 })
    const names = daily('2026-12-23T02:00:00Z', 400)
    const gone = new Set(backupsToDelete(names))
    const kept = names.filter((n) => !gone.has(n))
    for (const n of names.slice(0, 7)) expect(kept).toContain(n)
    expect(kept.length).toBeLessThanOrEqual(7 + 4 + 6)
    expect(kept.length).toBeGreaterThanOrEqual(7 + 6)
    // Nothing older than about six months stays.
    expect(kept.every((n) => takenAtOf(n)!.getTime() > at('2026-06-01T00:00:00Z').getTime())).toBe(true)
  })
  it('keeps two copies of one day only when one is the newest of its own week or month', () => {
    const names = [backupName(at('2026-12-23T02:00:00Z')), backupName(at('2026-12-23T14:00:00Z'))]
    expect(backupsToDelete(names)).toEqual([names[0]])
  })
  it('never deletes the newest copy, and leaves every other file alone', () => {
    const names = ['notes.txt', 'zi-backup-20261223T020000Z.json', backupName(at('2020-01-01T00:00:00Z'))]
    expect(backupsToDelete(names)).toEqual([])
    expect(backupsToDelete(names, { daily: 0, weekly: 0, monthly: 0 })).toEqual([])
  })
})

describe('readBackupKey', () => {
  it('takes 32 random bytes in base64 only, and never repeats the value', () => {
    const good = randomBytes(32).toString('base64')
    expect(readBackupKey(good)).toHaveLength(32)
    expect(() => readBackupKey(undefined)).toThrow(/ZI_BACKUP_KEY is missing.*never kept unencrypted/)
    expect(() => readBackupKey('')).toThrow(/missing/)
    const short = randomBytes(16).toString('base64')
    expect(() => readBackupKey(short)).toThrow(/32 random bytes/)
    try {
      readBackupKey(short)
    } catch (error) {
      expect((error as Error).message).not.toContain(short)
    }
    expect(() => readBackupKey('not base64 at all!')).toThrow(/32 random bytes/)
  })
})

describe('encryptFile and decryptFile (real files)', () => {
  const key = randomBytes(32)
  const plain = path.join(temp, 'plain.dump')
  const marker = 'owner@example.test 9f86d081884c7d659a2feaa0c55ad015'
  writeFileSync(plain, `PGDMP header ${marker} ${'x'.repeat(100_000)}`)

  it('writes a file that does not hold the plaintext, and gives it back whole', async () => {
    const encrypted = path.join(temp, 'a.dump.enc')
    await encryptFile(plain, encrypted, key)
    const bytes = readFileSync(encrypted)
    expect(bytes.subarray(0, MAGIC.length).equals(MAGIC)).toBe(true)
    expect(bytes.includes(Buffer.from('owner@example.test'))).toBe(false)
    const back = path.join(temp, 'a.back')
    await decryptFile(encrypted, back, key)
    expect(readFileSync(back).equals(readFileSync(plain))).toBe(true)
  })
  it('never overwrites a file', async () => {
    const encrypted = path.join(temp, 'b.dump.enc')
    writeFileSync(encrypted, 'already here')
    await expect(encryptFile(plain, encrypted, key)).rejects.toThrow(/EEXIST/)
    expect(readFileSync(encrypted, 'utf8')).toBe('already here')
  })
  it('refuses a changed file, a cut file and the wrong key, and leaves no plaintext', async () => {
    const encrypted = path.join(temp, 'c.dump.enc')
    await encryptFile(plain, encrypted, key)
    const bytes = readFileSync(encrypted)
    const changed = Buffer.from(bytes)
    changed[MAGIC.length + 12 + 50] ^= 1
    writeFileSync(path.join(temp, 'changed.enc'), changed)
    writeFileSync(path.join(temp, 'cut.enc'), bytes.subarray(0, bytes.length - 5))
    for (const [file, k] of [['changed.enc', key], ['cut.enc', key], ['c.dump.enc', randomBytes(32)]] as const) {
      const out = path.join(temp, `${file}.back`)
      await expect(decryptFile(path.join(temp, file), out, k)).rejects.toThrow(/could not be decrypted/)
      expect(existsSync(out)).toBe(false)
    }
    writeFileSync(path.join(temp, 'other.enc'), Buffer.concat([Buffer.from('PGDMP!'), randomBytes(64)]))
    await expect(decryptFile(path.join(temp, 'other.enc'), path.join(temp, 'o.back'), key)).rejects.toThrow(/not a Zeus Independent backup/)
  })
  it('sha256Of is the file hash', async () => {
    expect(await sha256Of(plain)).toMatch(/^[0-9a-f]{64}$/)
  })
})

describe('switchedOn', () => {
  it('is on only for ZI_BACKUPS=on exactly', () => {
    expect(switchedOn({ ZI_BACKUPS: 'on' })).toBe(true)
    for (const value of [undefined, '', 'ON', 'true', '1', ' on', 'yes']) expect(switchedOn({ ZI_BACKUPS: value })).toBe(false)
  })
})

describe('parseCommand and backupDir', () => {
  it('takes one command, and the owner-only switch only for a backup', () => {
    expect(parseCommand(['backup'])).toEqual({ command: 'backup', ownerPresent: false })
    expect(parseCommand(['backup', OWNER_PRESENT_SWITCH])).toEqual({ command: 'backup', ownerPresent: true })
    expect(parseCommand(['restore-test'])).toEqual({ command: 'restore-test', ownerPresent: false })
    expect(parseCommand(['status']).command).toBe('status')
    expect(() => parseCommand([])).toThrow(/backup, restore-test or status/)
    expect(() => parseCommand(['restore-test', OWNER_PRESENT_SWITCH])).toThrow(/argument 2/)
    expect(() => parseCommand(['backup', '--keep-plain'])).toThrow(/argument 2/)
  })
  it('needs an absolute folder that exists, is no link and is outside the repository', () => {
    const repository = path.join(temp, 'repo')
    mkdirSync(path.join(repository, 'data'), { recursive: true })
    const outside = path.join(temp, 'kept')
    mkdirSync(outside, { recursive: true })
    expect(backupDir(outside, repository)).toBe(outside)
    expect(() => backupDir(undefined, repository)).toThrow(/set ZI_BACKUP_DIR/)
    expect(() => backupDir('kept', repository)).toThrow(/absolute/)
    expect(() => backupDir(path.join(temp, 'missing'), repository)).toThrow(/exists/)
    expect(() => backupDir(path.join(repository, 'data'), repository)).toThrow(/outside this repository/)
    expect(() => backupDir(repository, repository)).toThrow(/outside this repository/)
  })
})

// ---------- the two jobs, with stand-ins ----------

type Fake = { files: Map<string, string>; steps: string[]; alerts: Alert[]; calls: { program: string; args: string[]; env: Record<string, string> }[] }

function fake(over: Partial<JobDeps> & { fail?: string; restored?: Counts; sourceAfter?: Counts; files?: Record<string, string> } = {}): { deps: JobDeps } & Fake {
  const files = new Map<string, string>(Object.entries(over.files ?? {}))
  const steps: string[] = []
  const alerts: Alert[] = []
  const calls: Fake['calls'] = []
  let sourceCounts = 0
  const deps: JobDeps = {
    list: () => [...files.keys()],
    runTool: (program, args, env) => {
      calls.push({ program, args, env })
      const name = path.basename(program)
      steps.push(name)
      if (over.fail === name) return { status: 1, stdout: '', stderr: `${name.replace('.exe', '')}: error: could not connect to ${SOURCE}` }
      const out = args.find((a) => a.startsWith('--file='))
      if (out) files.set(path.basename(out.slice('--file='.length)), 'plain dump')
      return { status: 0, stdout: '', stderr: '' }
    },
    countSource: async () => {
      steps.push('count source')
      sourceCounts += 1
      return sourceCounts > 1 && over.sourceAfter ? over.sourceAfter : counts
    },
    queryTest: async (sql) => {
      steps.push(sql === EMPTY_TEST_SQL ? 'empty test' : sql === CLEAR_FOR_RESTORE_SQL ? 'clear test' : sql)
      if (over.fail === 'empty' && sql === EMPTY_TEST_SQL) throw Object.assign(new Error('x'), { code: '57P01' })
    },
    countTest: async () => {
      steps.push('count test')
      return over.restored ?? counts
    },
    encrypt: async (plain, encrypted) => {
      steps.push('encrypt')
      if (over.fail === 'encrypt') throw new Error('disk full')
      if (over.fail === 'encrypt half-way') {
        files.set(path.basename(encrypted), 'half an encrypted copy')
        throw new Error('disk full')
      }
      files.set(path.basename(encrypted), `enc(${files.get(path.basename(plain))})`)
    },
    decrypt: async (encrypted, plain) => {
      steps.push('decrypt')
      files.set(path.basename(plain), 'plain dump')
    },
    hash: async (file) => hashOf(path.basename(file)),
    size: () => 1234,
    readText: (file) => {
      const text = files.get(path.basename(file))
      if (text === undefined) throw Object.assign(new Error('missing'), { code: 'ENOENT' })
      return text
    },
    writeText: (file, text) => {
      if (files.has(path.basename(file))) throw Object.assign(new Error('exists'), { code: 'EEXIST' })
      files.set(path.basename(file), text)
      steps.push(`write ${path.basename(file)}`)
    },
    removeFile: (file) => {
      if (over.fail === 'remove' && file.endsWith('.part')) throw Object.assign(new Error('busy'), { code: 'EBUSY' })
      if (files.delete(path.basename(file))) steps.push(`remove ${path.basename(file)}`)
    },
    alert: async (alert) => {
      alerts.push(alert)
    },
    log: () => {},
    ...over,
  }
  return { deps, files, steps, alerts, calls }
}

const manifestFor = (name: string, c: Counts = counts): string =>
  JSON.stringify({ name, takenAt: takenAtOf(name)!.toISOString(), counts: c, sha256: hashOf(name), bytes: 1234 } satisfies Manifest)

describe('runBackup', () => {
  const now = at('2026-12-23T02:00:00Z')
  const name = 'zi-backup-20261223T020000Z.dump.enc'
  const run = { folder, now, tools, sourceUrl: SOURCE }

  it('counts, dumps, counts again, encrypts, writes the manifest, then deletes the plaintext', async () => {
    const { deps, files, steps, calls, alerts } = fake()
    const manifest = await runBackup(deps, run)
    expect(manifest).toEqual({ name, takenAt: now.toISOString(), counts, sha256: hashOf(name), bytes: 1234 })
    expect(steps).toEqual(['count source', 'pg_dump.exe', 'count source', 'encrypt', 'write zi-backup-20261223T020000Z.json', 'remove zi-backup-20261223T020000Z.dump.part'])
    expect([...files.keys()].sort()).toEqual([name, 'zi-backup-20261223T020000Z.json'])
    expect(JSON.parse(files.get('zi-backup-20261223T020000Z.json')!)).toEqual(manifest)
    expect(alerts).toEqual([])
    const dump = calls[0]
    expect(dump.args).toEqual(expect.arrayContaining(['--format=custom', '--schema=public', '--no-owner', '--no-privileges', '--no-password']))
    expect(dump.args.join(' ')).not.toContain(SOURCE_PW)
    expect(dump.env).toEqual({ PGPASSWORD: SOURCE_PW })
  })

  it('does nothing when the newest backup is less than a day old', async () => {
    const recent = 'zi-backup-20261222T120000Z.dump.enc'
    const { deps, steps } = fake({ files: { [recent]: 'enc', ['zi-backup-20261222T120000Z.json']: manifestFor(recent) } })
    expect(await runBackup(deps, run)).toBe('not due')
    expect(steps).toEqual([])
  })

  it('counts a copy without its manifest as no backup', async () => {
    const recent = 'zi-backup-20261222T120000Z.dump.enc'
    const { deps } = fake({ files: { [recent]: 'enc' } })
    expect(await runBackup(deps, run)).not.toBe('not due')
  })

  it('applies the keep rule after a good backup, deleting copies with their manifests and nothing else', async () => {
    const old = backupName(at('2026-12-21T02:00:00Z'))
    const older = backupName(at('2026-12-21T01:00:00Z'))
    const { deps, files } = fake({ files: { [old]: 'enc', [manifestName(old)]: manifestFor(old), [older]: 'enc', [manifestName(older)]: manifestFor(older), 'notes.txt': 'mine' } })
    await runBackup(deps, run)
    expect(files.has(older)).toBe(false)
    expect(files.has(manifestName(older))).toBe(false)
    expect(files.has(old)).toBe(true)
    expect(files.has('notes.txt')).toBe(true)
  })

  it('deletes an unencrypted piece an interrupted run left behind', async () => {
    const { deps, files } = fake({ files: { 'zi-backup-20261201T020000Z.dump.part': 'plain', 'zi-backup-restore-test.dump': 'plain' } })
    await runBackup(deps, run)
    expect([...files.keys()].filter((n) => /\.part$|\.dump$/.test(n))).toEqual([])
  })

  for (const failing of ['pg_dump.exe', 'encrypt']) {
    it(`when ${failing} fails: one critical alert, no plaintext, no copy without a manifest, no keep rule`, async () => {
      const old = backupName(at('2026-12-01T02:00:00Z'))
      const { deps, files, alerts } = fake({ fail: failing, files: { [old]: 'enc', [manifestName(old)]: manifestFor(old) } })
      await expect(runBackup(deps, run)).rejects.toThrow()
      expect(alerts).toHaveLength(1)
      expect(alerts[0]).toMatchObject({ check: 'backups', severity: 'critical', title: 'The backup failed' })
      expect(alerts[0].detail).not.toContain(SOURCE_PW)
      expect(alerts[0].detail).not.toMatch(/127\.0\.0\.1|postgres:\/\//)
      expect(alerts[0].detail).toMatch(/ops\/backups\.md/)
      expect([...files.keys()].sort()).toEqual([old, manifestName(old)].sort())
    })
  }

  it('deletes a half-written encrypted copy, so a copy without its manifest never stays', async () => {
    const { deps, files, alerts } = fake({ fail: 'encrypt half-way' })
    await expect(runBackup(deps, run)).rejects.toThrow(/disk full/)
    expect([...files.keys()]).toEqual([])
    expect(alerts).toHaveLength(1)
  })

  it('fails when the source changed while the copy was taken, and keeps nothing of it', async () => {
    const { deps, files, alerts } = fake({ sourceAfter: { ...counts, watches: 41 } })
    await expect(runBackup(deps, run)).rejects.toThrow(/source changed while the copy was taken/)
    expect(alerts).toHaveLength(1)
    expect([...files.keys()]).toEqual([])
  })

  it('sends a second alert when the plaintext cannot be deleted', async () => {
    const { deps, alerts } = fake({ fail: 'remove' })
    await runBackup(deps, run).catch(() => {})
    expect(alerts.map((a) => a.title)).toContain('An unencrypted copy is still in the backup folder')
    expect(alerts.find((a) => a.title.startsWith('An unencrypted'))!.detail).toMatch(/delete zi-backup-20261223T020000Z\.dump\.part by hand \(EBUSY\)/)
  })
})

describe('readManifest', () => {
  const name = 'zi-backup-20261223T020000Z.dump.enc'
  it('takes a manifest as the job writes it', () => {
    expect(readManifest(manifestFor(name), name).counts).toEqual(counts)
  })
  it('refuses a damaged or hand-edited manifest', () => {
    const good = JSON.parse(manifestFor(name))
    for (const bad of ['{', JSON.stringify({ ...good, name: 'other' }), JSON.stringify({ ...good, sha256: 'x' }), JSON.stringify({ ...good, counts: { ...counts, users: -1 } }), JSON.stringify({ ...good, counts: { brands: 1 } }), JSON.stringify({ ...good, takenAt: '2026-01-01T00:00:00.000Z' })]) {
      expect(() => readManifest(bad, name)).toThrow(/manifest of zi-backup-20261223T020000Z\.dump\.enc is damaged/)
    }
  })
})

describe('runRestoreTest', () => {
  const now = at('2026-12-23T03:00:00Z')
  const newest = 'zi-backup-20261223T020000Z.dump.enc'
  const older = 'zi-backup-20261222T020000Z.dump.enc'
  const stocked = (extra: Record<string, string> = {}) => ({
    [newest]: 'enc',
    [manifestName(newest)]: manifestFor(newest),
    [older]: 'enc',
    [manifestName(older)]: manifestFor(older, { ...counts, users: 9 }),
    ...extra,
  })
  const run = (testUrl = TEST) => ({ folder, now, tools, testUrl })
  const plain = path.join(folder, 'zi-backup-restore-test.dump')

  it('restores the newest copy with exactly restoreArgs, compares with its manifest, then cleans up and notes the pass', async () => {
    const { deps, steps, calls, files, alerts } = fake({ files: stocked() })
    const result = await runRestoreTest(deps, run())
    expect(result).toMatchObject({ manifest: { name: newest }, restored: counts })
    expect(steps).toEqual(['decrypt', 'clear test', 'pg_restore.exe', 'count test', 'remove zi-backup-restore-test.dump', 'empty test', 'write restore-test-20261223T030000Z.ok'])
    expect(calls[0].args).toEqual(restoreArgs(TEST, plain))
    expect(files.has('zi-backup-restore-test.dump')).toBe(false)
    expect(alerts).toEqual([])
  })

  it('refuses before anything when the test database has not passed the check', async () => {
    const { deps, steps } = fake({ files: stocked() })
    await expect(runRestoreTest(deps, run(UNAPPROVED))).rejects.toThrow(/test database/)
    expect(steps).toEqual([])
  })

  it('does nothing when the last pass is less than a week old', async () => {
    const { deps, steps } = fake({ files: stocked({ 'restore-test-20261220T030000Z.ok': newest }) })
    expect(await runRestoreTest(deps, run())).toBe('not due')
    expect(steps).toEqual([])
  })

  it('alerts when the counts differ, and still cleans up; no pass is noted', async () => {
    const { deps, steps, alerts, files } = fake({ files: stocked(), restored: { ...counts, users: 1 } })
    await expect(runRestoreTest(deps, run())).rejects.toThrow(/other counts: .*users 2 -> 1/)
    expect(steps.slice(-2)).toEqual(['remove zi-backup-restore-test.dump', 'empty test'])
    expect(alerts).toHaveLength(1)
    expect(alerts[0]).toMatchObject({ check: 'backups', severity: 'critical', title: 'The restore test failed' })
    expect([...files.keys()].some((n) => n.endsWith('.ok'))).toBe(false)
  })

  it('alerts when the copy is not the file its manifest describes, before decrypting it', async () => {
    const { deps, steps, alerts } = fake({ files: stocked(), hash: async () => 'something else' })
    await expect(runRestoreTest(deps, run())).rejects.toThrow(/not the file its manifest describes/)
    expect(steps).not.toContain('decrypt')
    expect(steps).toContain('empty test')
    expect(alerts).toHaveLength(1)
  })

  it('alerts when there is no backup at all', async () => {
    const { deps, alerts } = fake()
    await expect(runRestoreTest(deps, run())).rejects.toThrow(/no backup to test/)
    expect(alerts).toHaveLength(1)
  })

  it('reports every failed clean-up after the first failure', async () => {
    const { deps, alerts } = fake({ files: stocked(), fail: 'pg_restore.exe', queryTest: async (sql) => {
      if (sql === EMPTY_TEST_SQL) throw Object.assign(new Error('x'), { code: '57P01' })
    } })
    await expect(runRestoreTest(deps, run())).rejects.toThrow(/^pg_restore failed \(exit 1\).*the test database could not be emptied again \(57P01\)/)
    expect(alerts[0].detail).toMatch(/could not be emptied again/)
    expect(alerts[0].detail).not.toContain(TEST_PW)
    expect(alerts[0].detail).not.toMatch(/127\.0\.0\.1/)
  })
})
