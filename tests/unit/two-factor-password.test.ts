import { pbkdf2Sync } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { passwordMatches } from '@/auth/two-factor/password'

// B-1.16 pre-gate finding 5: the two-factor hook checks the password itself before it says anything about two-factor
// (src/auth/two-factor/password.ts). These are the three hash formats Payload 3.95 reads; the integration test
// two-factor-password-first.int.test.ts checks the format Payload really writes. Made-up passwords and salts only.
const SALT = 'a1b2c3d4e5f60718293a4b5c6d7e8f90'
const PASSWORD = 'long-enough-password-1'
const hex = (iterations: number, keyLength: number, password = PASSWORD) =>
  pbkdf2Sync(password, SALT, iterations, keyLength, 'sha256').toString('hex')

describe('passwordMatches', () => {
  it('reads the 100k-round format', async () => {
    const hash = `pbkdf2-sha256-100k-v1:${hex(100_000, 32)}`
    expect(await passwordMatches({ hash, salt: SALT }, PASSWORD)).toBe(true)
    expect(await passwordMatches({ hash, salt: SALT }, 'wrong-password-000')).toBe(false)
  })

  it('reads the 600k-round format', async () => {
    const hash = `pbkdf2-sha256-v1:${hex(600_000, 32)}`
    expect(await passwordMatches({ hash, salt: SALT }, PASSWORD)).toBe(true)
    expect(await passwordMatches({ hash, salt: SALT }, 'wrong-password-000')).toBe(false)
  })

  it('reads the older unprefixed 25,000-round format', async () => {
    const hash = hex(25_000, 512)
    expect(await passwordMatches({ hash, salt: SALT }, PASSWORD)).toBe(true)
    expect(await passwordMatches({ hash, salt: SALT }, 'wrong-password-000')).toBe(false)
  })

  it('the wrong salt does not match', async () => {
    const hash = `pbkdf2-sha256-100k-v1:${hex(100_000, 32)}`
    expect(await passwordMatches({ hash, salt: 'f'.repeat(32) }, PASSWORD)).toBe(false)
  })

  it('says no to anything it cannot read: a format it does not know, a cut hash, missing or non-text values', async () => {
    const good = hex(100_000, 32)
    expect(await passwordMatches({ hash: `argon2id-v9:${good}`, salt: SALT }, PASSWORD)).toBe(false)
    expect(await passwordMatches({ hash: `pbkdf2-sha256-100k-v1:${good.slice(0, 40)}`, salt: SALT }, PASSWORD)).toBe(false)
    expect(await passwordMatches({ hash: `pbkdf2-sha256-100k-v1:${'z'.repeat(64)}`, salt: SALT }, PASSWORD)).toBe(false)
    expect(await passwordMatches({ hash: null, salt: SALT }, PASSWORD)).toBe(false)
    expect(await passwordMatches({ hash: `pbkdf2-sha256-100k-v1:${good}`, salt: undefined }, PASSWORD)).toBe(false)
    expect(await passwordMatches({ hash: `pbkdf2-sha256-100k-v1:${good}`, salt: SALT }, undefined)).toBe(false)
    expect(await passwordMatches({ hash: `pbkdf2-sha256-100k-v1:${good}`, salt: SALT }, 12345)).toBe(false)
    expect(await passwordMatches({ hash: `pbkdf2-sha256-100k-v1:${good}`, salt: SALT }, '')).toBe(false)
  })
})

describe('the Payload version these formats were copied from', () => {
  it('is 3.95: a Payload upgrade must re-check password.ts against Payload\'s own hash code first', () => {
    // Read from the installed package; a new hash format after an upgrade would otherwise stop every sign-in with
    // two-factor on (safe, but nobody could sign in).
    const file = join(process.cwd(), 'node_modules', 'payload', 'package.json')
    const { version } = JSON.parse(readFileSync(file, 'utf8')) as { version: string }
    expect(version).toMatch(/^3\.95\./)
  })
})
