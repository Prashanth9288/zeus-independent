/**
 * Which database the tests may erase. A database is erased only when it is named in ZI_TEST_DB_NAME,
 * DATABASE_URL_TEST points at it with a login of its own, and the server itself confirms it is the
 * marked test database. Anything missing, malformed or doubtful is refused. Messages name settings,
 * never their values.
 */
type Env = Record<string, string | undefined>
type Field = 'DATABASE_URL' | 'DATABASE_URL_TEST'
type Address = { host: string; port: string; database: string; user: string }

const LOCAL_HOSTS = ['127.0.0.1', 'localhost']
const ENCRYPTED = ['require', 'verify-full']
const DESTRUCTIVE_SETTINGS = ['PAYLOAD_DROP_DATABASE', 'PAYLOAD_FORCE_DRIZZLE_PUSH', 'ZI_DB_PUSH']
const DESTRUCTIVE_COMMANDS = ['migrate:fresh', 'migrate:reset', 'migrate:refresh', 'migrate:down']

/** Run on the live test connection. It errors, which counts as a refusal, when there is no marker. */
export const LIVE_TARGET_SQL = `SELECT current_database() AS db, current_user AS role,
  NOT (r.rolsuper OR r.rolcreatedb OR r.rolcreaterole) AS role_is_limited,
  pg_get_userbyid(d.datdba) <> current_user AS role_does_not_own_database,
  pg_get_userbyid(c.relowner) <> current_user AS role_does_not_own_marker,
  NOT (has_table_privilege(c.oid, 'INSERT, UPDATE, DELETE, TRUNCATE')
    OR has_any_column_privilege(c.oid, 'INSERT, UPDATE')) AS role_cannot_change_marker,
  (SELECT count(*) FROM zi_guard.test_database m
    WHERE m.database_name = current_database() AND m.purpose = 'disposable-test-database') = 1
    AS marker_names_this_database
FROM pg_roles r
JOIN pg_database d ON d.datname = current_database()
JOIN pg_class c ON c.oid = 'zi_guard.test_database'::regclass
WHERE r.rolname = current_user;`

export type LiveTarget = {
  db: string
  role: string
  role_is_limited: boolean
  role_does_not_own_database: boolean
  role_does_not_own_marker: boolean
  role_cannot_change_marker: boolean
  marker_names_this_database: boolean
}

