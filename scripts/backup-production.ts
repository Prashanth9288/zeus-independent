/**
 * B-3.8 (guide: "Automatic backups"), code part: the scheduled backup of the database and the scheduled restore test.
 *
 *   pnpm tsx scripts/backup-production.ts backup         take an encrypted copy when one is due, then apply the keep rule
 *   pnpm tsx scripts/backup-production.ts restore-test   restore the newest copy into the test database when due, compare
 *   pnpm tsx scripts/backup-production.ts status         say when each last ran and whether it is due (reads files only)
 *
 * Switched off: unless ZI_BACKUPS=on, `backup` and `restore-test` do nothing and say so. The real schedule (B-3.3's row in
 * ops/schedules.md), the place the copies are kept and any paid backup add-on wait for the owner (AP-10, AP-28); a run
 * on the real database waits for AP-6. Until then this runs only against databases on this computer (the source check
 * of src/lib/source-database.ts, owner-only switch for any other host) and keeps the copies in ZI_BACKUP_DIR, a folder
 * on this computer outside the repository.
 *
 * Every copy is encrypted (AES-256-GCM, key ZI_BACKUP_KEY: 32 random bytes in base64) because it holds password
 * hashes; the unencrypted dump exists only while it is encrypted or restored, and is deleted on every path a run
 * controls, a stop signal included (a hard kill or a power cut leaves it, and the next run of either job on this
 * computer takes over the dead run's lock and deletes it).
 * Each backup has a manifest (<name>.json) with its four counts and the SHA-256 of the encrypted file. One run at a
 * time holds the folder (zi-backup.lock). Any failure, a mismatch included, sends one critical alert through
 * sendAlert() (src/server/monitoring/notify.ts, B-3.4) and exits 1; an alert carries only messages this script wrote
 * and, for anything else, its error code (a driver message can quote a host or a login).
 * See ops/backups.md.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import {
  closeSync,
  createReadStream,
  createWriteStream,
  existsSync,
  lstatSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { hostname } from 'node:os'
import path from 'node:path'
import { finished, pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'

import type { Alert } from '../src/server/monitoring/checks'
import { OWNER_PRESENT_SWITCH } from '../src/lib/source-database'
import { restoreArgs } from '../src/lib/restore'
import {
  CLEAR_FOR_RESTORE_SQL,
  COUNT_SQL,
  EMPTY_TEST_SQL,
  TABLES,
  childEnv,
  pgTools,
  splitPassword,
  toolMessage,
  type Counts,
  type ToolResult,
} from './check-backup'

// ---------- names, schedule and the keep rule (pure) ----------

/** zi-backup-20261223T020000Z.dump.enc: the moment the copy was taken, in UTC. */
export const BACKUP_NAME = /^zi-backup-(\d{8}T\d{6}Z)\.dump\.enc$/

export function backupName(takenAt: Date): string {
  return `zi-backup-${takenAt.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')}.dump.enc`
}

export function takenAtOf(name: string): Date | null {
  const stamp = BACKUP_NAME.exec(name)?.[1]
  if (!stamp) return null
  const iso = `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}T${stamp.slice(9, 11)}:${stamp.slice(11, 13)}:${stamp.slice(13, 15)}Z`
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) || backupName(date) !== name ? null : date
}

export const manifestName = (backup: string) => backup.replace(/\.dump\.enc$/, '.json')

/** One backup a day, one restore test a week. The trigger and its time are B-3.3's row in ops/schedules.md. */
export const SCHEDULE = { backupEveryHours: 24, restoreTestEveryHours: 24 * 7 } as const

/**
 * Due when nothing has run yet or the last success is at least `everyHours` old (with five minutes of slack, so a
 * trigger that fires a little early still runs). A last success in the future (a clock that went back) counts as due.
 */
export function isDue(lastSuccess: Date | null, now: Date, everyHours: number): boolean {
  if (!lastSuccess || lastSuccess.getTime() > now.getTime()) return true
  return now.getTime() - lastSuccess.getTime() >= everyHours * 3_600_000 - 5 * 60_000
}

export type Retention = { daily: number; weekly: number; monthly: number }
/** Kept: the newest copy of each of the last 7 days, 4 weeks and 6 months that have one. */
export const RETENTION: Retention = { daily: 7, weekly: 4, monthly: 6 }

const isoWeek = (d: Date) => {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
  const day = t.getUTCDay() || 7
  t.setUTCDate(t.getUTCDate() + 4 - day)
  const yearStart = Date.UTC(t.getUTCFullYear(), 0, 1)
  return `${t.getUTCFullYear()}-W${Math.ceil(((t.getTime() - yearStart) / 86_400_000 + 1) / 7)}`
}

