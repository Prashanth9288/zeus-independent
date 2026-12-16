/**
 * B-1.1 (finished 17 Dec 2026): the guard of `pnpm test:e2e`. The end-to-end tests run against the guarded test
 * database only, never the development database, and never next to a server that already answers on port 3000.
 * playwright.config.ts calls the checks before anything starts and uses e2eServerEnv() for the server it starts;
 * the default export is Playwright's global setup, which checks the live test database the same way the integration
 * tests do (tests/integration/setup.ts) before any test runs. It only reuses the checks of src/lib/test-database.ts
 * and never loosens them: nothing here erases, rebuilds or migrates a database.
 */
import { createConnection } from 'node:net'

import pg from 'pg'

import { LIVE_TARGET_SQL, liveTargetProblems, loginOf, testTargetProblems, type LiveTarget } from '../src/lib/test-database'

type Env = Record<string, string | undefined>

export const E2E_PORT = 3000

// Settings that would let the server erase or rebuild a database (src/lib/test-database.ts refuses them too).
const DESTRUCTIVE_SETTINGS = ['ZI_DB_PUSH', 'PAYLOAD_DROP_DATABASE', 'PAYLOAD_FORCE_DRIZZLE_PUSH']

/** What stops the e2e run before it starts: the same address checks as the integration tests. */
export function e2eSetupProblems(env: Env): string[] {
  return testTargetProblems(env)
}

/** The settings for the server the e2e run starts: the test database as its database, nothing destructive. */
export function e2eServerEnv(env: Env): Record<string, string> {
  const problems = e2eSetupProblems(env)
  if (problems.length > 0) throw new Error(`pnpm test:e2e did not start: ${problems.join('; ')}`)
  const out: Record<string, string> = {}
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined || DESTRUCTIVE_SETTINGS.includes(name) || /^PG/i.test(name)) continue
    out[name] = value
  }
  out.DATABASE_URL = env.DATABASE_URL_TEST!
  return out
}

/** Whether something already answers on this port of this computer. */
export function portAnswers(port: number, host = '127.0.0.1', timeoutMs = 1500): Promise<boolean> {
  return new Promise((done) => {
    const socket = createConnection({ port, host })
    const finish = (answer: boolean) => {
      socket.destroy()
      done(answer)
    }
    socket.setTimeout(timeoutMs, () => finish(false))
    socket.once('connect', () => finish(true))
    socket.once('error', () => finish(false))
  })
}

/** Playwright's global setup: the live test database must pass the integration tests' live check. */
export default async function checkLiveTestDatabase(): Promise<void> {
  const { DATABASE_URL, DATABASE_URL_TEST, ZI_TEST_DB_NAME } = process.env
  const client = new pg.Client({ connectionString: DATABASE_URL_TEST, connectionTimeoutMillis: 10_000 })
  let problems: string[]
  try {
    await client.connect()
    const { rows } = await client.query<LiveTarget>(LIVE_TARGET_SQL)
    problems =
      rows.length === 1
        ? liveTargetProblems(rows[0], { database: ZI_TEST_DB_NAME!, mainUser: loginOf(DATABASE_URL!) })
        : ['the test database did not answer the check']
  } catch {
    problems = ['could not connect to the test database (is the local test server running?)']
  } finally {
    await client.end().catch(() => {})
  }
  if (problems.length > 0) throw new Error(`pnpm test:e2e did not start: ${problems.join('; ')}`)
}
