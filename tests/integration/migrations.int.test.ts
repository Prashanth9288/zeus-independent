import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

import config from '@payload-config'
import { getPayload } from 'payload'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { LIVE_TARGET_SQL, liveTargetProblems, type LiveTarget } from '@/lib/test-database'

// The other database tests build the test database straight from the code (push). The real database only ever
// changes through the files in src/migrations, so this file checks those files: a database built by
// `payload migrate` from the migration files alone must have exactly the tables, columns, choices, indexes and links
// the code builds. A table change merged without its migration makes this fail. It runs on the test database only:
// setup.ts checked it and pointed DATABASE_URL at it; this file checks that again before it empties anything, and the
// child process gets that address, with every driver setting pinned to it, and nothing else.
const SCHEMA_SQL = {
  columns: `SELECT table_name, column_name, data_type, udt_name, is_nullable, column_default,
      character_maximum_length, numeric_precision, numeric_scale, datetime_precision
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name <> 'payload_migrations'
    ORDER BY table_name, column_name`,
  choices: `SELECT t.typname, e.enumlabel, e.enumsortorder
    FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'public'
    ORDER BY t.typname, e.enumsortorder`,
  indexes: `SELECT tablename, indexname, indexdef FROM pg_indexes
    WHERE schemaname = 'public' AND tablename <> 'payload_migrations'
    ORDER BY tablename, indexname`,
  foreignKeys: `SELECT conrelid::regclass::text AS table_name, conname, pg_get_constraintdef(oid) AS definition
    FROM pg_constraint
    WHERE contype = 'f' AND connamespace = 'public'::regnamespace
    ORDER BY 1, 2`,
} as const

type Schema = Record<keyof typeof SCHEMA_SQL, unknown[]>

const migrationsDir = path.resolve(process.cwd(), 'src/migrations')
const migrationNames = readdirSync(migrationsDir)
  .filter((file) => /^\d{8}_\d{6}_[a-z0-9_]+\.ts$/.test(file))
  .map((file) => file.replace(/\.ts$/, ''))
  .sort()

/** The SQL inside one function of a generated migration file, without running the file itself. */
const sqlOf = (name: string, part: 'up' | 'down'): string => {
  const text = readFileSync(path.join(migrationsDir, `${name}.ts`), 'utf8')
  const body = text.split(/export async function /).find((chunk) => chunk.startsWith(`${part}(`))
  const blocks = body ? [...body.matchAll(/sql`([\s\S]*?)`\)/g)] : []
  // Exactly one SQL block, with nothing filled in at run time: anything else would not be what the file runs.
  if (blocks.length !== 1) throw new Error(`${name} ${part}: expected one SQL block, found ${blocks.length}`)
  if (blocks[0][1].includes('${')) throw new Error(`${name} ${part}: the SQL is filled in at run time`)
  return blocks[0][1]
}

/** The B-6.12 leads migration. The undo tests name it, so a later migration does not change what they test. */
const QUOTE = '20261223_080932_leads_quote'
const newerThanQuote = (): string[] => migrationNames.slice(migrationNames.indexOf(QUOTE) + 1)

/** Undo every migration newer than the quote one (newest first), then the quote one. */
const undoQuote = async (client: pg.Client): Promise<void> => {
  for (const name of [...newerThanQuote()].reverse()) await client.query(sqlOf(name, 'down'))
  await client.query(sqlOf(QUOTE, 'down'))
}

/** Redo the quote migration, then every newer one, oldest first. */
const redoQuote = async (client: pg.Client): Promise<void> => {
  await client.query(sqlOf(QUOTE, 'up'))
  for (const name of newerThanQuote()) await client.query(sqlOf(name, 'up'))
}

const quoteLabelPresent = async (client: pg.Client): Promise<boolean> => {
  const { rows } = await client.query(
    `SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid WHERE t.typname = 'enum_leads_type' AND e.enumlabel = 'quote'`,
  )
  return rows.length === 1
}

/**
 * Why this file may empty the database it is connected to: setup.ts ran (only it asks for an erase), the address is
 * the checked test address, and the server itself confirms the test database marker. An empty list means it may.
 */
const eraseProblems = async (client: pg.Client, env: NodeJS.ProcessEnv): Promise<string[]> => {
  const problems: string[] = []
  if (env.PAYLOAD_DROP_DATABASE !== 'true') problems.push('tests/integration/setup.ts did not run')
  if (!env.DATABASE_URL || env.DATABASE_URL !== env.DATABASE_URL_TEST) problems.push('DATABASE_URL is not the test address')
  if (!env.ZI_TEST_DB_NAME) problems.push('ZI_TEST_DB_NAME is missing')
  if (problems.length > 0) return problems
  try {
    const { rows } = await client.query<LiveTarget>(LIVE_TARGET_SQL)
    // setup.ts already compared the login with the main one; the main address is gone from the environment by now.
    return rows.length === 1
      ? liveTargetProblems(rows[0], { database: env.ZI_TEST_DB_NAME!, mainUser: '' })
      : ['the live check got no answer']
  } catch {
    return ['the database carries no test database marker']
  }
}