/**
 * The copies the keep rule lets go. Only names this job writes count; anything else in the folder is left alone. The
 * newest copy is always kept, so the rule can never delete the last one.
 */
export function backupsToDelete(names: readonly string[], policy: Retention = RETENTION): string[] {
  const backups = names
    .map((name) => ({ name, at: takenAtOf(name) }))
    .filter((b): b is { name: string; at: Date } => b.at !== null)
    .sort((a, b) => b.at.getTime() - a.at.getTime())
  const keep = new Set<string>()
  const keepNewestPer = (bucket: (d: Date) => string, count: number) => {
    const seen = new Set<string>()
    for (const b of backups) {
      const key = bucket(b.at)
      if (seen.has(key)) continue
      if (seen.size >= count) break
      seen.add(key)
      keep.add(b.name)
    }
  }
  keepNewestPer((d) => d.toISOString().slice(0, 10), policy.daily)
  keepNewestPer(isoWeek, policy.weekly)
  keepNewestPer((d) => d.toISOString().slice(0, 7), policy.monthly)
  if (backups[0]) keep.add(backups[0].name)
  return backups.filter((b) => !keep.has(b.name)).map((b) => b.name)
}

// ---------- messages ----------

/** A message this script wrote itself: it names no address, host, login, path or row, so an alert may carry it. */
export class JobError extends Error {}

const codeOf = (error: unknown) => (error as { code?: string } | null)?.code ?? 'error'

/**
 * What an alert or the console may show of an error: a message this script wrote, or a refusal from the checks it
 * uses; of anything else (a driver or file-system message, which can quote a host, a login or a path) only its code.
 */
export function shownMessage(error: unknown): string {
  if (error instanceof JobError) return error.message
  if (error instanceof Error && /^(refused:|Refusing to restore)/.test(error.message)) return error.message
  return `failed (${codeOf(error)})`
}

/** Runs one step; a failure that is not the script's own message is reported by the step's name and code only. */
async function step<T>(what: string, run: () => T | Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    throw error instanceof JobError ? error : new JobError(`${what} failed (${codeOf(error)})`)
  }
}

// ---------- encryption (files only) ----------

/** An encrypted copy: MAGIC, a 12-byte IV, the AES-256-GCM ciphertext, the 16-byte tag. */
export const MAGIC = Buffer.from('ZIBK1\n')
const IV_BYTES = 12
const TAG_BYTES = 16
/** An encrypted copy is exactly this much longer than its plaintext. */
export const ENCRYPTION_OVERHEAD = MAGIC.length + IV_BYTES + TAG_BYTES

/** ZI_BACKUP_KEY: 32 random bytes written in base64. Messages never repeat it. */
export function readBackupKey(value: string | undefined): Buffer {
  if (!value) throw new Error('refused: ZI_BACKUP_KEY is missing; a copy holds password hashes and is never kept unencrypted')
  const key = Buffer.from(value.trim(), 'base64')
  if (key.length !== 32 || key.toString('base64') !== value.trim()) throw new Error('refused: ZI_BACKUP_KEY must be 32 random bytes written in base64')
  return key
}

export async function encryptFile(plain: string, encrypted: string, key: Buffer): Promise<void> {
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const out = createWriteStream(encrypted, { flags: 'wx', mode: 0o600 })
  out.write(Buffer.concat([MAGIC, iv]))
  await pipeline(createReadStream(plain), cipher, out, { end: false })
  // finished() rejects when the last write or the close fails (a full disk), so a cut copy never counts as written.
  out.end(cipher.getAuthTag())
  await finished(out)
}

/** Decrypts and checks the tag; a changed or cut file, or the wrong key, fails and leaves no plaintext behind. */
export async function decryptFile(encrypted: string, plain: string, key: Buffer): Promise<void> {
  const size = statSync(encrypted).size
  const head = MAGIC.length + IV_BYTES
  if (size <= head + TAG_BYTES) throw new JobError('the copy is too short to be a backup')
  const fd = openSync(encrypted, 'r')
  const header = Buffer.alloc(head)
  const tag = Buffer.alloc(TAG_BYTES)
  try {
    readSync(fd, header, 0, head, 0)
    readSync(fd, tag, 0, TAG_BYTES, size - TAG_BYTES)
  } finally {
    closeSync(fd)
  }
  if (!header.subarray(0, MAGIC.length).equals(MAGIC)) throw new JobError('the copy is not a Zeus Independent backup')
  const decipher = createDecipheriv('aes-256-gcm', key, header.subarray(MAGIC.length))
  decipher.setAuthTag(tag)
  try {
    await pipeline(createReadStream(encrypted, { start: head, end: size - TAG_BYTES - 1 }), decipher, createWriteStream(plain, { flags: 'wx', mode: 0o600 }))
  } catch {
    rmSync(plain, { force: true })
    throw new JobError('the copy could not be decrypted: wrong key, or the file was changed or cut short')
  }
}

