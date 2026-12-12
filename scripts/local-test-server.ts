/**
 * A second PostgreSQL server on this computer, used only by the tests. It never signs in with
 * DATABASE_URL and never touches the PostgreSQL service already installed.
 *
 *   pnpm tsx scripts/local-test-server.ts create    make it, or run the setup again on one this script made
 *   pnpm tsx scripts/local-test-server.ts start     start it again after a restart of the computer
 *
 * The server lives in C:\zeus_pg_test; --dir <folder> uses another folder.
 */
import 'dotenv/config'

import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir, userInfo } from 'node:os'
import path from 'node:path'

import { dropPostgresClientSettings, loginOf, testTargetProblems } from '../src/lib/test-database'
import { setUpTestDatabase, withoutSecrets } from './test-database-setup'

const PG_BIN = 'C:\\Program Files\\PostgreSQL\\18\\bin'
const ADMIN = 'zi_test_admin'

dropPostgresClientSettings(process.env)

const [command, ...options] = process.argv.slice(2)
const dirOption = options.indexOf('--dir')
const dir = path.resolve(dirOption >= 0 ? (options[dirOption + 1] ?? '') : 'C:\\zeus_pg_test')
const passwordFile = path.join(dir, 'zi-admin-password.txt')

function localPort(): string {
  let url: URL | undefined
  try {
    url = new URL(process.env.DATABASE_URL_TEST ?? '')
  } catch {
    url = undefined
  }
  if (!url || !['127.0.0.1', 'localhost'].includes(url.hostname) || !url.port || url.port === '5432') {
    throw new Error('DATABASE_URL_TEST must point at 127.0.0.1 with a port other than 5432, for example 55433.')
  }
  return url.port
}

const pgProgram = (name: string) => path.join(PG_BIN, `${name}.exe`)

function start(port: string): void {
  if (!existsSync(path.join(dir, 'PG_VERSION'))) throw new Error(`There is no test server in ${dir}. Run "create".`)
  if (spawnSync(pgProgram('pg_ctl'), ['status', '-D', dir], { stdio: 'ignore' }).status === 0) {
    console.log(`The test server in ${dir} is already running.`)
    return
  }
  const log = path.join(dir, 'server.log')
  const result = spawnSync(pgProgram('pg_ctl'), ['-D', dir, '-o', `-h 127.0.0.1 -p ${port}`, '-l', log, '-w', 'start'], {
    stdio: 'ignore', // the server keeps any pipe open, which would make this wait forever
  })
  if (result.status !== 0) throw new Error(`The test server did not start. See ${log}.`)
  console.log(`OK  test server running on 127.0.0.1:${port}`)
}

/**
 * Leaves the server's folder, with its password file, to this Windows account and the system. A new
 * folder under C:\ would otherwise be readable by every account on the computer.
 */
function makePrivate(folder: string): void {
  mkdirSync(folder, { recursive: true })
  if (process.platform !== 'win32') return chmodSync(folder, 0o700)
  const account = process.env.USERDOMAIN ? `${process.env.USERDOMAIN}\\${userInfo().username}` : userInfo().username
  // S-1-5-18 is the Windows system account.
  const args = [folder, '/inheritance:r', '/grant:r', `${account}:(OI)(CI)F`, '*S-1-5-18:(OI)(CI)F']
  const result = spawnSync('icacls', args, { encoding: 'utf8' })
  if (result.status !== 0) throw new Error(`Could not make ${folder} private: ${result.stderr || result.stdout}`)
}

function initialise(): void {
  makePrivate(dir)
  const password = randomBytes(32).toString('hex')
  const handOver = path.join(tmpdir(), `zi-${randomBytes(8).toString('hex')}`)
  writeFileSync(handOver, password, { mode: 0o600 })
  try {
    // -E UTF8 is required: without it this computer makes a WIN1252 server, which cannot store some watch titles.
    const result = spawnSync(
      pgProgram('initdb'),
      ['-D', dir, '-E', 'UTF8', '--no-locale', '-U', ADMIN, '--auth=scram-sha-256', `--pwfile=${handOver}`],
      { encoding: 'utf8' },
    )
    if (result.status !== 0) throw new Error(`initdb failed: ${result.stderr}`)
  } finally {
    rmSync(handOver, { force: true })
  }
  writeFileSync(passwordFile, password, { mode: 0o600 })
  console.log(`OK  made a new UTF-8 server in ${dir}`)
}

async function create(): Promise<void> {
  const problems = testTargetProblems(process.env)
  if (problems.length > 0) throw new Error(`Fix .env first: ${problems.join('; ')}`)
  const port = localPort()
  if (existsSync(path.join(dir, 'PG_VERSION'))) {
    if (!existsSync(passwordFile)) {
      throw new Error(`${dir} holds a server this script did not make. Nothing was changed. Use "start".`)
    }
  } else {
    if (existsSync(dir) && readdirSync(dir).length > 0) throw new Error(`${dir} is not empty. Nothing was changed.`)
    initialise()
  }
  start(port)
  const password = readFileSync(passwordFile, 'utf8').trim()
  await setUpTestDatabase({
    adminUrl: `postgres://${ADMIN}:${encodeURIComponent(password)}@127.0.0.1:${port}/postgres`,
    testUrl: process.env.DATABASE_URL_TEST!,
    testDatabase: process.env.ZI_TEST_DB_NAME!,
    mainUser: loginOf(process.env.DATABASE_URL!),
  })
}

try {
  if (command === 'create') await create()
  else if (command === 'start') start(localPort())
  else throw new Error('Say what to do: create or start.')
} catch (error) {
  console.error(withoutSecrets(error))
  process.exitCode = 1
}
