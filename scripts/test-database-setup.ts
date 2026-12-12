/**
 * Makes the database the tests may erase, or checks an existing one again: a limited login, and a
 * marker that only the administrator can write. Safe to run again. Prints one line per check, and
 * never a password or an address.
 */
import { createHash, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto'

import pg from 'pg'

import { LIVE_TARGET_SQL, liveTargetProblems, type LiveTarget } from '../src/lib/test-database'

type Setup = {
  /** The administrator's address, to any database on the server */
  adminUrl: string
  /** DATABASE_URL_TEST: its login and password become the limited test login */
  testUrl: string
  testDatabase: string
  mainUser: string
  /** Render route only: the main database, which loses the right of every other login to connect */
  mainDatabase?: string
}

const { escapeIdentifier: id, escapeLiteral: literal } = pg

async function withClient<T>(connectionString: string, work: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 15_000 })
  await client.connect()
  try {
    return await work(client)
  } finally {
    await client.end()
  }
}

const on = (address: string, database: string) => {
  const url = new URL(address)
  url.pathname = `/${database}`
  return url.toString()
}

/**
 * The form in which PostgreSQL stores a password. Sending this instead keeps the password itself out
 * of every SQL statement, and so out of the server log, whoever the administrator is.
 */
export function scramVerifier(password: string, salt: Buffer = randomBytes(16), iterations = 4096): string {
  // The server rewrites other characters before hashing them, so the two would not match.
  if (!/^[\x20-\x7e]+$/.test(password)) {
    throw new Error('Use only plain letters, digits and symbols in the DATABASE_URL_TEST password.')
  }
  const salted = pbkdf2Sync(password, salt, iterations, 32, 'sha256')
  const key = (label: string) => createHmac('sha256', salted).update(label).digest()
  const stored = createHash('sha256').update(key('Client Key')).digest('base64')
  return `SCRAM-SHA-256$${iterations}:${salt.toString('base64')}$${stored}:${key('Server Key').toString('base64')}`
}