export async function sha256Of(file: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

// ---------- the two jobs ----------

export type Manifest = { name: string; takenAt: string; counts: Counts; sha256: string; bytes: number }

export type JobDeps = {
  /** Files in the backup folder (names only). */
  list: () => string[]
  runTool: (program: string, args: string[], env: Record<string, string>) => ToolResult
  countSource: () => Promise<Counts>
  /** Statements on the test database, which has passed the test-database check. */
  queryTest: (sql: string) => Promise<void>
  countTest: () => Promise<Counts>
  encrypt: (plain: string, encrypted: string) => Promise<void>
  decrypt: (encrypted: string, plain: string) => Promise<void>
  hash: (file: string) => Promise<string>
  size: (file: string) => number
  /** Gives a finished file its name (same folder). */
  rename: (from: string, to: string) => void
  readText: (file: string) => string
  /** Writes a new file; never overwrites one. */
  writeText: (file: string, text: string) => void
  removeFile: (file: string) => void
  alert: (alert: Alert) => Promise<void>
  log: (line: string) => void
}

export type JobRun = { folder: string; now: Date; tools: { pgDump: string; pgRestore: string } }

const PART = /^zi-backup-.*\.dump(\.part|\.enc\.part)?$/
const RESTORE_PLAIN = 'zi-backup-restore-test.dump'

/** Unencrypted pieces an interrupted run left behind; only one run holds the folder (takeLock), so none is in use. */
function removeLeftovers(deps: Pick<JobDeps, 'list' | 'removeFile'>, folder: string): void {
  for (const old of deps.list().filter((n) => PART.test(n))) {
    try {
      deps.removeFile(path.join(folder, old))
    } catch (error) {
      throw new JobError(`an unencrypted copy is still in the backup folder: delete ${old} by hand (${codeOf(error)})`)
    }
  }
}

/** A manifest as this job writes it; anything else is refused (a hand-edited or damaged manifest proves nothing). */
export function readManifest(text: string, name: string): Manifest {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new JobError(`the manifest of ${name} is damaged`)
  }
  const m = value as Partial<Manifest>
  const counts = m.counts as Partial<Counts> | undefined
  const ok =
    m.name === name &&
    typeof m.takenAt === 'string' &&
    takenAtOf(name)?.toISOString() === m.takenAt &&
    typeof m.sha256 === 'string' &&
    /^[0-9a-f]{64}$/.test(m.sha256) &&
    typeof m.bytes === 'number' &&
    !!counts &&
    TABLES.every((t) => Number.isInteger(counts[t]) && counts[t]! >= 0)
  if (!ok) throw new JobError(`the manifest of ${name} is damaged`)
  return { name, takenAt: m.takenAt!, counts: Object.fromEntries(TABLES.map((t) => [t, counts![t]!])) as Counts, sha256: m.sha256!, bytes: m.bytes! }
}

/** The newest backup that has its manifest, and when the last restore test passed. Reads names and manifests only. */
export function backupState(deps: Pick<JobDeps, 'list' | 'readText'>, folder: string): { newest: Manifest | null; lastRestoreTest: Date | null } {
  const names = deps.list()
  const newestName = names
    .filter((n) => takenAtOf(n) !== null && names.includes(manifestName(n)))
    .sort()
    .at(-1)
  const newest = newestName ? readManifest(deps.readText(path.join(folder, manifestName(newestName))), newestName) : null
  const tests = names.map((n) => /^restore-test-(\d{8}T\d{6}Z)\.ok$/.exec(n)?.[1]).filter((s): s is string => !!s).sort()
  const last = tests.at(-1)
  const lastRestoreTest = last ? takenAtOf(`zi-backup-${last}.dump.enc`) : null
  return { newest, lastRestoreTest }
}

/** Errors whose alert has been sent, so the command never sends a second one for the same failure. */
export const ALERTED = new WeakSet<Error>()

/** The one alert of a failed job: what failed, as shownMessage() allows, and where the steps to take are. */
export function failureAlert(job: string, error: unknown): Alert {
  return { check: 'backups', severity: 'critical', title: `The ${job} failed`, detail: `${shownMessage(error)}. What to do: ops/backups.md` }
}

/** Every failure ends here: one critical alert (sendAlert never throws), then the error goes on. */
async function failed(deps: Pick<JobDeps, 'alert'>, job: string, error: unknown): Promise<never> {
  const thrown = error instanceof Error ? error : new JobError(shownMessage(error))
  if (!ALERTED.has(thrown)) {
    await deps.alert(failureAlert(job, thrown))
    ALERTED.add(thrown)
  }
  throw thrown
}

