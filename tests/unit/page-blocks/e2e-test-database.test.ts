import { describe, expect, it } from 'vitest'

import { useTestDatabase } from '../../e2e/page-blocks/test-database'

// The browser tests switch the worker to the test database before they reach Payload. Playwright runs several test
// files in one worker, so the switch is asked for more than once: the second time the settings already name the test
// database, and the full check (rightly) reads that as "the test address names the main database". The switch must
// happen once per worker, and any later change to the settings must still be refused. Made-up addresses only.
const pg = (user: string, password: string, database: string) =>
  ['postgres', '://', user, ':', password, '@', 'localhost', ':5432/', database].join('')

const settings = () => ({
  DATABASE_URL: pg('zi_main', 'pw', 'zi_local'),
  DATABASE_URL_TEST: pg('zi_tester', 'pw2', 'zi_local_test'),
  ZI_TEST_DB_NAME: 'zi_local_test',
  PGPASSWORD: 'made-up',
  PATH: 'C:/made-up',
})

describe('useTestDatabase', () => {
  it('points the worker at the test database and drops the PG* settings', () => {
    const env: Record<string, string | undefined> = settings()
    useTestDatabase(env, {})
    expect(env.DATABASE_URL).toBe(pg('zi_tester', 'pw2', 'zi_local_test'))
    expect(env.PGPASSWORD).toBeUndefined()
  })

  it('can be asked again in the same worker (the next test file) without failing', () => {
    const env: Record<string, string | undefined> = settings()
    const worker = {}
    useTestDatabase(env, worker)
    const after = { ...env }
    expect(() => useTestDatabase(env, worker)).not.toThrow()
    expect(env).toEqual(after)
  })

  it('still refuses bad settings the first time', () => {
    const env = { ...settings(), DATABASE_URL_TEST: pg('zi_main', 'pw', 'zi_local_test') }
    expect(() => useTestDatabase(env, {})).toThrow()
  })

  it('refuses a later call when the settings changed after the switch', () => {
    const env: Record<string, string | undefined> = settings()
    const worker = {}
    useTestDatabase(env, worker)
    env.DATABASE_URL = pg('zi_main', 'pw', 'zi_local')
    expect(() => useTestDatabase(env, worker)).toThrow(/changed/)
  })

  it('refuses a later call when a PG* setting came back after the switch', () => {
    const env: Record<string, string | undefined> = settings()
    const worker = {}
    useTestDatabase(env, worker)
    env.PGHOST = 'made-up-host'
    expect(() => useTestDatabase(env, worker)).toThrow(/changed/)
  })

  it('allows a harmless setting that Playwright or Payload adds after the switch', () => {
    // Playwright sets this while it compiles a file inside the worker (playwright/lib/common/index.js, transformHook).
    const env: Record<string, string | undefined> = settings()
    const worker = {}
    useTestDatabase(env, worker)
    env.BROWSERSLIST_IGNORE_OLD_DATA = 'true'
    expect(() => useTestDatabase(env, worker)).not.toThrow()
    expect(env.DATABASE_URL).toBe(pg('zi_tester', 'pw2', 'zi_local_test'))
  })

  it('refuses a later call when an erase setting appears after the switch', () => {
    const env: Record<string, string | undefined> = settings()
    const worker = {}
    useTestDatabase(env, worker)
    env.PAYLOAD_DROP_DATABASE = 'true'
    expect(() => useTestDatabase(env, worker)).toThrow(/changed/)
  })

  it('refuses a later call when the test address was changed to the main login after the switch', () => {
    const env: Record<string, string | undefined> = settings()
    const worker = {}
    useTestDatabase(env, worker)
    env.DATABASE_URL_TEST = pg('zi_main', 'pw', 'zi_local_test')
    env.DATABASE_URL = env.DATABASE_URL_TEST
    expect(() => useTestDatabase(env, worker)).toThrow()
  })

  it('keeps its state on the worker itself by default', () => {
    const env: Record<string, string | undefined> = settings()
    const key = Symbol.for('zi.e2e.test-database-switch')
    try {
      useTestDatabase(env)
      expect(() => useTestDatabase(env)).not.toThrow()
      expect(key in globalThis).toBe(true)
    } finally {
      delete (globalThis as Record<symbol, unknown>)[key]
    }
  })

  it('never repeats an address or a password when it refuses', () => {
    const env: Record<string, string | undefined> = settings()
    const worker = {}
    useTestDatabase(env, worker)
    env.DATABASE_URL = pg('zi_main', 'pw', 'zi_local')
    let message = ''
    try {
      useTestDatabase(env, worker)
    } catch (error) {
      message = String(error)
    }
    expect(message).not.toContain('pw')
    expect(message).not.toContain('postgres://')
  })
})
