import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

// B-1.11: the secret scanner (scripts/check-secrets.mjs, `pnpm check:secrets`). Every fake secret below is built at run
// time and written only into a temporary Git repository, never into this one, so this file holds none.
const SCRIPT = resolve('scripts/check-secrets.mjs')
const PASSWORD = ['not', 'a', 'real', 'pw', '42'].join('-')
const url = (host: string) => ['postgres', '://zi_user:', PASSWORD, '@', host, ':5432/zi'].join('')
const shopify = (kind: 'at' | 'ss') => `shp${kind}_${'ab12'.repeat(8)}`
const keyBlock = ['-----BEGIN', 'RSA PRIVATE KEY-----'].join(' ') + '\nMIIB\n' + ['-----END', 'RSA PRIVATE KEY-----'].join(' ')

const repos: string[] = []
afterEach(() => {
  for (const dir of repos.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.test', '-c', 'commit.gpgsign=false', ...args], {
    cwd,
    stdio: 'pipe',
  })

/** A temporary repository with these files committed (one commit per entry of `commits`). */
function repo(...commits: Record<string, string | Buffer>[]): string {
  const dir = mkdtempSync(join(tmpdir(), 'zi-secrets-'))
  repos.push(dir)
  git(dir, 'init', '-q')
  commits.forEach((files, n) => {
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true })
      writeFileSync(join(dir, path), content)
    }
    git(dir, 'add', '-A')
    git(dir, 'commit', '-q', '--allow-empty', '-m', `commit ${n}`)
  })
  return dir
}

const scan = (cwd: string, ...args: string[]) => {
  const run = spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: 'utf8' })
  return { code: run.status, out: `${run.stdout}${run.stderr}` }
}

// Each test makes a real Git repository and runs Git several times: slow on Windows, so a longer limit per test.
describe('check:secrets', { timeout: 30_000 }, () => {
  it('passes a repository whose only connection strings use the made-up hosts', () => {
    const dir = repo({
      'tests/env.test.ts': ['host', 'localhost', '127.0.0.1', '[::1]', 'db.example.com'].map((h) => `const a = '${url(h)}'`).join('\n'),
      'docs/a.md': 'postgres://zi_user@db.render.com:5432/zi has no password, so it is not a finding',
      '.env.example': '# --- B ---\nDATABASE_URL=\nPAYLOAD_SECRET=\n',
    })
    const { code, out } = scan(dir)
    expect(out).toMatch(/PASS/)
    expect(code).toBe(0)
  })

  it.each(['db.render.com', 'dpg-abc.oregon-postgres.render.com', 'example.com', '10.0.0.5', 'localhost.evil.test'])(
    'fails on a connection string with a password and the host %s, naming the file and line but never the password',
    (host) => {
      const dir = repo({ 'src/config.ts': `// line 1\nexport const db = '${url(host)}'\n` })
      const { code, out } = scan(dir)
      expect(code).toBe(1)
      expect(out).toContain('src/config.ts:2')
      expect(out).toMatch(/connection string with a password/i)
      expect(out).not.toContain(PASSWORD)
    },
  )

  it('also reads postgresql:// addresses', () => {
    const dir = repo({ 'a.txt': url('db.render.com').replace('postgres://', 'postgresql://') })
    expect(scan(dir).code).toBe(1)
  })

  it('fails on a private-key block', () => {
    const dir = repo({ 'keys/server.pem': keyBlock })
    const { code, out } = scan(dir)
    expect(code).toBe(1)
    expect(out).toMatch(/private key/i)
  })

  it.each(['at', 'ss'] as const)('fails on a Shopify token starting shp%s_, never printing it', (kind) => {
    const dir = repo({ 'importers/x.py': `TOKEN = "${shopify(kind)}"` })
    const { code, out } = scan(dir)
    expect(code).toBe(1)
    expect(out).toMatch(/Shopify token/i)
    expect(out).not.toContain(shopify(kind))
  })

  it('fails on a value in .env.example (names only), but not on comments or empty values', () => {
    expect(scan(repo({ '.env.example': '# a comment = with an equals sign\nNAME=\n  OTHER =  \n' })).code).toBe(0)
    const { code, out } = scan(repo({ '.env.example': 'NAME=\nSHOP_TOKEN=abc\n' }))
    expect(code).toBe(1)
    expect(out).toContain('.env.example:2')
    expect(out).not.toContain('abc')
  })

  it('flags a tracked .env file without reading it', () => {
    const dir = repo({ '.env': url('db.render.com'), 'config/.env.production': 'X=1' })
    const { code, out } = scan(dir)
    expect(code).toBe(1)
    expect(out).toMatch(/\.env.*tracked/i)
    expect(out).not.toContain(PASSWORD)
  })

  it('never reads an untracked file (a local .env stays unread)', () => {
    const dir = repo({ 'a.txt': 'clean' })
    writeFileSync(join(dir, '.env'), url('db.render.com'))
    writeFileSync(join(dir, 'notes.txt'), url('db.render.com'))
    expect(scan(dir).code).toBe(0)
  })

  it('skips binary files', () => {
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0]), Buffer.from(url('db.render.com'))])
    expect(scan(repo({ 'shot.png': png })).code).toBe(0)
  })

  it('--history finds a secret that an earlier commit added and a later one removed', () => {
    const dir = repo({ 'src/config.ts': `export const db = '${url('db.render.com')}'` }, { 'src/config.ts': 'export const db = process.env.X' })
    expect(scan(dir).code).toBe(0)
    const { code, out } = scan(dir, '--history')
    expect(code).toBe(1)
    expect(out).toMatch(/history/i)
    expect(out).not.toContain(PASSWORD)
  })

  it('--history: the one known made-up value of an old commit is allowed only for that exact commit, file and host', () => {
    // The allowance names commit f255413 of this repository; the same file and host in any other commit is refused.
    const dir = repo({ 'tests/unit/env.test.ts': `const a = '${url('dpg-abc.oregon-postgres.render.com')}'` }, { 'tests/unit/env.test.ts': 'x' })
    expect(scan(dir, '--history').code).toBe(1)
  })

  it('--history passes a clean history', () => {
    const dir = repo({ 'a.ts': `const a = '${url('localhost')}'` }, { 'b.ts': 'const b = 1' })
    expect(scan(dir, '--history').code).toBe(0)
  })

  it('refuses an unknown option', () => {
    const { code, out } = scan(repo({ 'a.txt': 'x' }), '--everything')
    expect(code).toBe(2)
    expect(out).toMatch(/usage/i)
  })
})
