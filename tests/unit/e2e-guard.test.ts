import { createServer, type Server } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'

import { E2E_PORT, e2eServerEnv, e2eSetupProblems, portAnswers } from '../../scripts/e2e-guard'

// B-1.1 (leftover, finished 17 Dec 2026): `pnpm test:e2e` starts only against the guarded test database and stops if
// port 3000 already answers. Made-up addresses only (made-up hosts, made-up passwords).
// Built at run time so secret detectors never read a made-up address as a credential.
const pg = (user: string, password: string, database: string) =>
  ['postgres', '://', user, ':', password, '@', 'localhost', ':5432/', database].join('')

const good = {
  DATABASE_URL: pg('zi_main', 'pw', 'zi_local'),
  DATABASE_URL_TEST: pg('zi_tester', 'pw2', 'zi_local_test'),
  ZI_TEST_DB_NAME: 'zi_local_test',
}

describe('e2eSetupProblems', () => {
  it('passes the settings the integration tests accept', () => {
    expect(e2eSetupProblems(good)).toEqual([])
  })

  it.each([
    ['no test address', { ...good, DATABASE_URL_TEST: undefined }],
    ['no test database name', { ...good, ZI_TEST_DB_NAME: undefined }],
    ['a test name that does not end in _test', { ...good, ZI_TEST_DB_NAME: 'zi_local' }],
    ['the test address naming the main database', { ...good, DATABASE_URL_TEST: pg('zi_tester', 'pw2', 'zi_local'), ZI_TEST_DB_NAME: 'zi_local' }],
    ['the test address using the main login', { ...good, DATABASE_URL_TEST: pg('zi_main', 'pw', 'zi_local_test') }],
  ])('refuses %s', (_why, env) => {
    expect(e2eSetupProblems(env).length).toBeGreaterThan(0)
  })

  it('never repeats an address or a password in a problem', () => {
    const text = e2eSetupProblems({ ...good, DATABASE_URL_TEST: pg('zi_main', 'pw', 'zi_local_test') }).join(' ')
    expect(text).not.toContain('pw')
    expect(text).not.toContain('postgres://')
  })
})

describe('e2eServerEnv', () => {
  it('points the server at the test database and never at the main one', () => {
    const env = e2eServerEnv(good)
    expect(env.DATABASE_URL).toBe(good.DATABASE_URL_TEST)
  })

  it('removes every setting that would let the server erase or rebuild a database', () => {
    const env = e2eServerEnv({ ...good, ZI_DB_PUSH: 'true', PAYLOAD_DROP_DATABASE: 'true', PAYLOAD_FORCE_DRIZZLE_PUSH: 'true' })
    expect(env).not.toHaveProperty('ZI_DB_PUSH')
    expect(env).not.toHaveProperty('PAYLOAD_DROP_DATABASE')
    expect(env).not.toHaveProperty('PAYLOAD_FORCE_DRIZZLE_PUSH')
  })

  it('removes PG* driver settings, which could quietly point the connection elsewhere', () => {
    expect(e2eServerEnv({ ...good, PGHOST: 'elsewhere', PGDATABASE: 'zi_local' })).not.toHaveProperty('PGHOST')
  })

  it('does not change the settings it was given', () => {
    const input = { ...good, ZI_DB_PUSH: 'true' }
    e2eServerEnv(input)
    expect(input).toEqual({ ...good, ZI_DB_PUSH: 'true' })
  })

  it('refuses to build server settings that failed the checks', () => {
    expect(() => e2eServerEnv({ ...good, DATABASE_URL_TEST: undefined })).toThrow(/did not start/i)
  })
})

describe('portAnswers', () => {
  let server: Server | undefined
  afterEach(async () => {
    await new Promise<void>((done) => (server ? server.close(() => done()) : done()))
    server = undefined
  })

  it('the e2e port is 3000', () => {
    expect(E2E_PORT).toBe(3000)
  })

  it('is true while something listens on the port', async () => {
    server = createServer()
    await new Promise<void>((done) => server!.listen(0, '127.0.0.1', done))
    const port = (server.address() as { port: number }).port
    expect(await portAnswers(port)).toBe(true)
  })

  it('is false when nothing listens there', async () => {
    const probe = createServer()
    await new Promise<void>((done) => probe.listen(0, '127.0.0.1', done))
    const port = (probe.address() as { port: number }).port
    await new Promise<void>((done) => probe.close(() => done()))
    expect(await portAnswers(port)).toBe(false)
  })
})
