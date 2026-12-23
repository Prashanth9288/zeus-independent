/**
 * B-1.14 (plan v2 Task 14, guide slice 14.7): proof that a copy of the database can be restored.
 *
 *   pnpm tsx scripts/check-backup.ts            (ZI_PG_BIN names the PostgreSQL 18 client tools folder)
 *
 * 0. Deletes any copy an interrupted earlier run left in data/backups/.
 * 1. Counts brands, watches, photos and users in DATABASE_URL (read-only).
 * 2. Takes a pg_dump -Fc copy of its public schema into data/backups/ (git-ignored: the copy holds password hashes), and
 *    counts the source again: a source that changed meanwhile cannot prove anything.
 * 3. Drops the test database's public schema (DATABASE_URL_TEST, after the same checks the tests make) and restores the
 *    copy into it with exactly restoreArgs (src/lib/restore.ts, B-1.10); the copy creates the schema again.
 * 4. Counts again in the test database and compares.
 * 5. Always, even after a failure, Ctrl-C or a closed window: deletes the copy and empties the test database again.
 *    Every failed clean-up is reported, also after an earlier failure. (A signal that comes while pg_dump or pg_restore
 *    runs is handled when the tool has stopped.)
 *
 * DATABASE_URL may only be a database on this computer. The run against the real database is a real-database step
 * (AP-6): Person B with the owner present, who types the owner-only switch of src/lib/source-database.ts. The copy is
 * never put in the shared folder. Messages never repeat an address, a password or a row: of a tool's own output only
 * its error lines are shown, with addresses, e-mail addresses and long values hidden.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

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
  /** Copies an earlier run left behind (full paths). */
  listCopies: () => string[]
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

/** A text with every address, host, IP address and password taken out. */
export function scrub(text: string, urls: readonly string[]): string {
  let out = text
  for (const url of urls) {
    const parsed = new URL(url)
    for (const secret of [url, decodeURIComponent(parsed.password), parsed.password, parsed.hostname]) {
      if (secret) out = out.split(secret).join('<hidden>')
    }
  }
  return out
    .replace(/postgres(ql)?:\/\/\S+/g, '<address>')
    .replace(/\b\d{1,3}(\.\d{1,3}){3}\b/g, '<ip>')
    .replace(/\[?(?<![\w:])(?:[0-9a-f]{0,4}:){2,7}[0-9a-f]{0,4}(?![\w:])\]?/gi, '<ip>')
    .trim()
}

/** The server's own part of an error line (after `ERROR:`) can quote a value of a row: every quoted part goes. */
const hideServerValues = (line: string) => {
  // The server's own message follows ERROR: or FATAL: (a refused login names the user).
  const at = line.search(/(ERROR|FATAL):/)
  if (at < 0) return line
  const server = line.slice(at).replace(/"[^"]*"/g, '"<value>"').replace(/'[^']*'/g, "'<value>'").replace(/\([^)]*\)/g, '(<value>)')
  return line.slice(0, at) + server
}

/**
 * What of a tool's own output may be shown: its error lines only. CONTEXT, DETAIL and "Command was" lines can quote a
 * row (an e-mail address, a password hash), so they never are; in an error line every quoted part of the server's own
 * message, e-mail addresses and long values are hidden as well.
 */
