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
 * hashes; the unencrypted dump exists only while it is encrypted or restored, and is deleted on every path. Each
 * backup has a manifest (<name>.json) with its four counts and the SHA-256 of the encrypted file. Any failure, a
 * mismatch included, sends one critical alert through sendAlert() (src/server/monitoring/notify.ts, B-3.4) and exits 1.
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
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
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

// ---------- encryption (files only) ----------

/** An encrypted copy: MAGIC, a 12-byte IV, the AES-256-GCM ciphertext, the 16-byte tag. */
export const MAGIC = Buffer.from('ZIBK1\n')
const IV_BYTES = 12
const TAG_BYTES = 16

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
  await new Promise<void>((resolve, reject) => {
    out.on('error', reject)
    out.end(cipher.getAuthTag(), () => resolve())
  })
}

/** Decrypts and checks the tag; a changed or cut file, or the wrong key, fails and leaves no plaintext behind. */
export async function decryptFile(encrypted: string, plain: string, key: Buffer): Promise<void> {
  const size = statSync(encrypted).size
  const head = MAGIC.length + IV_BYTES
  if (size <= head + TAG_BYTES) throw new Error('the copy is too short to be a backup')
  const fd = openSync(encrypted, 'r')
  const header = Buffer.alloc(head)
  const tag = Buffer.alloc(TAG_BYTES)
  try {
    readSync(fd, header, 0, head, 0)
    readSync(fd, tag, 0, TAG_BYTES, size - TAG_BYTES)
  } finally {
    closeSync(fd)
  }
  if (!header.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('the copy is not a Zeus Independent backup')
  const decipher = createDecipheriv('aes-256-gcm', key, header.subarray(MAGIC.length))
  decipher.setAuthTag(tag)
  try {
    await pipeline(createReadStream(encrypted, { start: head, end: size - TAG_BYTES - 1 }), decipher, createWriteStream(plain, { flags: 'wx', mode: 0o600 }))
  } catch {
    rmSync(plain, { force: true })
    throw new Error('the copy could not be decrypted: wrong key, or the file was changed or cut short')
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
  readText: (file: string) => string
  /** Writes a new file; never overwrites one. */
  writeText: (file: string, text: string) => void
  removeFile: (file: string) => void
  alert: (alert: Alert) => Promise<void>
  log: (line: string) => void
}

export type JobRun = { folder: string; now: Date; tools: { pgDump: string; pgRestore: string } }

const codeOf = (error: unknown) => (error as { code?: string }).code ?? 'error'
const PART = /^zi-backup-.*\.dump(\.part)?$/

/** A manifest as this job writes it; anything else is refused (a hand-edited or damaged manifest proves nothing). */
export function readManifest(text: string, name: string): Manifest {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new Error(`the manifest of ${name} is damaged`)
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
  if (!ok) throw new Error(`the manifest of ${name} is damaged`)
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

/** Every failure ends here: one critical alert (sendAlert never throws), then the error goes on. */
async function failed(deps: Pick<JobDeps, 'alert'>, job: string, error: unknown): Promise<never> {
  const thrown = error instanceof Error ? error : new Error(`failed (${codeOf(error)})`)
  if (!ALERTED.has(thrown)) {
    await deps.alert({ check: 'backups', severity: 'critical', title: `The ${job} failed`, detail: `${thrown.message}. What to do: ops/backups.md` })
    ALERTED.add(thrown)
  }
  throw thrown
}

export async function runBackup(deps: JobDeps, run: JobRun & { sourceUrl: string }): Promise<'not due' | Manifest> {
  const { newest } = backupState(deps, run.folder)
  if (!isDue(newest ? new Date(newest.takenAt) : null, run.now, SCHEDULE.backupEveryHours)) {
    deps.log(`A backup is not due yet (last ${newest!.takenAt}).`)
    return 'not due'
  }
  const name = backupName(run.now)
  const plain = path.join(run.folder, name.replace(/\.enc$/, '.part'))
  const encrypted = path.join(run.folder, name)
  try {
    // Unencrypted pieces an interrupted run left behind go first.
    for (const old of deps.list().filter((n) => PART.test(n))) deps.removeFile(path.join(run.folder, old))
    const counts = await deps.countSource()
    const { address, password } = splitPassword(run.sourceUrl)
    const result = deps.runTool(
      run.tools.pgDump,
      ['--format=custom', '--schema=public', '--no-owner', '--no-privileges', '--no-password', `--file=${plain}`, `--dbname=${address}`],
      { PGPASSWORD: password },
    )
    if (result.status !== 0) throw new Error(`pg_dump failed (exit ${result.status}): ${toolMessage(result.stderr, [run.sourceUrl])}`)
    const after = await deps.countSource()
    if (TABLES.some((t) => after[t] !== counts[t])) throw new Error('the source changed while the copy was taken; the next run takes it again')
    await deps.encrypt(plain, encrypted)
    const manifest: Manifest = { name, takenAt: run.now.toISOString(), counts, sha256: await deps.hash(encrypted), bytes: deps.size(encrypted) }
    deps.writeText(path.join(run.folder, manifestName(name)), `${JSON.stringify(manifest, null, 2)}\n`)
    deps.log(`Took ${name}: ${TABLES.map((t) => `${t} ${counts[t]}`).join(', ')}.`)
    // The keep rule runs only after a good backup, and only on this job's own names.
    for (const old of backupsToDelete(deps.list())) {
      deps.removeFile(path.join(run.folder, old))
      deps.removeFile(path.join(run.folder, manifestName(old)))
      deps.log(`Let go ${old} (keep rule).`)
    }
    return manifest
  } catch (error) {
    // A half-written encrypted copy without its manifest must not count as a backup, nor lie in the folder.
    let leftover = ''
    if (!deps.list().includes(manifestName(name))) {
      try {
        deps.removeFile(encrypted)
      } catch (removeError) {
        leftover = `; and delete ${name} by hand (${codeOf(removeError)})`
      }
    }
    const message = error instanceof Error ? error.message : `failed (${codeOf(error)})`
    return await failed(deps, 'backup', new Error(`${message}${leftover}`))
  } finally {
    try {
      deps.removeFile(plain)
    } catch (error) {
      await deps.alert({ check: 'backups', severity: 'critical', title: 'An unencrypted copy is still in the backup folder', detail: `delete ${path.basename(plain)} by hand (${codeOf(error)}). What to do: ops/backups.md` })
    }
  }
}

export async function runRestoreTest(deps: JobDeps, run: JobRun & { testUrl: string }): Promise<'not due' | { manifest: Manifest; restored: Counts }> {
  // Before anything: the test database must have passed the check (restoreArgs throws otherwise).
  const plain = path.join(run.folder, `zi-backup-restore-test.dump`)
  const restore = restoreArgs(run.testUrl, plain)
  const { newest, lastRestoreTest } = backupState(deps, run.folder)
  if (!isDue(lastRestoreTest, run.now, SCHEDULE.restoreTestEveryHours)) {
    deps.log(`A restore test is not due yet (last ${lastRestoreTest!.toISOString()}).`)
    return 'not due'
  }
  let failure: unknown = null
  let restored: Counts | null = null
  try {
    if (!newest) throw new Error('there is no backup to test')
    const encrypted = path.join(run.folder, newest.name)
    if ((await deps.hash(encrypted)) !== newest.sha256) throw new Error(`${newest.name} is not the file its manifest describes`)
    deps.removeFile(plain)
    await deps.decrypt(encrypted, plain)
    await deps.queryTest(CLEAR_FOR_RESTORE_SQL)
    const result = deps.runTool(run.tools.pgRestore, restore, {})
    if (result.status !== 0) throw new Error(`pg_restore failed (exit ${result.status}): ${toolMessage(result.stderr, [run.testUrl])}`)
    restored = await deps.countTest()
    if (TABLES.some((t) => restored![t] !== newest.counts[t])) {
      throw new Error(`the restored copy of ${newest.name} has other counts: ${TABLES.map((t) => `${t} ${newest.counts[t]} -> ${restored![t]}`).join(', ')}`)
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
  if (failure || cleanup.length > 0) {
    const first = failure instanceof Error ? failure.message : failure ? `failed (${codeOf(failure)})` : null
    return await failed(deps, 'restore test', new Error([...(first ? [first] : []), ...cleanup].join('; and ')))
  }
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
  const inside = path.relative(path.resolve(repository), folder)
  if (inside === '' || (!inside.startsWith('..') && !path.isAbsolute(inside))) throw new Error('refused: ZI_BACKUP_DIR must be outside this repository')
  return folder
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
    writeText: (file: string, text: string) => writeFileSync(file, text, { flag: 'wx', mode: 0o600 }),
    removeFile: (file: string) => {
      rmSync(file, { force: true })
      if (existsSync(file)) throw Object.assign(new Error('still there'), { code: 'EBUSY' })
    },
    alert,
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
        {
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
        },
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
    await runRestoreTest(
      {
        ...base,
        countSource: async () => {
          throw new Error('the restore test never reads the source')
        },
        queryTest: async (sql) => {
          await test.query(sql)
        },
        countTest: () => count(test),
      },
      { folder, now: new Date(), tools, testUrl: DATABASE_URL_TEST! },
    )
  } finally {
    await test.end().catch(() => {})
  }
}

const runDirectly = process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/backup-production.ts')
if (runDirectly) {
  main().then(
    () => process.exit(0),
    (error: unknown) => {
      const message = error instanceof Error && /^(refused:|Refusing to restore|pg_dump|pg_restore|the |there is|zi-backup)/.test(error.message) ? error.message : `failed (${(error as { code?: string }).code ?? 'error'})`
      console.error(message)
      process.exit(1)
    },
  )
}
