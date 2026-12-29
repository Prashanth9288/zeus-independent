import { e2eServerEnv } from '../../../scripts/e2e-guard'

type Env = Record<string, string | undefined>

const SWITCHED = Symbol.for('zi.e2e.test-database-switch')
type Worker = { [SWITCHED]?: Readonly<{ mainUrl: string | undefined }> }

// The settings of the test database only, as the started server gets them: e2eServerEnv() throws unless they pass
// the integration tests' checks, and leaves out PG* settings and every setting that could erase or rebuild a database.
// Shared by the enquiry, compare and quality browser tests.
//
// Playwright runs several test files in one worker, so this is asked for more than once. After the first switch
// DATABASE_URL already names the test database, and running the check on that (rightly) fails as "the test address
// names the main database". So the first call remembers the main address it replaced (in this process only, never
// printed), and every later call runs the same full check again with that address put back. A later call passes only
// when the check still passes, DATABASE_URL is still the address the check picks, and no setting the check would
// leave out (a PG* or an erase setting) has come back. A harmless new setting, such as the one Playwright adds while
// it compiles a file in the worker, is allowed.
export function useTestDatabase(env: Env = process.env, worker: object = globalThis): void {
  const state = worker as Worker
  const switched = state[SWITCHED]
  if (switched) {
    const safe = e2eServerEnv({ ...env, DATABASE_URL: switched.mainUrl })
    const kept = Object.keys(env).every((key) => env[key] === undefined || key in safe)
    if (!kept || env.DATABASE_URL !== safe.DATABASE_URL) {
      throw new Error('pnpm test:e2e stopped: the test-database settings changed after the switch')
    }
    return
  }
  const mainUrl = env.DATABASE_URL
  const safe = e2eServerEnv(env)
  for (const key of Object.keys(env)) if (!(key in safe)) delete env[key]
  Object.assign(env, safe)
  state[SWITCHED] = Object.freeze({ mainUrl })
}