const joined = (failure: unknown, cleanup: string[]) =>
  new JobError([...(failure ? [shownMessage(failure)] : []), ...cleanup].join('; and '))

export async function runBackup(deps: JobDeps, run: JobRun & { sourceUrl: string }): Promise<'not due' | Manifest> {
  try {
    removeLeftovers(deps, run.folder)
  } catch (error) {
    return await failed(deps, 'backup', error)
  }
  const { newest } = backupState(deps, run.folder)
  if (!isDue(newest ? new Date(newest.takenAt) : null, run.now, SCHEDULE.backupEveryHours)) {
    deps.log(`A backup is not due yet (last ${newest!.takenAt}).`)
    return 'not due'
  }
  const name = backupName(run.now)
  const plain = path.join(run.folder, name.replace(/\.enc$/, '.part'))
  const encrypted = path.join(run.folder, name)
  // Encrypted into a .part file first: a copy gets its name only when it is whole, so a cut one is never named as one.
  const encrypting = `${encrypted}.part`
  let failure: unknown = null
  let manifest: Manifest | null = null
  try {
    const counts = await step('counting the source', () => deps.countSource())
    const { address, password } = splitPassword(run.sourceUrl)
    const result = deps.runTool(
      run.tools.pgDump,
      ['--format=custom', '--schema=public', '--no-owner', '--no-privileges', '--no-password', `--file=${plain}`, `--dbname=${address}`],
      { PGPASSWORD: password },
    )
    if (result.status !== 0) {
      // The tool's own words go to the log only: even trimmed, a FATAL or a file line can name a login or a path.
      deps.log(toolMessage(result.stderr, [run.sourceUrl]))
      throw new JobError(`pg_dump failed (exit ${result.status})`)
    }
    const after = await step('counting the source again', () => deps.countSource())
    if (TABLES.some((t) => after[t] !== counts[t])) throw new JobError('the source changed while the copy was taken; the next run takes it again')
    await step('encrypting the copy', () => deps.encrypt(plain, encrypting))
    const bytes = await step('measuring the copy', () => deps.size(encrypting))
    const expected = (await step('measuring the plaintext', () => deps.size(plain))) + ENCRYPTION_OVERHEAD
    if (bytes !== expected) throw new JobError(`the encrypted copy has the wrong size (${bytes} bytes, ${expected} expected): it was cut short`)
    const sha256 = await step('hashing the copy', () => deps.hash(encrypting))
    await step('naming the copy', () => deps.rename(encrypting, encrypted))
    const written: Manifest = { name, takenAt: run.now.toISOString(), counts, sha256, bytes }
    await step('writing the manifest', () => deps.writeText(path.join(run.folder, manifestName(name)), `${JSON.stringify(written, null, 2)}\n`))
    manifest = written
    deps.log(`Took ${name}: ${TABLES.map((t) => `${t} ${counts[t]}`).join(', ')}.`)
    // The keep rule runs only after a good backup, only on copies that have their manifest, and never on this one.
    const names = deps.list()
    for (const old of backupsToDelete(names.filter((n) => names.includes(manifestName(n)))).filter((n) => n !== name)) {
      await step('the keep rule', () => {
        deps.removeFile(path.join(run.folder, old))
        deps.removeFile(path.join(run.folder, manifestName(old)))
      })
      deps.log(`Let go ${old} (keep rule).`)
    }
  } catch (error) {
    failure = error
  }
  const cleanup: string[] = []
  // A copy whose manifest was not written whole must not count as a backup, nor lie in the folder; nor its manifest.
  if (failure && !manifest) {
    for (const file of [encrypting, encrypted, path.join(run.folder, manifestName(name))]) {
      try {
        deps.removeFile(file)
      } catch (error) {
        cleanup.push(`delete ${path.basename(file)} in the backup folder by hand (${codeOf(error)})`)
      }
    }
  }
  // Always: the plaintext goes. If it cannot, the run fails, so the owner hears of it in the one alert.
  try {
    deps.removeFile(plain)
  } catch (error) {
    cleanup.push(`delete ${path.basename(plain)} in the backup folder by hand (${codeOf(error)}): it is not encrypted`)
  }
  if (failure || cleanup.length > 0) return await failed(deps, 'backup', joined(failure, cleanup))
  return manifest!
}