/** The child's environment: the test address, and every driver fallback pinned to the same server. */
const childEnv = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv => {
  const url = new URL(env.DATABASE_URL!)
  // Payload's command loads .env again, but never over a variable that is already set: so set every one that matters.
  return {
    ...env,
    NODE_OPTIONS: '--no-deprecation',
    ZI_DB_PUSH: 'false',
    PAYLOAD_DROP_DATABASE: 'false',
    PAYLOAD_FORCE_DRIZZLE_PUSH: 'false',
    POSTGRES_URL: env.DATABASE_URL,
    PGHOST: url.hostname,
    PGPORT: url.port || '5432',
    PGDATABASE: url.pathname.slice(1),
    PGUSER: decodeURIComponent(url.username),
    PGSSLMODE: url.searchParams.get('sslmode') ?? 'disable',
  }
}

/** What a failed child run may show: its exit status and error lines, with any address or host taken out. */
const failureNote = (result: ReturnType<typeof spawnSync>, address: URL): string => {
  // The host (with and without IPv6 brackets), the login and the database name are taken out as well.
  const hidden = [address.hostname, address.hostname.replace(/^\[|\]$/g, ''), address.username, address.pathname.slice(1)]
    .filter((part) => part.length > 0)
    .sort((a, b) => b.length - a.length)
  const lines = String(result.stderr ?? '')
    .split(/\r?\n/)
    .filter((line) => /error/i.test(line))
    .slice(-10)
    .map((line) =>
      hidden.reduce((text, part) => text.split(part).join('<hidden>'), line.replace(/postgres(ql)?:\/\/\S+/gi, '<address>')),
    )
  return `payload migrate exited ${String(result.status)}${result.error ? ` (${result.error.name})` : ''}\n${lines.join('\n')}`
}

