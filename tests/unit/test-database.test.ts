import { expect, it } from 'vitest'

import {
  approveReset,
  assertResetAllowed,
  dropPostgresClientSettings,
  liveTargetProblems,
  setupProblems,
  testTargetProblems,
} from '@/lib/test-database'

const main = 'postgres://zi_admin:main-secret@db.example.com:5432/zi_main?sslmode=require'
const test = 'postgres://zi_tester:test-secret@db.example.com:5432/zi_test?sslmode=require'
const env = { DATABASE_URL: main, DATABASE_URL_TEST: test, ZI_TEST_DB_NAME: 'zi_test' }

it('accepts a separate database that was designated for tests', () => {
  expect(testTargetProblems(env)).toEqual([])
})
it('accepts a test server on this computer without encryption', () => {
  const local = 'postgres://zi_tester:test-secret@127.0.0.1:55433/zi_test'
  expect(testTargetProblems({ ...env, DATABASE_URL_TEST: local })).toEqual([])
})
it('accepts a main server on this computer without encryption or with any sslmode, and verify-full on a remote one', () => {
  const localMain = 'postgres://zi_admin:main-secret@127.0.0.1:55444/zi_main'
  expect(testTargetProblems({ ...env, DATABASE_URL: localMain })).toEqual([])
  expect(testTargetProblems({ ...env, DATABASE_URL: `${localMain}?sslmode=prefer` })).toEqual([])
  expect(testTargetProblems({ ...env, DATABASE_URL: main.replace('sslmode=require', 'sslmode=verify-full') })).toEqual([])
})
it.each<[string, Record<string, string | undefined>]>([
  ['no test address', { DATABASE_URL_TEST: undefined }],
  ['no designated name', { ZI_TEST_DB_NAME: undefined }],
  ['no main address to compare with', { DATABASE_URL: undefined }],
  ['a bare word', { DATABASE_URL_TEST: 'zi_test' }],
  ['a leading space', { DATABASE_URL_TEST: ` ${test}` }],
  ['a space inside', { DATABASE_URL_TEST: test.replace('test-secret', 'test secret') }],
  // with a space or a stray % the driver re-encodes the whole address and reads it differently
  ['a stray %', { DATABASE_URL_TEST: test.replace('test-secret', 'test%zzsecret') }],
  ['a placeholder', { DATABASE_URL_TEST: '<test database address>' }],
  ['a web address', { DATABASE_URL_TEST: 'https://db.example.com/zi_test' }],
  ['no password', { DATABASE_URL_TEST: 'postgres://zi_tester@db.example.com/zi_test?sslmode=require' }],
  ['no database name', { DATABASE_URL_TEST: 'postgres://zi_tester:test-secret@db.example.com?sslmode=require' }],
  // '/zi_test?' and not '/zi_test': the shorter text also matches the start of '//zi_tester'
  ['an extra path part', { DATABASE_URL_TEST: test.replace('/zi_test?', '/zi_main/zi_test?') }],
  // the driver decodes an encoded host name, so it would not be the host this check compared
  ['an encoded host name', { DATABASE_URL_TEST: test.replace('db.example.com', 'db%2Eexample.com') }],
  ['a name other than the designated one', { ZI_TEST_DB_NAME: 'zi_other_test' }],
  ['a name without _test', { DATABASE_URL_TEST: test.replace('/zi_test?', '/zi_scratch?'), ZI_TEST_DB_NAME: 'zi_scratch' }],
  ['the main database', { DATABASE_URL_TEST: test.replace('/zi_test?', '/zi_main?'), ZI_TEST_DB_NAME: 'zi_main' }],
  ['a main database whose name ends in _test', { DATABASE_URL: main.replace('/zi_main', '/zi_test') }],
  ['the main login', { DATABASE_URL_TEST: test.replace('zi_tester:test-secret', 'zi_admin:main-secret') }],
  // the driver reads zi%5Fadmin as zi_admin, so login names are compared after decoding
  ['the main login, percent-encoded', { DATABASE_URL_TEST: test.replace('zi_tester:test-secret', 'zi%5Fadmin:main-secret') }],
  ['a login name that cannot be decoded', { DATABASE_URL_TEST: test.replace('zi_tester:', 'zi_tester%zz:') }],
  ['?host= pointing elsewhere', { DATABASE_URL_TEST: `${test}&host=other.example.com` }],
  ['an encoded ?host=', { DATABASE_URL_TEST: `${test}&h%6Fst=other.example.com` }],
  ['?port=', { DATABASE_URL_TEST: `${test}&port=6543` }],
  ['?user=', { DATABASE_URL_TEST: `${test}&user=zi_admin` }],
  ['?options=', { DATABASE_URL_TEST: `${test}&options=-c%20role%3Dzi_admin` }],
  ['encryption switched off', { DATABASE_URL_TEST: test.replace('sslmode=require', 'sslmode=disable') }],
  // the driver uses the last value, so a second one could switch encryption off
  ['sslmode given twice', { DATABASE_URL_TEST: `${test}&sslmode=disable` }],
  ['a remote test server without sslmode', { DATABASE_URL_TEST: test.replace('?sslmode=require', '') }],
  ['a remote main address without sslmode', { DATABASE_URL: main.replace('?sslmode=require', '') }],
  // the driver uses the last value, so a second one could switch encryption off on the main address too (B6)
  ['sslmode given twice on the main address', { DATABASE_URL: `${main}&sslmode=disable` }],
  // The two "given twice" rows above would still be refused with the one-sslmode rule removed, because `disable` is
  // not an encrypted mode. In the next three only that rule can refuse: both values are encrypted, or the main
  // server is on this computer and needs no encryption (B6).
  ['sslmode given twice on the test address, both values encrypted', { DATABASE_URL_TEST: `${test}&sslmode=verify-full` }],
  ['sslmode given twice on the main address, both values encrypted', { DATABASE_URL: `${main}&sslmode=verify-full` }],
  [
    'sslmode given twice on a main address on this computer',
    { DATABASE_URL: 'postgres://zi_admin:main-secret@127.0.0.1:55444/zi_main?sslmode=require&sslmode=disable' },
  ],
  // a remote main address must be encrypted, as the refusal message says (B7)
  ['a remote main address with sslmode=prefer', { DATABASE_URL: main.replace('sslmode=require', 'sslmode=prefer') }],
  ['a remote main address with sslmode=allow', { DATABASE_URL: main.replace('sslmode=require', 'sslmode=allow') }],
  ['a remote main address with sslmode=disable', { DATABASE_URL: main.replace('sslmode=require', 'sslmode=disable') }],
  ['a remote main address with sslmode=verify-ca', { DATABASE_URL: main.replace('sslmode=require', 'sslmode=verify-ca') }],
  ['a redirected main address', { DATABASE_URL: `${main}&host=127.0.0.1` }],
  // each of the next four is caught by one rule only, so removing that rule fails a test
  ['a main address whose only setting redirects it', { DATABASE_URL: main.replace('?sslmode=require', '?host=other.example.com') }],
  ['a stray % after the address', { DATABASE_URL: `${main}#%zz` }],
  ['a scheme other than postgres', { DATABASE_URL_TEST: test.replace('postgres:', 'mysql:') }],
  // the driver reads zi%5Ftest as zi_test, which would hide that the main database is the test one
  ['an encoded main database name', { DATABASE_URL: main.replace('/zi_main', '/zi%5Ftest') }],
])('refuses %s', (_why, change) => {
  expect(testTargetProblems({ ...env, ...change })).not.toEqual([])
})
it('never repeats a password in a message', () => {
  const messages = testTargetProblems({ ...env, DATABASE_URL_TEST: `${test}&host=x`, DATABASE_URL: 'broken' }).join(' ')
  expect(messages).not.toMatch(/test-secret|main-secret/)
})