export async function runRestoreTest(deps: JobDeps, run: JobRun & { testUrl: string }): Promise<'not due' | { manifest: Manifest; restored: Counts }> {
  // Before anything: the test database must have passed the check (restoreArgs throws otherwise).
  const plain = path.join(run.folder, RESTORE_PLAIN)
  const restore = restoreArgs(run.testUrl, plain)
  try {
    removeLeftovers(deps, run.folder)
  } catch (error) {
    return await failed(deps, 'restore test', error)
  }
  const { newest, lastRestoreTest } = backupState(deps, run.folder)
  if (!isDue(lastRestoreTest, run.now, SCHEDULE.restoreTestEveryHours)) {
    deps.log(`A restore test is not due yet (last ${lastRestoreTest!.toISOString()}).`)
    return 'not due'
  }
  let failure: unknown = null
  let restored: Counts | null = null
  try {
    if (!newest) throw new JobError('there is no backup to test')
    const encrypted = path.join(run.folder, newest.name)
    if ((await step('hashing the copy', () => deps.hash(encrypted))) !== newest.sha256) throw new JobError(`${newest.name} is not the file its manifest describes`)
    await step('decrypting the copy', () => deps.decrypt(encrypted, plain))
    await step('emptying the test database', () => deps.queryTest(CLEAR_FOR_RESTORE_SQL))
    const result = deps.runTool(run.tools.pgRestore, restore.args, restore.env)
    if (result.status !== 0) {
      deps.log(toolMessage(result.stderr, [run.testUrl]))
      throw new JobError(`pg_restore failed (exit ${result.status})`)
    }
    restored = await step('counting the restored copy', () => deps.countTest())
    if (TABLES.some((t) => restored![t] !== newest.counts[t])) {
      throw new JobError(`the restored copy of ${newest.name} has other counts: ${TABLES.map((t) => `${t} ${newest.counts[t]} -> ${restored![t]}`).join(', ')}`)
    }
  } catch (error) {
    failure = error
  }
  // Always: the plaintext goes, and the test database is emptied again.
  const cleanup: string[] = []
  try {
    deps.removeFile(plain)
  } catch (error) {
    cleanup.push(`delete ${path.basename(plain)} in the backup folder by hand (${codeOf(error)})`)
  }
  try {
    await deps.queryTest(EMPTY_TEST_SQL)
  } catch (error) {
    cleanup.push(`the test database could not be emptied again (${codeOf(error)}): it may still hold the restored rows`)
  }
  if (failure || cleanup.length > 0) return await failed(deps, 'restore test', joined(failure, cleanup))
  const stamp = backupName(run.now).replace(/^zi-backup-/, '').replace(/\.dump\.enc$/, '')
  deps.writeText(path.join(run.folder, `restore-test-${stamp}.ok`), `${newest!.name}\n`)
  deps.log(`Restored ${newest!.name} into the test database: all four counts match.`)
  return { manifest: newest!, restored: restored! }
}

// ---------- the command ----------

export type Command = 'backup' | 'restore-test' | 'status'

/** The switch: the two jobs run only with ZI_BACKUPS=on exactly (AP-10, AP-28). */
export function switchedOn(env: Record<string, string | undefined>): boolean {
  return env.ZI_BACKUPS === 'on'
}

export function parseCommand(args: readonly string[]): { command: Command; ownerPresent: boolean } {
  const [command, ...rest] = args
  if (command !== 'backup' && command !== 'restore-test' && command !== 'status') {
    throw new Error('refused: say backup, restore-test or status')
  }
  let ownerPresent = false
  rest.forEach((arg, i) => {
    if (arg === OWNER_PRESENT_SWITCH && !ownerPresent && command === 'backup') ownerPresent = true
    else throw new Error(`refused: argument ${i + 2} is unknown or repeated`)
  })
  return { command, ownerPresent }
}

/**
 * ZI_BACKUP_DIR: the folder the encrypted copies are kept in. An absolute path to a folder that exists, is not a link
 * and is not inside this repository (a copy must never come near git). The owner's chosen place is held (AP-10, AP-28).
 */
export function backupDir(value: string | undefined, repository: string): string {
  if (!value) throw new Error('refused: set ZI_BACKUP_DIR to the folder the encrypted copies are kept in (ops/backups.md)')
  if (!path.isAbsolute(value)) throw new Error('refused: ZI_BACKUP_DIR must be an absolute path')
  const folder = path.resolve(value)
  const info = lstatSync(folder, { throwIfNoEntry: false })
  if (!info || !info.isDirectory()) throw new Error('refused: ZI_BACKUP_DIR must be a folder that exists, and not a link')
  // Real paths, so a link or junction higher up the path cannot lead into the repository.
  const real = realpathSync.native(folder)
  const inside = path.relative(realpathSync.native(path.resolve(repository)), real)
  if (inside === '' || (!inside.startsWith('..') && !path.isAbsolute(inside))) throw new Error('refused: ZI_BACKUP_DIR must be outside this repository')
  // Nor inside any other git checkout, such as the main folder that holds this worktree.
  for (let dir = real; ; dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, '.git'))) throw new Error('refused: ZI_BACKUP_DIR must not be inside a git checkout')
    if (path.dirname(dir) === dir) break
  }
  return folder
}

