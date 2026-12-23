/**
 * B-1.14 (plan v2 Task 14, guide slice 14.7): proof that a copy of the database can be restored.
 *
 *   pnpm tsx scripts/check-backup.ts            (ZI_PG_BIN names the PostgreSQL 18 client tools folder)
 *
 * 1. Counts brands, watches, photos and users in DATABASE_URL (read-only).
 * 2. Takes a pg_dump -Fc copy of its public schema into data/backups/ (git-ignored: the copy holds password hashes).
 * 3. Drops the test database's public schema (DATABASE_URL_TEST, after the same checks the tests make) and restores the
 *    copy into it with exactly restoreArgs (src/lib/restore.ts, B-1.10); the copy creates the schema again.
 * 4. Counts again in the test database and compares.
 * 5. Always, even after a failure: deletes the copy and empties the test database again.
 *
 * DATABASE_URL may only be a database on this computer. The run against the real database is a real-database step
 * (AP-6): Person B with the owner present, who types the owner-only switch of src/lib/source-database.ts. The copy is
 * never put in the shared folder. Messages never repeat an address or a password.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, rmSync } from 'node:fs'
import path from 'node:path'

import { restoreArgs } from '../src/lib/restore'
import { OWNER_PRESENT_SWITCH } from '../src/lib/source-database'

export const TABLES = ['brands', 'watches', 'photos', 'users'] as const
export type Counts = Record<(typeof TABLES)[number], number>

/** The four counts the proof compares (photos live in the images table). Read-only. */
export const COUNT_SQL = `SELECT (SELECT count(*) FROM brands)::int AS brands, (SELECT count(*) FROM watches)::int AS watches,
  (SELECT count(*) FROM images)::int AS photos, (SELECT count(*) FROM users)::int AS users`

/** What Payload's own reset does to the test database (drizzle dropDatabase): its public schema, nothing else. */
export const EMPTY_TEST_SQL = 'DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;'

/** Before the restore: the copy of the public schema creates the schema itself, so it must not exist yet. */
export const CLEAR_FOR_RESTORE_SQL = 'DROP SCHEMA IF EXISTS public CASCADE;'

export const BACKUPS = 'data/backups'

export type ToolResult = { status: number | null; stdout: string; stderr: string }
export type Deps = {
  runTool: (program: string, args: string[], env: Record<string, string>) => ToolResult
  /** One read-only statement on DATABASE_URL. */
  countSource: () => Promise<Counts>
  /** Statements on the test database, which has passed the test-database check. */
  queryTest: (sql: string) => Promise<void>
  countTest: () => Promise<Counts>
  removeFile: (file: string) => void
  log: (line: string) => void
}

export function parseOptions(args: readonly string[]): { ownerPresent: boolean } {
  let ownerPresent = false
  args.forEach((arg, i) => {
    if (arg === OWNER_PRESENT_SWITCH && !ownerPresent) ownerPresent = true
    else throw new Error(`refused: argument ${i + 1} is unknown or repeated (the only option is the owner-only switch, AP-6)`)
  })
  return { ownerPresent }
}

/** The client tools, from the folder the setting ZI_PG_BIN names: never searched for or guessed. Version 18 only. */
export function pgTools(bin: string | undefined, run: Deps['runTool']): { pgDump: string; pgRestore: string } {
  if (!bin) throw new Error('refused: set ZI_PG_BIN to the PostgreSQL 18 client tools folder (on this computer C:\\Program Files\\PostgreSQL\\18\\bin)')
  const exe = process.platform === 'win32' ? '.exe' : ''
  const tools = { pgDump: path.join(bin, `pg_dump${exe}`), pgRestore: path.join(bin, `pg_restore${exe}`) }
  for (const tool of Object.values(tools)) {
    const version = run(tool, ['--version'], {})
    if (version.status !== 0) throw new Error(`refused: ${path.basename(tool)} in ZI_PG_BIN did not run`)
    if (!/\(PostgreSQL\) 18(\.|\s|$)/.test(version.stdout)) throw new Error(`refused: ${path.basename(tool)} in ZI_PG_BIN is not version 18`)
  }
  return tools
}