describe('the migrations build the same database as the code', () => {
  let client: pg.Client
  let fromCode: Schema
  let migrate: ReturnType<typeof spawnSync>

  const readSchema = async (): Promise<Schema> => {
    const schema = {} as Schema
    for (const [name, sql] of Object.entries(SCHEMA_SQL) as [keyof Schema, string][]) {
      schema[name] = (await client.query(sql)).rows
    }
    return schema
  }
  const leadsColumns = async () =>
    (
      await client.query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'leads'`,
      )
    ).rows.map((row) => row.column_name)

  beforeAll(async () => {
    client = new pg.Client({ connectionString: process.env.DATABASE_URL })
    try {
      await client.connect()
    } catch (error) {
      // The code only: a message from the driver can quote the host name.
      throw new Error(`could not connect to the test database (${(error as { code?: string }).code ?? 'no code'})`)
    }
    // Checked before anything else touches the database, so a run outside setup.ts stops here.
    const problems = await eraseProblems(client, process.env)
    if (problems.length > 0) throw new Error(`Refusing to empty this database: ${problems.join('; ')}`)
    // setup.ts asked for a pushed database, so this is the schema the code builds.
    const payload = await getPayload({ config })
    fromCode = await readSchema()
    await payload.destroy()
    // Empty the test database, then let Payload's own command build it from the migration files only.
    await client.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;')
    migrate = spawnSync('pnpm', ['exec', 'payload', 'migrate'], {
      encoding: 'utf8',
      shell: true,
      timeout: 240_000,
      windowsHide: true,
      env: childEnv(process.env),
    })
  }, 300_000)

  afterAll(async () => {
    await client?.end()
  })

  it('refuses to empty a database when setup.ts did not run or the address is not the test one', async () => {
    expect(await eraseProblems(client, { ...process.env, PAYLOAD_DROP_DATABASE: undefined })).toContain(
      'tests/integration/setup.ts did not run',
    )
    expect(await eraseProblems(client, { ...process.env, DATABASE_URL_TEST: 'postgres://other' })).toContain(
      'DATABASE_URL is not the test address',
    )
    expect(await eraseProblems(client, { ...process.env, ZI_TEST_DB_NAME: 'some_other_test' })).toContain(
      'the server connected to a different database',
    )
    expect(await eraseProblems(client, process.env)).toEqual([])
  })

  it('pins every driver setting in the child to the checked server', () => {
    const env = childEnv({ ...process.env, PGPORT: '6543', PGSSLMODE: 'disable', PGHOST: 'elsewhere' })
    const url = new URL(process.env.DATABASE_URL!)
    expect(env.PGPORT).toBe(url.port || '5432')
    expect(env.PGHOST).toBe(url.hostname)
    expect(env.PGSSLMODE).toBe(url.searchParams.get('sslmode') ?? 'disable')
    expect(env.POSTGRES_URL).toBe(process.env.DATABASE_URL)
    expect([env.ZI_DB_PUSH, env.PAYLOAD_DROP_DATABASE, env.PAYLOAD_FORCE_DRIZZLE_PUSH]).toEqual(['false', 'false', 'false'])
  })

  it('payload migrate succeeds and runs every migration file, in order, once', async () => {
    expect(migrate.status, failureNote(migrate, new URL(process.env.DATABASE_URL!))).toBe(0)
    const { rows } = await client.query<{ name: string }>('SELECT name FROM payload_migrations ORDER BY id')
    expect(rows.map((row) => row.name)).toEqual(migrationNames)
  })

  it('has the leads columns and the quote type that B-6.12 needs', async () => {
    expect(await leadsColumns()).toEqual(expect.arrayContaining(['whatsapp', 'email', 'consent_wording']))
    const { rows } = await client.query<{ enumlabel: string }>(
      `SELECT e.enumlabel FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid WHERE t.typname = 'enum_leads_type'`,
    )
    expect(rows.map((row) => row.enumlabel)).toContain('quote')
  })

  it('gives exactly the tables, columns, choices, indexes and links the code builds', async () => {
    expect(await readSchema()).toEqual(fromCode)
  })

  it('undoing the leads migration removes the quote leads first, then the quote type and the three columns', async () => {
    expect(migrationNames).toContain(QUOTE)
    try {
      // Made-up values only.
      await client.query(
        `INSERT INTO leads (type, code, whatsapp, email, consent_wording) VALUES ('quote', 'ZI-QUOTE-TEST-1', '+10000000000', 'quote@example.test', 'v0-test')`,
      )
      await client.query(`INSERT INTO leads (type, code) VALUES ('enquiry', 'ZI-ENQ-TEST-1')`)
      await undoQuote(client)
      const columns = await leadsColumns()
      for (const column of ['whatsapp', 'email', 'consent_wording']) expect(columns).not.toContain(column)
      expect(await quoteLabelPresent(client)).toBe(false)
      // Only the quote lead is gone; the enquiry lead is kept.
      const { rows: left } = await client.query<{ code: string }>('SELECT code FROM leads ORDER BY code')
      expect(left.map((row) => row.code)).toEqual(['ZI-ENQ-TEST-1'])
      await redoQuote(client)
      expect(await readSchema()).toEqual(fromCode)
    } finally {
      // Leave the database as the next test expects it, even when an expectation above failed.
      if (!(await quoteLabelPresent(client))) await redoQuote(client)
      await client.query('DELETE FROM leads')
    }
  })

  it('undoing the rejected-status migration keeps every run, and a rejected one can still never be approved', async () => {
    const REJECTED = migrationNames.find((name) => name.endsWith('_import_run_rejected'))
    if (!REJECTED) throw new Error('the migration that adds the status rejected is missing')
    const newer = migrationNames.slice(migrationNames.indexOf(REJECTED) + 1)
    const labels = async () =>
      (
        await client.query<{ enumlabel: string }>(
          `SELECT e.enumlabel FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid WHERE t.typname = 'enum_import_runs_status' ORDER BY e.enumsortorder`,
        )
      ).rows.map((row) => row.enumlabel)
    const redo = async () => {
      for (const name of [REJECTED, ...newer]) await client.query(sqlOf(name, 'up'))
    }
    expect(await labels()).toEqual(['running', 'blocked', 'failed', 'pending_approval', 'approved', 'applied', 'rejected'])
    try {
      await client.query(`INSERT INTO import_runs (started_at, status) VALUES ('2026-12-20', 'rejected'), ('2026-12-21', 'pending_approval')`)
      for (const name of [...newer].reverse()) await client.query(sqlOf(name, 'down'))
      await client.query(sqlOf(REJECTED, 'down'))
      expect(await labels()).toEqual(['running', 'blocked', 'failed', 'pending_approval', 'approved', 'applied'])
      // 'failed', not 'pending_approval': a run a person said no to must not wait for approval again.
      const { rows } = await client.query<{ status: string }>('SELECT status FROM import_runs ORDER BY started_at')
      expect(rows.map((row) => row.status)).toEqual(['failed', 'pending_approval'])
      await redo()
      expect(await readSchema()).toEqual(fromCode)
    } finally {
      // Leave the database as the next test expects it, even when an expectation above failed.
      if (!(await labels()).includes('rejected')) await redo()
      await client.query('DELETE FROM import_runs')
    }
  })

  it('the leads migration can be undone and done again on an empty leads table', async () => {
    await client.query('DELETE FROM leads')
    await undoQuote(client)
    expect(await leadsColumns()).not.toContain('consent_wording')
    await redoQuote(client)
    expect(await readSchema()).toEqual(fromCode)
  })
})