const LOCK = 'zi-backup.lock'

type LockNote = { pid: number; host: string; since: string }

const processAlive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return codeOf(error) !== 'ESRCH'
  }
}

/**
 * One run at a time holds the backup folder; a second run is refused (and alerts) until the first lets go. A lock left
 * by a run on this computer that no longer exists (a killed run) is taken over, so the next run still deletes the
 * unencrypted leftovers; a lock from another computer, or one that cannot be read, is never taken over.
 */
export function takeLock(folder: string, now: Date, check: { alive: (pid: number) => boolean } = { alive: processAlive }): () => void {
  const file = path.join(folder, LOCK)
  const note: LockNote = { pid: process.pid, host: hostname(), since: now.toISOString() }
  const take = () => writeFileSync(file, `${JSON.stringify(note)}\n`, { flag: 'wx', mode: 0o600 })
  try {
    take()
  } catch (error) {
    if (codeOf(error) !== 'EEXIST') throw new JobError(`the lock could not be taken (${codeOf(error)})`)
    let held: Partial<LockNote> = {}
    try {
      held = JSON.parse(readFileSync(file, 'utf8')) as Partial<LockNote>
    } catch {
      held = {}
    }
    const stale = held.host === note.host && Number.isInteger(held.pid) && !check.alive(held.pid!)
    if (!stale) {
      throw new JobError(`another backup run is going (since ${held.since ?? 'unknown'}); if none is, delete ${LOCK} in the backup folder (ops/backups.md)`)
    }
    rmSync(file, { force: true })
    try {
      take()
    } catch (again) {
      throw new JobError(`the lock could not be taken (${codeOf(again)})`)
    }
  }
  return () => rmSync(file, { force: true })
}

/**
 * Between a stop signal and the end: the handler runs once; from then on the job's own alerts are dropped (the
 * handler sends the one alert), and the end of the run waits for the handler, whose exit(130) wins.
 */
export function signalGuard(handler: (signal: string) => Promise<void>, alert: (a: Alert) => Promise<void>) {
  let ending: Promise<void> | null = null
  const stopped = () => {
    if (ending) throw new JobError('stopped by a signal')
  }
  return {
    /** The job's own steps that start work stop once a signal came, so nothing new is left behind while it ends. */
    wrap: <D extends JobDeps>(deps: D): D => ({
      ...deps,
      runTool: (program, args, env) => (stopped(), deps.runTool(program, args, env)),
      encrypt: async (plain, encrypted) => (stopped(), deps.encrypt(plain, encrypted)),
      decrypt: async (encrypted, plain) => (stopped(), deps.decrypt(encrypted, plain)),
      queryTest: async (sql) => (stopped(), deps.queryTest(sql)),
      countSource: async () => (stopped(), deps.countSource()),
      countTest: async () => (stopped(), deps.countTest()),
    }),
    onSignal: (signal: string) => {
      ending ??= handler(signal)
    },
    jobAlert: async (a: Alert) => {
      if (!ending) await alert(a)
    },
    settle: async () => {
      if (ending) await ending
    },
  }
}

export type InterruptDeps = {
  job: string
  plaintext: () => string[]
  removeFile: (file: string) => void
  emptyTest: () => Promise<unknown>
  release: () => void
  alert: (alert: Alert) => Promise<void>
  log: (line: string) => void
  exit: (code: number) => void
}

/**
 * Ctrl-C, a closed window or a stop from the host: the plaintext goes, the test database is emptied (the restore
 * test), one critical alert says what was left, the lock is let go and the run ends with 130. A second signal changes
 * nothing. (While pg_dump or pg_restore runs, the signal is handled when the tool has stopped.)
 */