const live = { db: 'zi_test', role: 'zi_tester', role_is_limited: true, role_does_not_own_database: true,
  role_does_not_own_marker: true, role_cannot_change_marker: true, marker_names_this_database: true }
const expected = { database: 'zi_test', mainUser: 'zi_admin' }

it('passes the live check for the limited login on the marked database', () => {
  expect(liveTargetProblems(live, expected)).toEqual([])
})
it.each([
  { db: 'zi_main' }, { role: 'zi_admin' }, { role_is_limited: false }, { role_does_not_own_database: false },
  { role_does_not_own_marker: false }, { role_cannot_change_marker: false }, { marker_names_this_database: false },
])('fails the live check when %o', (change) => {
  expect(liveTargetProblems({ ...live, ...change }, expected)).not.toEqual([])
})

it('refuses to erase or rebuild anything that has not passed the live check', () => {
  for (const flag of ['PAYLOAD_DROP_DATABASE', 'PAYLOAD_FORCE_DRIZZLE_PUSH', 'ZI_DB_PUSH']) {
    expect(() => assertResetAllowed({ DATABASE_URL: main, [flag]: 'true' }, [])).toThrow(/test database/i)
  }
  for (const command of ['migrate:fresh', 'migrate:reset', 'migrate:refresh', 'migrate:down']) {
    expect(() => assertResetAllowed({ DATABASE_URL: main }, ['payload', command])).toThrow(/test database/i)
  }
})
it('catches a destructive command however it is written', () => {
  // Payload's argument parser also takes the command out of --_=… and --_.0=…
  for (const argument of ['--_=migrate:fresh', '--_.0=migrate:reset']) {
    expect(() => assertResetAllowed({ DATABASE_URL: main }, ['payload', argument])).toThrow(/test database/i)
  }
})
it('lets no PG* variable fill a gap in an address', () => {
  const settings = { PGPORT: '6543', PGHOST: 'other.example.com', pgpassword: 'x', PATH: 'kept' }
  dropPostgresClientSettings(settings)
  expect(settings).toEqual({ PATH: 'kept' })
})
it('allows it only for the exact address that passed', () => {
  approveReset(test)
  expect(() => assertResetAllowed({ DATABASE_URL: test, ZI_DB_PUSH: 'true', PAYLOAD_DROP_DATABASE: 'true' }, [])).not.toThrow()
  expect(() => assertResetAllowed({ DATABASE_URL: main, PAYLOAD_DROP_DATABASE: 'true' }, [])).toThrow(/test database/i)
})
it('does nothing when no destructive setting is present', () => {
  expect(() => assertResetAllowed({ DATABASE_URL: main }, ['next', 'dev'])).not.toThrow()
})

const agreed = ['--change-main-server']
it('runs the Render setup only when told to', () => {
  expect(setupProblems(env, agreed)).toEqual([])
  expect(setupProblems(env, [])).not.toEqual([])
})
it('applies every address check to the Render setup too', () => {
  const mainAsTest = { ...env, DATABASE_URL_TEST: test.replace('/zi_test?', '/zi_main?'), ZI_TEST_DB_NAME: 'zi_main' }
  expect(setupProblems(mainAsTest, agreed)).not.toEqual([])
})
it.each([
  ['a test server on this computer', 'postgres://zi_tester:test-secret@127.0.0.1:55433/zi_test'],
  ['another port', test.replace(':5432/', ':5433/')],
  ['another host', test.replace('db.example.com', 'other.example.com')],
])('never signs in with DATABASE_URL to set up %s', (_why, address) => {
  expect(setupProblems({ ...env, DATABASE_URL_TEST: address }, agreed)).not.toEqual([])
})