export function toolMessage(stderr: string, urls: readonly string[]): string {
  const lines = stderr.split(/\r?\n/).filter((line) => /^(pg_dump|pg_restore)(\.exe)?: error:/.test(line.trim()))
  if (lines.length === 0) return '(no error line; the rest is not shown because it can quote rows)'
  return scrub(
    lines
      .map((line) => hideServerValues(line).replace(/\S+@\S+/g, '<value>').replace(/"[^"]{64,}"/g, '"<value>"').replace(/[A-Za-z0-9+/=_-]{32,}/g, '<value>'))
      .join(' / '),
    urls,
  )
}

const STILL_HOLDS = 'it may still hold the restored rows, password hashes included: run this script again or pnpm test:int'

export type InterruptDeps = {
  copies: () => string[]
  removeFile: (file: string) => void
  emptyTest: () => Promise<unknown>
  log: (line: string) => void
  exit: (code: number) => void
}

/**
 * Ctrl-C, closing the window or a stop: the copy goes and the test database is emptied before the script ends. A copy
 * that cannot be deleted is named for deleting by hand and the emptying still runs; a second signal changes nothing.
 * (While pg_dump or pg_restore runs, the signal is handled when the tool has stopped.)
 */
export function interruptHandler(deps: InterruptDeps): (signal: string) => void {
  let stopping = false
  return (signal) => {
    if (stopping) return
    stopping = true
    deps.log(`interrupted (${signal}): deleting the copy and emptying the test database`)
    try {
      for (const copy of deps.copies()) {
        try {
          deps.removeFile(copy)
        } catch (error) {
          deps.log(`the copy could not be deleted: delete ${path.basename(copy)} in ${BACKUPS} by hand (${(error as { code?: string }).code ?? 'error'})`)
        }
      }
    } catch (error) {
      deps.log(`the copies could not be listed: look in ${BACKUPS} and delete every check-backup file by hand (${(error as { code?: string }).code ?? 'error'})`)
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise((_, reject) => (timer = setTimeout(() => reject(new Error('timeout')), 10_000)))
    Promise.race([deps.emptyTest(), timeout])
      .catch(() => deps.log(`the test database could not be emptied: ${STILL_HOLDS}`))
      .finally(() => {
        clearTimeout(timer)
        deps.exit(130)
      })
  }
}


/** The environment of a tool: what Windows needs to start it, and the given values. No PG* setting, address or secret. */
export function childEnv(env: Record<string, string | undefined>, extra: Record<string, string>): Record<string, string> {
  const keep = ['PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'windir', 'TEMP', 'TMP']
  const out: Record<string, string> = {}
  for (const name of keep) if (env[name] !== undefined) out[name] = env[name]!
  return { ...out, ...extra }
}

/** data/backups/ inside this folder, never a link to somewhere else (checked before anything is made). */
export function backupFolder(root: string): string {
  const folder = path.resolve(root, BACKUPS)
  const checkLinks = () => {
    for (const part of ['data', BACKUPS]) {
      const where = path.resolve(root, part)
      // lstat, not exists: a link whose far end is gone is still a link.
      if (lstatSync(where, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`refused: ${part} is a link to another folder`)
    }
  }
  checkLinks()
  mkdirSync(folder, { recursive: true })
  checkLinks()
  return folder
}

/** The copies this script makes, as they lie in a folder. */
export function copiesIn(folder: string): string[] {
  return readdirSync(folder)
    .filter((name) => /^check-backup-.*\.dump$/.test(name))
    .map((name) => path.join(folder, name))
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
    if (result.status !== 0) throw new Error(`${what} failed (exit ${result.status}): ${toolMessage(result.stderr, hidden)}`)
  }
  const codeOf = (error: unknown) => (error as { code?: string }).code ?? 'error'
  const step = async <T>(what: string, work: () => Promise<T>): Promise<T> => {
    try {
      return await work()
    } catch (error) {
      throw new Error(`${what} failed (${codeOf(error)})`)
    }
  }
  const remove = (copy: string) => {
    try {
      deps.removeFile(copy)
    } catch (error) {
      throw new Error(`the copy could not be deleted: delete ${path.basename(copy)} in ${BACKUPS} by hand (${codeOf(error)})`)
    }
  }

  const emptyTest = async (again: string, sql = EMPTY_TEST_SQL) => {
    try {
      await deps.queryTest(sql)
    } catch (error) {
      throw new Error(`the test database could not be emptied${again} (${codeOf(error)})${again ? `: ${STILL_HOLDS}` : ''}`)
    }
  }
  const countSource = () => step('counting the source', deps.countSource)

  // A copy an interrupted run left behind goes first; one that cannot be deleted stops the run.
  for (const old of deps.listCopies()) {
    remove(old)
    deps.log(`Deleted ${path.basename(old)}, left by an earlier run.`)
  }
  const source = await countSource()
  deps.log(`Counted the source: ${TABLES.map((t) => `${t} ${source[t]}`).join(', ')}`)
  let restored: Counts | null = null
  let failure: Error | null = null
  const cleanup: string[] = []
  try {
    const { address, password } = splitPassword(run.sourceUrl)
    tool(
      run.tools.pgDump,
      ['--format=custom', '--schema=public', '--no-owner', '--no-privileges', '--no-password', `--file=${file}`, `--dbname=${address}`],
      { PGPASSWORD: password },
      'pg_dump',
    )
    deps.log('Took the copy.')
    const after = await countSource()
    if (TABLES.some((t) => after[t] !== source[t])) throw new Error('the source changed while the copy was taken: run it again while nothing writes to it')
    await emptyTest('', CLEAR_FOR_RESTORE_SQL)
    tool(run.tools.pgRestore, restore, {}, 'pg_restore')
    deps.log('Restored the copy into the test database with restoreArgs.')
    restored = await step('counting the restored copy', deps.countTest)
  } catch (error) {
    failure = error instanceof Error ? error : new Error(`a step failed (${codeOf(error)})`)
  } finally {
    // The copy holds password hashes: it goes as soon as the counts are known, and on any failure. Every failed clean-up
    // is reported, also after an earlier failure.
    try {
      remove(file)
      deps.log('Deleted the copy.')
    } catch (error) {
      cleanup.push((error as Error).message)
    }
    try {
      await emptyTest(' again')
      deps.log('Emptied the test database again.')
    } catch (error) {
      cleanup.push((error as Error).message)
    }
  }
  if (failure || cleanup.length > 0) throw new Error([...(failure ? [failure.message] : []), ...cleanup].join('; and '))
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
    // Only what the tool needs from this process (childEnv); a tool that waits for a password stops after 30 minutes.
    const result = spawnSync(program, toolArgs, { env: childEnv(process.env, env) as NodeJS.ProcessEnv, encoding: 'utf8', windowsHide: true, timeout: 30 * 60_000 })
    const failed = result.error ? `${path.basename(program, '.exe')}: error: ${(result.error as { code?: string }).code ?? 'did not run'}` : ''
    return { status: result.status, stdout: result.stdout ?? '', stderr: failed || (result.stderr ?? '') }
  }
  const tools = pgTools(ZI_PG_BIN, run)
  // The copy goes in this repository's own git-ignored data/backups/, wherever the script is started from.
  const folder = backupFolder(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'))
  // A copy an interrupted run left behind goes now, before anything can fail on a database.
  for (const old of copiesIn(folder)) {
    rmSync(old, { force: true })
    if (existsSync(old)) throw new Error(`the copy could not be deleted: delete ${path.basename(old)} in ${BACKUPS} by hand`)
  }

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
  let source: Awaited<ReturnType<typeof connect>> | undefined
  try {
    source = await connect(DATABASE_URL!, true)
    const src = source
    const { rows } = await test.query<import('../src/lib/test-database').LiveTarget>(testDb.LIVE_TARGET_SQL)
    const live = rows.length === 1 ? testDb.liveTargetProblems(rows[0], { database: ZI_TEST_DB_NAME!, mainUser: testDb.loginOf(DATABASE_URL!) }) : ['the live check got no answer']
    if (live.length > 0) throw new Error(`refused: ${live.join('; ')}`)
    testDb.approveReset(DATABASE_URL_TEST!)
    const onSignal = interruptHandler({
      copies: () => copiesIn(folder),
      removeFile: (file) => {
        rmSync(file, { force: true })
        if (existsSync(file)) throw Object.assign(new Error('still there'), { code: 'EBUSY' })
      },
      emptyTest: () => test.query(EMPTY_TEST_SQL),
      log: console.error,
      exit: (code) => process.exit(code),
    })
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP'] as const) process.on(signal, onSignal)

    const count = async (client: typeof test) => (await client.query<Counts>(COUNT_SQL)).rows[0]
    const outcome = await checkBackup(
      {
        listCopies: () => copiesIn(folder),
        runTool: run,
        countSource: async () => {
          await src.query('BEGIN TRANSACTION READ ONLY')
          try {
            return await count(src)
          } finally {
            await src.query('ROLLBACK').catch(() => {})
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
      { sourceUrl: DATABASE_URL!, testUrl: DATABASE_URL_TEST!, folder, now: new Date(), tools },
    )
    console.log(renderCounts(outcome))
    if (!outcome.match) process.exitCode = 1
  } finally {
    await Promise.all([test.end().catch(() => {}), source?.end().catch(() => {})])
  }
}

const runDirectly = process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/check-backup.ts')
if (runDirectly) {
  main().then(
    () => process.exit(process.exitCode ?? 0),
    (error: unknown) => {
      const message = error instanceof Error && /^(refused:|Refusing to restore|pg_dump|pg_restore|counting|the copy|the source|the test database|a step)/.test(error.message) ? error.message : `failed (${(error as { code?: string }).code ?? 'error'})`
      console.error(message)
      process.exit(1)
    },
  )
}