/** The address without its password, and the password apart, so pg_dump never gets it on its command line. */
export function splitPassword(url: string): { address: string; password: string } {
  const parsed = new URL(url)
  const password = decodeURIComponent(parsed.password)
  parsed.password = ''
  return { address: parsed.toString(), password }
}

/** A tool's own message, with every address, host and password taken out. */
export function scrub(text: string, urls: readonly string[]): string {
  let out = text
  for (const url of urls) {
    const parsed = new URL(url)
    for (const secret of [url, decodeURIComponent(parsed.password), parsed.password, parsed.hostname]) {
      if (secret) out = out.split(secret).join('<hidden>')
    }
  }
  return out.replace(/postgres(ql)?:\/\/\S+/g, '<address>').trim()
}

/** data/backups/ inside this folder, never a link to somewhere else. */
export function backupFolder(root: string): string {
  const folder = path.resolve(root, BACKUPS)
  mkdirSync(folder, { recursive: true })
  for (const part of ['data', BACKUPS]) {
    if (lstatSync(path.resolve(root, part)).isSymbolicLink()) throw new Error(`refused: ${part} is a link to another folder`)
  }
  return folder
}

export type Outcome = { source: Counts; restored: Counts | null; match: boolean }

export async function checkBackup(
  deps: Deps,
  run: { sourceUrl: string; testUrl: string; folder: string; now: Date; tools: { pgDump: string; pgRestore: string } },
): Promise<Outcome> {
  const file = path.join(run.folder, `check-backup-${run.now.toISOString().replace(/[:.]/g, '-')}.dump`)
  // Before anything: the test database must have passed the check (restoreArgs throws otherwise).
  const restore = restoreArgs(run.testUrl, file)
  const hidden = [run.sourceUrl, run.testUrl]
  const tool = (program: string, args: string[], env: Record<string, string>, what: string) => {
    const result = deps.runTool(program, args, env)
    if (result.status !== 0) throw new Error(`${what} failed (exit ${result.status}): ${scrub(result.stderr, hidden)}`)
  }

  const emptyTest = async (again: string, sql = EMPTY_TEST_SQL) => {
    try {
      await deps.queryTest(sql)
    } catch (error) {
      throw new Error(`the test database could not be emptied${again} (${(error as { code?: string }).code ?? 'error'})`)
    }
  }

  const source = await deps.countSource()
  deps.log(`Counted the source: ${TABLES.map((t) => `${t} ${source[t]}`).join(', ')}`)
  let restored: Counts | null = null
  let failure: unknown = null
  try {
    const { address, password } = splitPassword(run.sourceUrl)
    tool(run.tools.pgDump, ['--format=custom', '--schema=public', '--no-owner', '--no-privileges', `--file=${file}`, `--dbname=${address}`], { PGPASSWORD: password }, 'pg_dump')
    deps.log('Took the copy.')
    await emptyTest('', CLEAR_FOR_RESTORE_SQL)
    tool(run.tools.pgRestore, restore, {}, 'pg_restore')
    deps.log('Restored the copy into the test database with restoreArgs.')
    restored = await deps.countTest()
  } catch (error) {
    failure = error
  } finally {
    // The copy holds password hashes: it goes as soon as the counts are known, and on any failure.
    try {
      deps.removeFile(file)
      deps.log('Deleted the copy.')
    } catch (error) {
      failure ??= new Error(`the copy could not be deleted: delete ${path.basename(file)} in ${BACKUPS} by hand (${(error as { code?: string }).code ?? 'error'})`)
    }
    try {
      await emptyTest(' again')
      deps.log('Emptied the test database again.')
    } catch (error) {
      failure ??= error
    }
  }
  if (failure) throw failure
  const match = restored !== null && TABLES.every((t) => restored![t] === source[t])
  return { source, restored, match }
}

