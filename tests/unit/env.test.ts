import { describe, expect, it } from 'vitest'

import { readEnv, readServerUrl } from '@/lib/env'

// A database on this computer needs no ?sslmode (see the encryption tests below).
const good = { DATABASE_URL: 'postgres://u:p@127.0.0.1/zi', PAYLOAD_SECRET: 'x'.repeat(32) }

describe('readEnv', () => {
  it('returns both values', () => {
    expect(readEnv(good)).toEqual({ databaseUrl: good.DATABASE_URL, payloadSecret: good.PAYLOAD_SECRET })
  })
  it('names every missing variable', () => {
    expect(() => readEnv({})).toThrow(/DATABASE_URL.*PAYLOAD_SECRET/s)
  })
  it('refuses a secret shorter than 32 characters', () => {
    expect(() => readEnv({ ...good, PAYLOAD_SECRET: 'x'.repeat(31) })).toThrow(/PAYLOAD_SECRET.*32/s)
  })
  it('never puts a secret value in the error', () => {
    let message = ''
    try {
      readEnv({ PAYLOAD_SECRET: 'short-s3cret' })
    } catch (e) {
      message = String(e)
    }
    expect(message).toContain('PAYLOAD_SECRET')
    expect(message).not.toContain('short-s3cret')
  })
  it.each([
    '   ', 'abc', 'mysql://u:p@host/zi', 'https://host/zi', '<External URL>?sslmode=require',
    '"postgres://u:p@host/zi"', 'postgres://u:p@host', 'postgres://u:p@host/zi?host=elsewhere',
    'postgres://u:p@host/zi?user=other', ' postgres://u:p@host/zi',
    'postgres://u:p@host/zi"', 'postgres://u:<password>@host/zi', 'postgres:///zi',
    'postgres://u:p@host/zi?port=1', 'postgres://u:p@host/zi?password=x',
  ])('refuses a malformed DATABASE_URL: %s', (url) => {
    expect(() => readEnv({ ...good, DATABASE_URL: url })).toThrow(/DATABASE_URL/)
  })
  it.each([' '.repeat(40), '<paste-a-long-random-string-here>'])('refuses a blank or placeholder secret', (secret) => {
    expect(() => readEnv({ ...good, PAYLOAD_SECRET: secret })).toThrow(/PAYLOAD_SECRET/)
  })
  it('never puts a database password in the error', () => {
    let message = ''
    try {
      readEnv({ ...good, DATABASE_URL: 'postgres://u:s3cr3t-pass@host/zi?host=elsewhere' })
    } catch (e) {
      message = String(e)
    }
    expect(message).toContain('DATABASE_URL')
    expect(message).not.toContain('s3cr3t-pass')
  })
})

// B7 at start-up: the app itself (not only the test helpers) refuses an unencrypted address to another computer.
describe('readEnv: a database on another computer must be encrypted', () => {
  const start = (DATABASE_URL: string) => readEnv({ ...good, DATABASE_URL })
  it.each([
    'postgres://u:p@db.example.com/zi?sslmode=require',
    'postgres://u:p@db.example.com:5432/zi?sslmode=verify-full',
    'postgres://u:p@127.0.0.1:5432/zi_local',
    'postgres://u:p@localhost/zi_local',
    'postgres://u:p@[::1]/zi_local',
    'postgres://u:p@127.0.0.1/zi_local?sslmode=disable',
    // Built at run time (B-1.11): a remote address with a password never sits in a file as one string.
    ['postgres', '://user:', 'pw', '@', 'dpg-abc.oregon-postgres.render.com', '/zi_main?sslmode=require'].join(''),
  ])('accepts %s', (url) => {
    expect(start(url).databaseUrl).toBe(url)
  })
  it.each([
    ['no sslmode', 'postgres://u:p@db.example.com/zi'],
    ['sslmode=disable', 'postgres://u:p@db.example.com/zi?sslmode=disable'],
    ['sslmode=prefer', 'postgres://u:p@db.example.com/zi?sslmode=prefer'],
    ['sslmode=allow', 'postgres://u:p@db.example.com/zi?sslmode=allow'],
    ['sslmode=no-verify', 'postgres://u:p@db.example.com/zi?sslmode=no-verify'],
    ['a libpq switch that turns off the certificate check', 'postgres://u:p@db.example.com/zi?uselibpqcompat=true&sslmode=require'],
    ['sslmode given twice (the driver uses the last)', 'postgres://u:p@db.example.com/zi?sslmode=require&sslmode=disable'],
    ['sslmode given twice on this computer', 'postgres://u:p@127.0.0.1/zi?sslmode=require&sslmode=disable'],
    ['any other setting after ?', 'postgres://u:p@db.example.com/zi?sslmode=require&options=-c'],
    // A stray % or a space makes the driver re-encode the whole address, so it no longer reads ssl%6Dode as sslmode
    // and connects without encryption. Built at run time so the text is not mistaken for a real address.
    ['a stray % in the password', ['postgres://u:p', '%zz', '@db.example.com/zi?ssl%6Dode=require'].join('')],
    ['a space in the password', ['postgres://u:p', ' ', 'q@db.example.com/zi?ssl%6Dode=require'].join('')],
    ['an encoded setting name', 'postgres://u:p@db.example.com/zi?ssl%6Dode=require'],
  ])('refuses %s', (_why, url) => {
    expect(() => start(url)).toThrow(/DATABASE_URL/)
  })
  it('never puts the password in the error', () => {
    expect(() => start('postgres://u:s3cr3t-pass@db.example.com/zi')).toThrow(/^(?!.*s3cr3t-pass).*DATABASE_URL/s)
  })
})

