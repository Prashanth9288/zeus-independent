/**
 * The Render route only, and only once the owner has chosen it: makes the test database on the main
 * server. It is the only code that changes who may connect to the main database, so it stops before
 * connecting unless every check passes.
 *
 *   pnpm tsx scripts/provision-test-database.ts --change-main-server
 */
import 'dotenv/config'

import pg from 'pg'

import { dropPostgresClientSettings, loginOf, setupProblems } from '../src/lib/test-database'
import { setUpTestDatabase, withoutSecrets } from './test-database-setup'

// So that what the checks compare is what the connection uses.
dropPostgresClientSettings(process.env)

async function provision(): Promise<void> {
  const problems = setupProblems(process.env, process.argv.slice(2))
  if (problems.length > 0) throw new Error(`Nothing was changed: ${problems.join('; ')}`)
  const adminUrl = process.env.DATABASE_URL!

  const client = new pg.Client({ connectionString: adminUrl, connectionTimeoutMillis: 15_000 })
  await client.connect()
  const { rows } = await client.query(
    `SELECT rolsuper OR rolcreatedb AS databases, rolsuper OR rolcreaterole AS logins
     FROM pg_roles WHERE rolname = current_user`,
  )
  await client.end()
  if (!rows[0]?.databases || !rows[0]?.logins) {
    throw new Error('Nothing was changed: the main login cannot create databases and logins. Use the local test server.')
  }

  await setUpTestDatabase({
    adminUrl,
    testUrl: process.env.DATABASE_URL_TEST!,
    testDatabase: process.env.ZI_TEST_DB_NAME!,
    mainUser: loginOf(adminUrl),
    mainDatabase: decodeURIComponent(new URL(adminUrl).pathname.slice(1)),
  })
}

try {
  await provision()
} catch (error) {
  console.error(withoutSecrets(error))
  process.exitCode = 1
}
