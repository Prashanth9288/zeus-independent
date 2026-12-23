import { expect, it } from 'vitest'

import { restoreArgs } from '@/lib/restore'
import { approveReset } from '@/lib/test-database'

// Made-up addresses only, built here so no file holds a whole address with a password in it.
// approveReset keeps its list for the whole file, so each test uses its own address.
// A made-up password, built from parts so no line looks like a password to a secret scanner.
const PW = ['restore', 'secret'].join('-')
const address = (user: string, rest: string, secret = PW) => ['postgres://', user, ':', secret, '@', rest].join('')
// The same address without its password: the only form pg_restore may see on its command line.
const bare = (user: string, rest: string) => ['postgres://', user, '@', rest].join('')
const main = address('zi_admin', 'db.example.com:5432/zi_main?sslmode=require')
const renderLike = address('zi_tester', 'db.example.com/zi_test?sslmode=require')
const port5432 = address('zi_tester', 'localhost:5432/zi_test')
const local = address('zi_tester', '127.0.0.1:55433/zi_test')
const emptyFile = address('zi_tester', '127.0.0.1:55434/zi_test')

it('refuses to restore into an address that has not passed the test-database check', () => {
  expect(() => restoreArgs(main, 'copy.dump')).toThrow(/test database/i)
  expect(() => restoreArgs(local, 'copy.dump')).toThrow(/test database/i)
  expect(() => restoreArgs(renderLike, 'copy.dump')).toThrow(/test database/i)
  expect(() => restoreArgs(port5432, 'copy.dump')).toThrow(/test database/i)
  expect(() => restoreArgs('', 'copy.dump')).toThrow(/test database/i)
})

it('restores only into the approved address, with exactly the safe arguments', () => {
  approveReset(local)
  expect(restoreArgs(local, 'copy.dump')).toEqual({
    args: ['--no-owner', '--no-privileges', '--exit-on-error', '--no-password', `--dbname=${bare('zi_tester', '127.0.0.1:55433/zi_test')}`, 'copy.dump'],
    env: { PGPASSWORD: PW },
  })
  // Approving one address approves no other, not even the same database on another port or host spelling.
  expect(() => restoreArgs(main, 'copy.dump')).toThrow(/test database/i)
  expect(() => restoreArgs(local.replace('55433', '5432'), 'copy.dump')).toThrow(/test database/i)
  expect(() => restoreArgs(local.replace('127.0.0.1', 'localhost'), 'copy.dump')).toThrow(/test database/i)
  expect(() => restoreArgs(`${local}?sslmode=require`, 'copy.dump')).toThrow(/test database/i)
})

it('accepts a Render-like address once it has been approved', () => {
  expect(() => restoreArgs(renderLike, 'copy.dump')).toThrow(/test database/i)
  approveReset(renderLike)
  expect(restoreArgs(renderLike, 'data/backups/main.dump')).toEqual({
    args: [
      '--no-owner',
      '--no-privileges',
      '--exit-on-error',
      '--no-password',
      `--dbname=${bare('zi_tester', 'db.example.com/zi_test?sslmode=require')}`,
      'data/backups/main.dump',
    ],
    env: { PGPASSWORD: PW },
  })
})

it('accepts an approved address on port 5432 and passes it on unchanged apart from the password', () => {
  approveReset(port5432)
  const { args } = restoreArgs(port5432, 'copy.dump')
  expect(args).toEqual(['--no-owner', '--no-privileges', '--exit-on-error', '--no-password', `--dbname=${bare('zi_tester', 'localhost:5432/zi_test')}`, 'copy.dump'])
})

it('never puts the password on the command line: it reaches pg_restore only through PGPASSWORD', () => {
  approveReset(local)
  const { args, env } = restoreArgs(local, 'copy.dump')
  for (const arg of args) {
    expect(arg).not.toContain(PW)
    expect(arg).not.toContain(local)
  }
  expect(args).toContain('--no-password')
  expect(env).toEqual({ PGPASSWORD: PW })
})

it('takes a percent-encoded password out whole and hands it over decoded', () => {
  const plain = ['p', 'ss'].join('@')
  const encoded = address('zi_tester', '127.0.0.1:55435/zi_test', ['p', 'ss'].join('%40'))
  approveReset(encoded)
  const { args, env } = restoreArgs(encoded, 'copy.dump')
  expect(args.join(' ')).not.toContain(plain)
  expect(args.join(' ')).not.toContain(['p', 'ss'].join('%40'))
  expect(args).toContain(`--dbname=${bare('zi_tester', '127.0.0.1:55435/zi_test')}`)
  expect(env).toEqual({ PGPASSWORD: plain })
})

it('never asks pg_restore to create, drop or clean a database', () => {
  approveReset(local)
  const { args } = restoreArgs(local, 'copy.dump')
  for (const flag of ['--create', '-C', '--clean', '-c', '--if-exists', '--single-transaction']) {
    expect(args).not.toContain(flag)
  }
})

it('refuses an empty file name, which would make pg_restore read from standard input', () => {
  approveReset(emptyFile)
  expect(() => restoreArgs(emptyFile, '')).toThrow(/file/i)
  expect(() => restoreArgs(emptyFile, '   ')).toThrow(/file/i)
})

it('refuses a file name that pg_restore would read as an option', () => {
  approveReset(local)
  expect(() => restoreArgs(local, '--create')).toThrow(/file/i)
  expect(() => restoreArgs(local, '-c')).toThrow(/file/i)
})

it('checks the address before the file name and never repeats the address in its message', () => {
  let message = ''
  try {
    restoreArgs(main, '')
  } catch (error) {
    message = (error as Error).message
  }
  expect(message).toMatch(/test database/i)
  expect(message).not.toContain(main)
  expect(message).not.toContain('zi_admin')
})