export function renderCounts(outcome: Outcome): string {
  const lines = ['| Table | Source | Restored copy | Same |', '|---|---|---|---|']
  for (const t of TABLES) {
    const after = outcome.restored?.[t]
    lines.push(`| ${t} | ${outcome.source[t]} | ${after ?? '-'} | ${after === outcome.source[t] ? 'yes' : 'NO'} |`)
  }
  lines.push('', outcome.match ? 'All four counts match.' : 'The counts DO NOT match.')
  return lines.join('\n')
}

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  parseOptions(args)
  await import('dotenv/config')
  const { sourceDatabaseProblems } = await import('../src/lib/source-database')
  const testDb = await import('../src/lib/test-database')
  const { DATABASE_URL, DATABASE_URL_TEST, ZI_TEST_DB_NAME, ZI_PG_BIN } = process.env
  // A leftover PG* variable could fill a gap in an address and point it elsewhere.
  testDb.dropPostgresClientSettings(process.env)
  const problems = [...sourceDatabaseProblems(DATABASE_URL, args), ...testDb.testTargetProblems({ DATABASE_URL, DATABASE_URL_TEST, ZI_TEST_DB_NAME })]
  if (problems.length > 0) throw new Error(`refused: ${problems.join('; ')}`)

  const run: Deps['runTool'] = (program, toolArgs, env) => {
    // Only what the tool needs from this process; no PG* setting can come along.
    const base = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^PG/i.test(name))) as Record<string, string>
    const result = spawnSync(program, toolArgs, { env: { ...base, ...env } as NodeJS.ProcessEnv, encoding: 'utf8', windowsHide: true })
    return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? (result.error ? String(result.error.message) : '') }
  }
  const tools = pgTools(ZI_PG_BIN, run)

  const { default: pg } = await import('pg')
  const connect = async (url: string, readOnly: boolean) => {
    const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 10_000, ...(readOnly ? { options: '-c default_transaction_read_only=on' } : {}) })
    // A dropped connection is reported by its code only: the driver's own message can quote the host.
    client.on('error', (error: Error & { code?: string }) => console.error(`connection lost (${error.code ?? 'error'})`))
    await client.connect()
    return client
  }
  // The same live check the tests make before they erase anything (tests/integration/setup.ts).
  const test = await connect(DATABASE_URL_TEST!, false)
  const source = await connect(DATABASE_URL!, true)
  try {
    const { rows } = await test.query<import('../src/lib/test-database').LiveTarget>(testDb.LIVE_TARGET_SQL)
    const live = rows.length === 1 ? testDb.liveTargetProblems(rows[0], { database: ZI_TEST_DB_NAME!, mainUser: testDb.loginOf(DATABASE_URL!) }) : ['the live check got no answer']
    if (live.length > 0) throw new Error(`refused: ${live.join('; ')}`)
    testDb.approveReset(DATABASE_URL_TEST!)

    const count = async (client: typeof test) => (await client.query<Counts>(COUNT_SQL)).rows[0]
    const outcome = await checkBackup(
      {
        runTool: run,
        countSource: async () => {
          await source.query('BEGIN TRANSACTION READ ONLY')
          try {
            return await count(source)
          } finally {
            await source.query('ROLLBACK').catch(() => {})
          }
        },
        queryTest: async (sql) => {
          await test.query(sql)
        },
        countTest: () => count(test),
        removeFile: (file) => {
          rmSync(file, { force: true })
          if (existsSync(file)) throw Object.assign(new Error('still there'), { code: 'EBUSY' })
        },
        log: console.log,
      },
      { sourceUrl: DATABASE_URL!, testUrl: DATABASE_URL_TEST!, folder: backupFolder(process.cwd()), now: new Date(), tools },
    )
    console.log(renderCounts(outcome))
    if (!outcome.match) process.exitCode = 1
  } finally {
    await Promise.all([test.end().catch(() => {}), source.end().catch(() => {})])
  }
}

const runDirectly = process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/check-backup.ts')
if (runDirectly) {
  main().then(
    () => process.exit(process.exitCode ?? 0),
    (error: unknown) => {
      const message = error instanceof Error && /^(refused:|pg_dump|pg_restore|the copy|the test database)/.test(error.message) ? error.message : `failed (${(error as { code?: string }).code ?? 'error'})`
      console.error(message)
      process.exit(1)
    },
  )
}