export async function setUpTestDatabase(setup: Setup): Promise<void> {
  const { adminUrl, testUrl, testDatabase, mainUser, mainDatabase } = setup
  const test = new URL(testUrl)
  const role = decodeURIComponent(test.username)
  const verifier = scramVerifier(decodeURIComponent(test.password))
  const done = (line: string) => console.log(`OK  ${line}`)

  const exists = await withClient(adminUrl, async (admin) => {
    const found = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [testDatabase])
    return found.rowCount === 1
  })
  if (exists) {
    await withClient(on(adminUrl, testDatabase), async (admin) => {
      // The marker's own schema is not counted, so a setup that stopped half way can be run again.
      const { rows } = await admin.query(`SELECT to_regclass('zi_guard.test_database') IS NOT NULL AS has_marker_table,
        (SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f')
            AND n.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast', 'zi_guard')) AS tables`)
      // Marked means a row naming this database: a copy of a test database has the table too.
      const marked =
        rows[0].has_marker_table &&
        (
          await admin.query(`SELECT 1 FROM zi_guard.test_database
            WHERE database_name = current_database() AND purpose = 'disposable-test-database'`)
        ).rowCount === 1
      if (!marked && rows[0].tables > 0) {
        throw new Error(`${testDatabase} already has tables and no marker. This script never marks a database it did not make.`)
      }
    })
  }

  await withClient(adminUrl, async (admin) => {
    // Keeps the statement out of the server log if it fails (administrators only).
    await admin.query(`SET log_min_error_statement = 'panic'`).catch(() => {})
    // "Used elsewhere": it belongs to a group, or owns or was granted something outside the test database.
    const found = await admin.query(
      `SELECT r.rolsuper OR r.rolcreatedb OR r.rolcreaterole AS powerful, r.rolname = current_user AS myself,
         EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.member = r.oid)
         OR EXISTS (SELECT 1 FROM pg_shdepend s
           WHERE s.refclassid = 'pg_authid'::regclass AND s.refobjid = r.oid
             AND NOT EXISTS (SELECT 1 FROM pg_database t WHERE t.datname = $2
               AND (s.dbid = t.oid OR (s.classid = 'pg_database'::regclass AND s.objid = t.oid)))) AS used_elsewhere
       FROM pg_roles r WHERE r.rolname = $1`,
      [role, testDatabase],
    )
    if (found.rows[0]?.powerful || found.rows[0]?.myself) {
      throw new Error(`The login ${role} is an administrator. The tests need a limited login of their own.`)
    }
    if (found.rows[0]?.used_elsewhere) {
      throw new Error(`The login ${role} is used for something else. The tests need a login of their own. Nothing was changed.`)
    }
    if (found.rowCount === 0) {
      await admin.query(`CREATE ROLE ${id(role)} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD ${literal(verifier)}`)
      done(`created the limited login ${role}`)
    } else {
      await admin.query(`ALTER ROLE ${id(role)} PASSWORD ${literal(verifier)}`)
      done(`the login ${role} exists; set its password to the one in DATABASE_URL_TEST`)
    }
    if (!exists) {
      await admin.query(`CREATE DATABASE ${id(testDatabase)}`)
      done(`created the database ${testDatabase}`)
    }
    if (mainDatabase) {
      await admin.query(`REVOKE ALL ON DATABASE ${id(mainDatabase)} FROM PUBLIC`)
      done(`only logins that were given access may connect to ${mainDatabase}`)
    }
    await admin.query(`REVOKE ALL ON DATABASE ${id(testDatabase)} FROM PUBLIC`)
    await admin.query(`GRANT CONNECT, CREATE, TEMPORARY ON DATABASE ${id(testDatabase)} TO ${id(role)}`)
    await admin.query(`GRANT ${id(role)} TO CURRENT_USER WITH INHERIT FALSE, SET TRUE`)
  })

  await withClient(on(adminUrl, testDatabase), async (admin) => {
    const { rows } = await admin.query('SELECT current_database() AS db')
    if (rows[0].db !== testDatabase) throw new Error('Connected to a different database; nothing more was changed.')
    for (const statement of [
      'CREATE SCHEMA IF NOT EXISTS zi_guard',
      `CREATE TABLE IF NOT EXISTS zi_guard.test_database (
         database_name name PRIMARY KEY, purpose text NOT NULL, created_at timestamptz NOT NULL DEFAULT now())`,
      `INSERT INTO zi_guard.test_database (database_name, purpose)
         VALUES (current_database(), 'disposable-test-database') ON CONFLICT (database_name) DO NOTHING`,
      `GRANT USAGE ON SCHEMA zi_guard TO ${id(role)}`,
      `GRANT SELECT ON zi_guard.test_database TO ${id(role)}`,
      `ALTER SCHEMA public OWNER TO ${id(role)}`,
    ]) {
      await admin.query(statement)
    }
    done('wrote the test database marker; the test login may read it only')
  })

  await withClient(testUrl, async (tester) => {
    const { rows } = await tester.query<LiveTarget>(LIVE_TARGET_SQL)
    const problems = rows[0] ? liveTargetProblems(rows[0], { database: testDatabase, mainUser }) : ['no answer']
    if (problems.length > 0) throw new Error(`The live check failed: ${problems.join('; ')}`)
    done(`${role} passes the live test database check`)
    await tester.query('BEGIN')
    const refused = await tester
      .query('UPDATE zi_guard.test_database SET purpose = purpose')
      .then(() => false, (error: { code?: string }) => error.code === '42501')
    await tester.query('ROLLBACK')
    if (!refused) throw new Error(`${role} can change the marker. Stop and fix the permissions.`)
    done(`${role} cannot change the marker`)
  })

  if (mainDatabase) {
    const letIn = await withClient(on(testUrl, mainDatabase), async () => true).catch(
      (error: { code?: string }) => (error.code === '42501' ? false : Promise.reject(error)),
    )
    if (letIn) throw new Error(`${role} can connect to ${mainDatabase}. Undo the setup (see the plan) and use the local server.`)
    done(`${role} is refused on ${mainDatabase}`)
  }
}

/** An error message without any address or password that might have been quoted in it. */
export function withoutSecrets(error: unknown): string {
  let message = error instanceof Error ? error.message : String(error)
  for (const value of [process.env.DATABASE_URL, process.env.DATABASE_URL_TEST]) {
    if (!value) continue
    message = message.split(value).join('<address>')
    try {
      const url = new URL(value)
      for (const part of [url.password, decodeURIComponent(url.password), url.hostname]) {
        if (part.length > 3) message = message.split(part).join('<hidden>')
      }
    } catch {
      // not an address: nothing more to hide
    }
  }
  return message.replace(/postgres(ql)?:\/\/\S+/g, '<address>')
}