export function interruptHandler(deps: InterruptDeps): (signal: string) => Promise<void> {
  let stopping = false
  return async (signal) => {
    if (stopping) return
    stopping = true
    deps.log(`interrupted (${signal}): deleting the plaintext and emptying the test database`)
    const left: string[] = []
    let files: string[] = []
    try {
      files = deps.plaintext()
    } catch (error) {
      left.push(`the backup folder could not be read (${codeOf(error)}): delete any *.part or zi-backup-restore-test.dump file in it by hand`)
    }
    for (const file of files) {
      try {
        deps.removeFile(file)
      } catch (error) {
        left.push(`delete ${path.basename(file)} in the backup folder by hand (${codeOf(error)})`)
      }
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        deps.emptyTest(),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(Object.assign(new Error('timeout'), { code: 'timeout' })), 10_000)
        }),
      ])
    } catch (error) {
      left.push(`the test database could not be emptied (${codeOf(error)}): it may still hold the restored rows`)
    } finally {
      clearTimeout(timer)
    }
    await deps.alert({
      check: 'backups',
      severity: 'critical',
      title: `The ${deps.job} was interrupted`,
      detail: `stopped by ${signal}${left.length > 0 ? `; ${left.join('; and ')}` : '; nothing was left behind'}. What to do: ops/backups.md`,
    })
    try {
      deps.release()
    } catch {
      deps.log(`delete ${LOCK} in the backup folder by hand`)
    }
    deps.exit(130)
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  const { command } = parseCommand(args)
  await import('dotenv/config')
  const testDb = await import('../src/lib/test-database')
  const { sourceDatabaseProblems } = await import('../src/lib/source-database')
  const { sendAlert } = await import('../src/server/monitoring/notify')
  const env = process.env
  // A leftover PG* variable could fill a gap in an address and point it elsewhere.
  testDb.dropPostgresClientSettings(env)
  const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

  if (command === 'status') {
    const folder = backupDir(env.ZI_BACKUP_DIR, repository)
    const { newest, lastRestoreTest } = backupState({ list: () => readdirSync(folder), readText: (file) => readFileSync(file, 'utf8') }, folder)
    const now = new Date()
    console.log(`Backups are ${switchedOn(env) ? 'switched on' : 'switched off (ZI_BACKUPS is not on)'}.`)
    console.log(`Newest backup: ${newest ? `${newest.name}, taken ${newest.takenAt}` : 'none'}; a backup is ${isDue(newest ? new Date(newest.takenAt) : null, now, SCHEDULE.backupEveryHours) ? 'due' : 'not due'}.`)
    console.log(`Last restore test: ${lastRestoreTest?.toISOString() ?? 'none'}; a restore test is ${isDue(lastRestoreTest, now, SCHEDULE.restoreTestEveryHours) ? 'due' : 'not due'}.`)
    return
  }
  if (!switchedOn(env)) {
    console.log(`Backups are switched off (ZI_BACKUPS is not on): the ${command} did nothing. See ops/backups.md.`)
    return
  }
  // Until B-3.3 wires the job on the host (AP-28), alerts go to the log line monitoring_alert (contract C7).
  const alert = (a: Alert) => sendAlert(a)
  const job = command === 'backup' ? 'backup' : 'restore test'
  try {
    await runCommand(command, args, env, repository, alert, testDb, sourceDatabaseProblems)
  } catch (error) {
    // A failure before or around the job (a setting, a connection) alerts too; the job's own failures already did.
    await failed({ alert }, job, error)
  }
}