describe('readServerUrl (where the admin lives; decides which sites may send the login cookie)', () => {
  const local = ['http://127.0.0.1:3000', 'http://localhost:3000']

  it.each([{}, { ZI_SERVER_URL: undefined }, { ZI_SERVER_URL: '' }])('unset means this computer only: %j', (source) => {
    expect(readServerUrl(source)).toEqual({ serverURL: '', csrf: local })
  })
  it.each([
    ['https://admin.example.com', 'https://admin.example.com'],
    ['https://admin.example.com:8443', 'https://admin.example.com:8443'],
    ['http://localhost:3000', 'http://localhost:3000'],
    ['http://127.0.0.1:3001', 'http://127.0.0.1:3001'],
  ])('accepts %s and trusts that one address only', (value, origin) => {
    expect(readServerUrl({ ZI_SERVER_URL: value })).toEqual({ serverURL: origin, csrf: [origin] })
  })
  it.each([
    'admin.example.com', 'http://admin.example.com', 'https://admin.example.com/', 'https://admin.example.com/admin',
    'https://admin.example.com?x=1', 'https://admin.example.com#top', 'https://user:pw@admin.example.com',
    'ftp://admin.example.com', 'javascript:alert(1)', ' https://admin.example.com', 'https://admin.example.com ',
    '"https://admin.example.com"', "'https://admin.example.com'", '   ', '<your-admin-address>', 'https://',
  ])('refuses %j', (value) => {
    expect(() => readServerUrl({ ZI_SERVER_URL: value })).toThrow(/ZI_SERVER_URL/)
  })
  it('accepts the IPv6 loopback over plain http, like the other local addresses', () => {
    expect(readServerUrl({ ZI_SERVER_URL: 'http://[::1]:3000' })).toEqual({
      serverURL: 'http://[::1]:3000',
      csrf: ['http://[::1]:3000'],
    })
  })
  it.each([
    'http://localhost.evil.com:3000', 'http://127.0.0.1.evil.com', 'http://0.0.0.0:3000', 'http://192.168.1.5:3000',
    'http://localhostx:3000', 'https://ADMIN.example.com', 'https://admin.example.com:443',
  ])('does not treat %s as a local or well-formed address', (value) => {
    expect(() => readServerUrl({ ZI_SERVER_URL: value })).toThrow(/ZI_SERVER_URL/)
  })
  it('never puts what was typed in the error, since it could hold a password', () => {
    let message = ''
    try {
      readServerUrl({ ZI_SERVER_URL: 'https://admin:s3cr3t-pass@typed-host.invalid' })
    } catch (e) {
      message = String(e)
    }
    expect(message).toContain('ZI_SERVER_URL')
    expect(message).not.toContain('s3cr3t-pass')
    expect(message).not.toContain('typed-host.invalid')
  })
})
