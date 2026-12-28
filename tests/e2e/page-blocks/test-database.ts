import { e2eServerEnv } from '../../../scripts/e2e-guard'

type Env = Record<string, string | undefined>

const SWITCHED = Symbol.for('zi.e2e.test-database-switch')
type Worker = { [SWITCHED]?: Readonly<Record<string, string>> }

// The settings of the test database only, as the started server gets them: e2eServerEnv() throws unless they pass
// the integration tests' checks, and leaves out PG* settings and every setting that could erase or rebuild a database.
// Shared by the enquiry, compare and quality browser tests.
//
// Playwright runs several test files in one worker, so this is asked for more than once. Only the first call checks
// and switches: after the switch DATABASE_URL already names the test database, and the full check would (rightly)
// refuse that as "the test address names the main database". A later call passes only while the settings are exactly
// what the first call left; any change since, even one setting, is refused.
export function useTestDatabase(env: Env = process.env, worker: object = globalThis): void {
  const state = worker as Worker
  const switched = state[SWITCHED]
  if (switched) {
    const keys = Object.keys(env).filter((key) => env[key] !== undefined)
    const same = keys.length === Object.keys(switched).length && keys.every((key) => env[key] === switched[key])
    if (!same) throw new Error('pnpm test:e2e stopped: the test-database settings changed after the switch')
    return
  }
  const safe = e2eServerEnv(env)
  for (const key of Object.keys(env)) if (!(key in safe)) delete env[key]
  Object.assign(env, safe)
  state[SWITCHED] = Object.freeze({ ...safe })
}
