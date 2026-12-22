/**
 * Runs before every integration test file. The tests may erase only a database that passes every
 * check here; otherwise the file stops before the app connects to anything.
 */
import { config as loadDotenv } from 'dotenv'
import pg from 'pg'

import {
  approveReset,
  dropPostgresClientSettings,
  LIVE_TARGET_SQL,
  liveTargetProblems,
  loginOf,
  testTargetProblems,
  type LiveTarget,
} from '@/lib/test-database'

// Settings already in the environment win over .env.
loadDotenv()

const { DATABASE_URL, DATABASE_URL_TEST, ZI_TEST_DB_NAME } = process.env
// Nothing the tests run may fall back to the main database, or arrive already asking to erase it.
dropPostgresClientSettings(process.env)
// ZI_SERVER_URL is the public admin address of a hosted copy. The tests always run as on this computer, whatever
// .env says, so the sign-in allowlist they check is the local one.
// RESEND_API_KEY (B-2.4): with it, a test's password reset would send a real email through Resend.
for (const name of ['DATABASE_URL', 'POSTGRES_URL', 'ZI_DB_PUSH', 'PAYLOAD_DROP_DATABASE', 'PAYLOAD_FORCE_DRIZZLE_PUSH', 'ZI_SERVER_URL', 'RESEND_API_KEY']) {
  delete process.env[name]
}

const refuse = (reasons: string[]) => {
  throw new Error(`The tests did not start, and nothing was erased: ${reasons.join('; ')}`)
}

const problems = testTargetProblems({ DATABASE_URL, DATABASE_URL_TEST, ZI_TEST_DB_NAME })
if (problems.length > 0) refuse(problems)

const client = new pg.Client({ connectionString: DATABASE_URL_TEST, connectionTimeoutMillis: 10_000 })
let liveProblems: string[]
try {
  await client.connect()
  const { rows } = await client.query<LiveTarget>(LIVE_TARGET_SQL)
  liveProblems =
    rows.length === 1
      ? liveTargetProblems(rows[0], { database: ZI_TEST_DB_NAME!, mainUser: loginOf(DATABASE_URL!) })
      : ['the live check got no answer']
} catch (error) {
  // The code only: a message from the driver can quote the host name.
  const code = (error as { code?: string }).code ?? 'no connection'
  liveProblems = [
    code === 'ECONNREFUSED'
      ? 'the test server is not running (pnpm tsx scripts/local-test-server.ts start)'
      : `the live check could not run (${code})`,
  ]
} finally {
  await client.end().catch(() => {})
}
if (liveProblems.length > 0) refuse(liveProblems)

approveReset(DATABASE_URL_TEST!)
process.env.DATABASE_URL = DATABASE_URL_TEST
process.env.ZI_DB_PUSH = 'true'
process.env.PAYLOAD_DROP_DATABASE = 'true'