function readAddress(field: Field, value: string | undefined): { address?: Address; problems: string[] } {
  const refuse = (problem: string) => ({ problems: [`${field} ${problem}`] })
  if (!value) return refuse('is missing')
  // With a space or a stray % the driver re-encodes the whole address and reads it differently.
  if (/[\s<>"']/.test(value) || /%(?![0-9a-f]{2})/i.test(value)) {
    return refuse('has a space, quote, <, > or a stray %')
  }
  let url: URL
  let user: string
  try {
    url = new URL(value)
    user = decodeURIComponent(url.username)
    decodeURIComponent(url.password)
  } catch {
    return refuse('is not a readable database address')
  }
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') return refuse('must start with postgres://')
  if (!url.username || !url.password) return refuse('needs a user and a password')
  if (!/^([a-z0-9.-]+|\[[0-9a-f:.]+\])$/i.test(url.hostname)) return refuse('needs a plain host name')
  const database = /^\/([a-z0-9_]+)$/.exec(url.pathname)?.[1]
  if (!database) return refuse('needs exactly one database name, in lower case')
  const settings = [...url.searchParams]
  // The driver lets ?host=, ?port= or ?user= override the address, and uses the last of repeated values.
  if (settings.length > 1 || settings.some(([name]) => name !== 'sslmode')) {
    return refuse('may set nothing but one sslmode after ?')
  }
  // The test address is always encrypted when it names a mode; the main address whenever its server is elsewhere.
  const mustEncrypt = field === 'DATABASE_URL_TEST' || !LOCAL_HOSTS.includes(url.hostname)
  if (mustEncrypt && settings.some(([, mode]) => !ENCRYPTED.includes(mode))) {
    return refuse('must use sslmode=require or sslmode=verify-full')
  }
  if (settings.length === 0 && !LOCAL_HOSTS.includes(url.hostname)) {
    return refuse('needs ?sslmode=require unless the server is on this computer')
  }
  return { address: { host: url.hostname, port: url.port || '5432', database, user }, problems: [] }
}

/** Everything that can be checked without connecting. An empty list means the test address may be tried. */
export function testTargetProblems(env: Env): string[] {
  const main = readAddress('DATABASE_URL', env.DATABASE_URL)
  const test = readAddress('DATABASE_URL_TEST', env.DATABASE_URL_TEST)
  const problems = [...main.problems, ...test.problems]
  const name = env.ZI_TEST_DB_NAME
  if (!name) problems.push('ZI_TEST_DB_NAME is missing: name the one database the tests may erase')
  else if (!/^[a-z0-9_]+_test$/.test(name)) problems.push('ZI_TEST_DB_NAME must end in _test')
  if (main.address && test.address) {
    if (test.address.database !== name) problems.push('DATABASE_URL_TEST is not the database named in ZI_TEST_DB_NAME')
    // Whatever the host: two host names can reach the same server.
    if (test.address.database === main.address.database) problems.push('DATABASE_URL_TEST names the main database')
    if (test.address.user === main.address.user) problems.push('DATABASE_URL_TEST signs in with the main login')
  }
  return problems
}

/** The login name in an address, decoded the way the driver decodes it. */
export function loginOf(address: string): string {
  return decodeURIComponent(new URL(address).username)
}

/** What the server reported about the live connection. */
export function liveTargetProblems(row: LiveTarget, expected: { database: string; mainUser: string }): string[] {
  const problems: string[] = []
  if (row.db !== expected.database) problems.push('the server connected to a different database')
  if (row.role === expected.mainUser) problems.push('the connection uses the main login')
  if (row.role_is_limited !== true) problems.push('the test login can create databases or logins, or is a superuser')
  if (row.role_does_not_own_database !== true) problems.push('the test login owns the database')
  if (row.role_does_not_own_marker !== true) problems.push('the test login owns the test database marker')
  if (row.role_cannot_change_marker !== true) problems.push('the test login can change the test database marker')
  if (row.marker_names_this_database !== true) problems.push('the database carries no test database marker for itself')
  return problems
}

/** What stops the Render setup script before it connects anywhere. */
export function setupProblems(env: Env, argv: string[]): string[] {
  const problems = testTargetProblems(env)
  const main = readAddress('DATABASE_URL', env.DATABASE_URL).address
  const test = readAddress('DATABASE_URL_TEST', env.DATABASE_URL_TEST).address
  if (main && test && (main.host !== test.host || main.port !== test.port)) {
    problems.push('DATABASE_URL_TEST is not on the same server as DATABASE_URL')
  }
  if (!argv.includes('--change-main-server')) {
    problems.push('this changes the main server: add --change-main-server only once the owner has chosen Render')
  }
  return problems
}

/** The driver fills any gap in an address from PG* variables, so a leftover one could point elsewhere. */
export function dropPostgresClientSettings(env: Env): void {
  for (const name of Object.keys(env)) {
    if (/^PG/i.test(name)) delete env[name]
  }
}

// Kept in memory only, so nothing typed into .env can imitate a passed check.
const approved = new Set<string>()

/** Called by the test setup, and only after the live check passed. */
export function approveReset(url: string): void {
  approved.add(url)
}

/** Stops the app when it is asked to erase or rebuild a database that has not passed the checks. */
export function assertResetAllowed(env: Env, argv: string[]): void {
  const asked = [
    ...DESTRUCTIVE_SETTINGS.filter((name) => env[name] === 'true'),
    // Anywhere in an argument: Payload's parser also takes the command out of --_=migrate:fresh.
    ...DESTRUCTIVE_COMMANDS.filter((command) => argv.some((argument) => argument.includes(command))),
  ]
  if (asked.length === 0 || (env.DATABASE_URL && approved.has(env.DATABASE_URL))) return
  throw new Error(
    `Refusing ${asked.join(', ')}: only the test database may be erased or rebuilt, and only after pnpm test has checked it.`,
  )
}