async function runCommand(
  command: 'backup' | 'restore-test',
  args: string[],
  env: NodeJS.ProcessEnv,
  repository: string,
  alert: (a: Alert) => Promise<void>,
  testDb: typeof import('../src/lib/test-database'),
  sourceDatabaseProblems: typeof import('../src/lib/source-database').sourceDatabaseProblems,
): Promise<void> {
  const runTool: JobDeps['runTool'] = (program, toolArgs, extra) => {
    // Only what the tool needs (childEnv); a tool that waits for a password stops after 30 minutes.
    const result = spawnSync(program, toolArgs, { env: childEnv(env, extra) as NodeJS.ProcessEnv, encoding: 'utf8', windowsHide: true, timeout: 30 * 60_000 })
    const why = result.error ? `${path.basename(program, '.exe')}: error: ${(result.error as { code?: string }).code ?? 'did not run'}` : ''
    return { status: result.status, stdout: result.stdout ?? '', stderr: why || (result.stderr ?? '') }
  }
  // Before anything: the key (no copy is ever kept unencrypted), the folder and the tools.
  const key = readBackupKey(env.ZI_BACKUP_KEY)
  const folder = backupDir(env.ZI_BACKUP_DIR, repository)
  const tools = pgTools(env.ZI_PG_BIN, runTool)
  const release = takeLock(folder, new Date())
  let emptyTest: () => Promise<unknown> = async () => {}
  const onSignal = interruptHandler({
    job: command === 'backup' ? 'backup' : 'restore test',
    plaintext: () => readdirSync(folder).filter((n) => PART.test(n)).map((n) => path.join(folder, n)),
    removeFile: (file) => {
      rmSync(file, { force: true })
      if (existsSync(file)) throw Object.assign(new Error('still there'), { code: 'EBUSY' })
    },
    emptyTest: () => emptyTest(),
    release,
    alert,
    log: console.error,
    exit: (code) => process.exit(code),
  })
  const guard = signalGuard(onSignal, alert)
  const signals = ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP'] as const
  const listener = (signal: NodeJS.Signals) => guard.onSignal(signal)
  for (const signal of signals) process.on(signal, listener)
  try {
    await runJob()
  } finally {
    // After a signal the handler finishes (and ends the run with 130) before this run can end any other way.
    await guard.settle()
    for (const signal of signals) process.off(signal, listener)
    release()
  }

  async function runJob(): Promise<void> {
  const files = {
    list: () => readdirSync(folder),
    readText: (file: string) => readFileSync(file, 'utf8'),
  }

  const { default: pg } = await import('pg')
  const connect = async (url: string, readOnly: boolean) => {
    const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 10_000, ...(readOnly ? { options: '-c default_transaction_read_only=on' } : {}) })
    // A dropped connection is reported by its code only: the driver's own message can quote the host.
    client.on('error', (error: Error & { code?: string }) => console.error(`connection lost (${error.code ?? 'error'})`))
    await client.connect()
    return client
  }
  const count = async (client: InstanceType<typeof pg.Client>) => (await client.query<Counts>(COUNT_SQL)).rows[0]
  const base = {
    ...files,
    runTool,
    encrypt: (plain: string, encrypted: string) => encryptFile(plain, encrypted, key),
    decrypt: (encrypted: string, plain: string) => decryptFile(encrypted, plain, key),
    hash: sha256Of,
    size: (file: string) => statSync(file).size,
    rename: (from: string, to: string) => renameSync(from, to),
    writeText: (file: string, text: string) => writeFileSync(file, text, { flag: 'wx', mode: 0o600 }),
    removeFile: (file: string) => {
      rmSync(file, { force: true })
      if (existsSync(file)) throw Object.assign(new Error('still there'), { code: 'EBUSY' })
    },
    alert: guard.jobAlert,
    log: console.log,
  }

  if (command === 'backup') {
    const problems = sourceDatabaseProblems(env.DATABASE_URL, args.slice(1))
    if (problems.length > 0) throw new Error(`refused: ${problems.join('; ')}`)
    let source: InstanceType<typeof pg.Client> | undefined
    try {
      source = await connect(env.DATABASE_URL!, true)
      const src = source
      await runBackup(
        guard.wrap({
          ...base,
          countSource: async () => {
            await src.query('BEGIN TRANSACTION READ ONLY')
            try {
              return await count(src)
            } finally {
              await src.query('ROLLBACK').catch(() => {})
            }
          },
          queryTest: async () => {
            throw new Error('the backup never touches the test database')
          },
          countTest: async () => {
            throw new Error('the backup never touches the test database')
          },
        }),
        { folder, now: new Date(), tools, sourceUrl: env.DATABASE_URL! },
      )
    } finally {
      await source?.end().catch(() => {})
    }
    return
  }

  // restore-test: the test database passes the same checks the tests make before they erase anything.
  const { DATABASE_URL, DATABASE_URL_TEST, ZI_TEST_DB_NAME } = env
  const problems = testDb.testTargetProblems({ DATABASE_URL, DATABASE_URL_TEST, ZI_TEST_DB_NAME })
  if (problems.length > 0) throw new Error(`refused: ${problems.join('; ')}`)
  const test = await connect(DATABASE_URL_TEST!, false)
  try {
    const { rows } = await test.query<import('../src/lib/test-database').LiveTarget>(testDb.LIVE_TARGET_SQL)
    const live = rows.length === 1 ? testDb.liveTargetProblems(rows[0], { database: ZI_TEST_DB_NAME!, mainUser: testDb.loginOf(DATABASE_URL!) }) : ['the live check got no answer']
    if (live.length > 0) throw new Error(`refused: ${live.join('; ')}`)
    testDb.approveReset(DATABASE_URL_TEST!)
    emptyTest = () => test.query(EMPTY_TEST_SQL)
    await runRestoreTest(
      guard.wrap({
        ...base,
        countSource: async () => {
          throw new Error('the restore test never reads the source')
        },
        queryTest: async (sql) => {
          await test.query(sql)
        },
        countTest: () => count(test),
      }),
      { folder, now: new Date(), tools, testUrl: DATABASE_URL_TEST! },
    )
  } finally {
    await test.end().catch(() => {})
  }
  }
}

const runDirectly = process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/backup-production.ts')
if (runDirectly) {
  main().then(
    () => process.exit(0),
    (error: unknown) => {
      console.error(shownMessage(error))
      process.exit(1)
    },
  )
}
